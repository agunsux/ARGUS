'use strict';

// Idempotent cleanup updater for 3 Jabodetabek events (2027-01-01 WIB):
//   1. sohyang-jakarta-concert-2027-01-16   -> NON_TRANSFERABLE_ID_LOCK
//   2. toto-50th-anniversary-jakarta-2027-04-02 -> NON_TRANSFERABLE_ID_LOCK
//   3. n-flying-con5-into-rem-jakarta-2027  -> keep REDEMPTION_PIC_REQUIRED + max_markup_pct: 0
//
// Default mode is strictly read-only (--dry-run).
// --apply requires ALLOW_POLICY_CLEANUP_APPLY=true.
// NOTE: Keep strings ASCII-safe to prevent encoding issues across SSH pipes.

const VERIFICATION_STAMP = '2027-01-01';

const TARGETS = Object.freeze([
  {
    slug: 'sohyang-jakarta-concert-2027-01-16',
    expectedDate: '2027-01-16',
    sourceUrl: 'https://www.loket.com/event/sohyang-jakarta-concert_wOE',
    patch: {
      transfer_policy: 'NON_TRANSFERABLE_ID_LOCK',
      verification_notes:
        '[2027-01-01] RED_NON_TRANSFERABLE_BLOCKED (NON_TRANSFERABLE_ID_LOCK) via https://www.loket.com/event/sohyang-jakarta-concert_wOE - T&C resmi Loket: "Your Ticket/s will IMMEDIATELY BECOME INVALID if resold OR OFFERED FOR SALE", "Tickets are non-transferable to other persons", wajib cek KTP/Paspor cocok e-tiket di gerbang, nol klausul POA/Surat Kuasa.'
    },
    audit: {
      verified_at: VERIFICATION_STAMP,
      reviewer: 'tikum-policy-consistency-cleanup-2027-01-01',
      proposed_tier: 'RED_NON_TRANSFERABLE_BLOCKED',
      source_url: 'https://www.loket.com/event/sohyang-jakarta-concert_wOE',
      quote:
        'Your Ticket/s will IMMEDIATELY BECOME INVALID if resold OR OFFERED FOR SALE. ... Tickets are non-transferable to other persons. ... The data on the ID card must be the same as the data on the e-ticket.'
    }
  },
  {
    slug: 'toto-50th-anniversary-jakarta-2027-04-02',
    expectedDate: '2027-04-02',
    sourceUrl: 'https://www.loket.com/event/toto-50th-anniversary-tour_wJ94',
    patch: {
      transfer_policy: 'NON_TRANSFERABLE_ID_LOCK',
      verification_notes:
        '[2027-01-01] RED_NON_TRANSFERABLE_BLOCKED (NON_TRANSFERABLE_ID_LOCK) via https://www.loket.com/event/toto-50th-anniversary-tour_wJ94 - T&C resmi Loket: "5. Purchased tickets cannot be canceled and/or transferred to another party for any reason.", wajib cek ID sebelum masuk venue ("8. We will conduct an identity check prior to entering the venue."), nol klausul POA/Surat Kuasa.'
    },
    audit: {
      verified_at: VERIFICATION_STAMP,
      reviewer: 'tikum-policy-consistency-cleanup-2027-01-01',
      proposed_tier: 'RED_NON_TRANSFERABLE_BLOCKED',
      source_url: 'https://www.loket.com/event/toto-50th-anniversary-tour_wJ94',
      quote:
        '5. Purchased tickets cannot be canceled and/or transferred to another party for any reason. ... 8. We will conduct an identity check prior to entering the venue.'
    }
  },
  {
    slug: 'n-flying-con5-into-rem-jakarta-2027',
    expectedDate: '2027-01-10',
    sourceUrl: 'https://nflyingjakarta2027.com/',
    patch: {
      transfer_policy: 'REDEMPTION_PIC_REQUIRED',
      max_markup_pct: 0,
      verification_notes:
        '[2027-01-01] YELLOW_REDEMPTION_PIC_REQUIRED (REDEMPTION_PIC_REQUIRED, max_markup_pct=0) via https://nflyingjakarta2027.com/ - T&C resmi melarang resale di atas harga resmi (wajib <= face value, dikunci via metadata.max_markup_pct=0); penukaran e-voucher + ID asli di loket bersama PIC.'
    },
    audit: {
      verified_at: VERIFICATION_STAMP,
      reviewer: 'tikum-policy-consistency-cleanup-2027-01-01',
      proposed_tier: 'YELLOW_REDEMPTION_PIC_REQUIRED',
      source_url: 'https://nflyingjakarta2027.com/',
      quote:
        'Reselling above the official price is prohibited. ... Bring your e-voucher and original ID (ID card/passport) for ticket redemption.'
    }
  }
]);

async function main(args = process.argv.slice(2)) {
  if (args.some(a => !['--dry-run', '--apply'].includes(a)) || (args.includes('--dry-run') && args.includes('--apply'))) {
    throw new Error('Usage: node scripts/apply_sohyang_toto_and_nflying_cap_20270101.js [--dry-run|--apply]');
  }
  const apply = args.includes('--apply');
  if (apply && process.env.ALLOW_POLICY_CLEANUP_APPLY !== 'true') {
    throw new Error('APPLY_REQUIRES_ALLOW_POLICY_CLEANUP_APPLY=true');
  }
  const connectionString = process.env.POLICY_CLEANUP_DATABASE_URL || process.env.TRANSFER_TIER_DATABASE_URL;
  if (!connectionString) throw new Error('POLICY_CLEANUP_DATABASE_URL_REQUIRED; no dotenv files are read');
  const { Pool } = require('pg');
  const pool = new Pool({ connectionString, max: 1, connectionTimeoutMillis: 8000, statement_timeout: 8000 });
  const client = await pool.connect();
  let writesExecuted = 0;
  try {
    await client.query(apply ? 'BEGIN' : 'BEGIN READ ONLY');
    const roCheck = await client.query('SHOW transaction_read_only');
    const results = [];
    for (const target of TARGETS) {
      const found = await client.query(
        `SELECT id, slug, city, start_date::text AS start_date, metadata
           FROM canonical_events WHERE slug = $1`,
        [target.slug]
      );
      if (found.rowCount !== 1) {
        results.push({ slug: target.slug, status: found.rowCount ? 'AMBIGUOUS' : 'NOT_FOUND', changed: false });
        continue;
      }
      const row = found.rows[0];
      const meta = row.metadata && typeof row.metadata === 'object' ? row.metadata : {};
      const diff = {};
      const effectivePatch = {};
      for (const [k, v] of Object.entries(target.patch)) {
        const before = Object.prototype.hasOwnProperty.call(meta, k) ? meta[k] : null;
        if (before !== v) {
          diff[k] = { from: before, to: v };
          effectivePatch[k] = v;
        }
      }
      const changed = Object.keys(diff).length > 0;
      if (apply && row.start_date === target.expectedDate && changed) {
        effectivePatch.transfer_tier_audit = target.audit;
        await client.query(
          `UPDATE canonical_events
              SET metadata = COALESCE(metadata, '{}'::jsonb) || $2::jsonb,
                  updated_at = NOW()
            WHERE id = $1 AND slug = $3`,
          [row.id, JSON.stringify(effectivePatch), target.slug]
        );
        writesExecuted++;
      }
      results.push({
        slug: target.slug,
        id: row.id,
        expectedDate: target.expectedDate,
        actualDate: row.start_date,
        status: row.start_date === target.expectedDate ? 'MATCH' : 'DATE_MISMATCH',
        changed,
        diff
      });
    }
    if (apply) await client.query('COMMIT');
    else await client.query('ROLLBACK');
    console.log(JSON.stringify({
      mode: apply ? 'apply' : 'dry-run',
      transaction_read_only: roCheck.rows[0].transaction_read_only,
      writes_executed: writesExecuted,
      changes_pending: results.filter(r => r.changed).length,
      results
    }, null, 2));
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

if (require.main === module) main().catch(err => {
  console.error(err.message);
  process.exitCode = 1;
});

module.exports = { TARGETS, main };
