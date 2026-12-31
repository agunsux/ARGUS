'use strict';

// Fail-closed, scoped updater for 9 Jabodetabek events (Q1/Apr 2027).
// Default mode is read-only (--dry-run). --apply requires explicit approval flag
// ALLOW_JABODETABEK_TRANSFER_TIER_APPLY=true.
//
// Tuple format:
//   [slug, expectedDate, proposedTier, proposedTransferPolicy, sourceUrl, verificationNote, verbatimQuote]
// NOTE: Keep strings ASCII-safe so stdin piping over SSH never introduces encoding mojibake.
const EVENTS = Object.freeze([
  [
    'n-flying-con5-into-rem-jakarta-2027',
    '2027-01-10',
    'YELLOW_REDEMPTION_PIC_REQUIRED',
    'REDEMPTION_PIC_REQUIRED',
    'https://nflyingjakarta2027.com/',
    'T&C resmi melarang resale di atas harga resmi (wajib <= face value); penukaran e-voucher + ID asli di loket bersama PIC.',
    'Reselling above the official price is prohibited. ... Bring your e-voucher and original ID (ID card/passport) for ticket redemption.'
  ],
  [
    'ev-can-jimmy-carr-jakarta-2027',
    '2027-01-12',
    'GREEN_OFFICIAL_TRANSFER',
    'BELOW_FACE_VALUE_ONLY',
    'https://megatix.co.id/events/jimmy-carr-jakarta-jan12',
    'Batas harga ketat di bawah nominal resmi; boilerplate T&C Megatix (without prior written consent) masuk daftar tinjauan konsultan hukum sebelum pembayaran live.',
    'The names on tickets only represent the account from which the ticket was purchased. ... resell or offer to resell ... at a premium over the face value ... (without prior written consent).'
  ],
  [
    'bigbang-cosmos-tour-jakarta-2027',
    '2027-01-16',
    'RED_NON_TRANSFERABLE_BLOCKED',
    'NON_TRANSFERABLE_ID_LOCK',
    'https://bigbanginjakarta.com/',
    'Fail-closed RED: T&C resmi membatalkan tiket jika dijual/ditawarkan untuk dijual kembali + wajib Photo ID bersama gelang saat show day (meski ada klausul POA Rp10.000 khusus penukaran gelang yang diwakili).',
    'Your Ticket/s will IMMEDIATELY BECOME INVALID if resold OR OFFERED FOR SALE. ... Alongside their redeemed wristbands: a. Photo ID (ID Card/KK/KTP/SIM/Passport).'
  ],
  [
    'lalala-festival-2027',
    '2027-01-17',
    'YELLOW_REDEMPTION_PIC_REQUIRED',
    'ALLOWED_WITH_POA',
    'https://lalalafest.com/jakarta',
    'T&C lalalafest.com mengizinkan Letter of Attorney; demi UU PDP, salinan fisik KTP dibawa penjual langsung ke petugas loket resmi (jangan dikirim via chat/server TIKUM).',
    'For transferable tickets, visitors must bring: a printed ticket e-voucher; a printed Letter of Attorney (available on lalalafest.com) signed by the original ticket holder; and a photocopy of the original ticket holder\'s ID.'
  ],
  [
    'enhypen-blood-saga-jakarta-2027',
    '2027-01-23',
    'RED_NON_TRANSFERABLE_BLOCKED',
    'NON_TRANSFERABLE_ID_LOCK',
    'https://enhypeninjakarta.com/',
    'Fail-closed RED: T&C resmi membatalkan tiket jika dijual/ditawarkan untuk dijual kembali + Reserve & Hold non-transferable + wajib Photo ID saat show day (meski ada klausul POA Rp10.000 penukaran gelang).',
    'Your Ticket/s will IMMEDIATELY BECOME INVALID if resold OR OFFERED FOR SALE. ... Reserve & Hold tickets are non-refundable and non-transferable.'
  ],
  [
    'akmu-akdongdeul-jakarta-2027',
    '2027-01-23',
    'UNKNOWN_REVIEW_HOLD',
    null,
    'https://orion.loket.com/order/ywwre2qomushc5hyl',
    null,
    null
  ],
  [
    'maroon-5-asia-2027-in-jakarta',
    '2027-02-05',
    'RED_NON_TRANSFERABLE_BLOCKED',
    'NON_TRANSFERABLE_ID_LOCK',
    'https://maroon5jakarta2027.com/',
    'Fail-closed RED: T&C resmi membatalkan tiket jika dijual/ditawarkan untuk dijual kembali + data tiket tidak dapat diubah + wajib Photo ID saat show day (meski ada klausul POA Rp10.000 penukaran gelang).',
    'Your Ticket/s will IMMEDIATELY BECOME INVALID if resold OR OFFERED FOR SALE. ... Your ticket(s) cannot be changed and/or modified once the purchase has been made.'
  ],
  [
    'txt-steal-the-wind-jakarta-2027',
    '2027-03-20',
    'YELLOW_REDEMPTION_PIC_REQUIRED',
    'REDEMPTION_PIC_REQUIRED',
    'https://www.tiket.com/en-id/to-do/txt-jakarta',
    'Wajib re-check T&C & jadwal penukaran wristband pada H-7. Penukaran e-voucher + ID registrasi asli di loket bersama PIC (tanpa klausul offer-for-sale void).',
    'You must bring your registration ID card and e-voucher for ticket redemption. ... iMe Indonesia will not be responsible for losses incurred as a result of purchasing tickets outside of tiket.com.'
  ],
  [
    'm2m-two-tour-jakarta-2027',
    '2027-04-10',
    'RED_NON_TRANSFERABLE_BLOCKED',
    'NON_TRANSFERABLE_ID_LOCK',
    'https://m2minjakarta.com/',
    'Fail-closed RED: wajib identitas resmi sesuai nama tiket di gerbang konser + larangan berbagi e-tiket ber-barcode + tanpa klausul POA.',
    'To enter the concert area, each attendee must present an e-ticket through the LOKET app or an official confirmation email from LOKET, along with valid identification matching the name on the ticket.'
  ]
]);

const VERIFICATION_STAMP = '2027-01-01';

async function main(args = process.argv.slice(2)) {
  if (args.some(arg => !['--dry-run', '--apply'].includes(arg)) || (args.includes('--dry-run') && args.includes('--apply'))) {
    throw new Error('Usage: node scripts/apply_jabodetabek_transfer_tiers_2027q1.js [--dry-run|--apply]');
  }
  const apply = args.includes('--apply');
  if (apply && process.env.ALLOW_JABODETABEK_TRANSFER_TIER_APPLY !== 'true') {
    throw new Error('APPLY_REQUIRES_EXPLICIT_APPROVAL_FLAG');
  }
  const connectionString = process.env.TRANSFER_TIER_DATABASE_URL;
  if (!connectionString) throw new Error('TRANSFER_TIER_DATABASE_URL_REQUIRED; no dotenv files are read');
  const { Pool } = require('pg');
  const pool = new Pool({ connectionString, max: 1, connectionTimeoutMillis: 8000, statement_timeout: 8000 });
  const client = await pool.connect();
  let writesExecuted = 0;
  try {
    await client.query(apply ? 'BEGIN' : 'BEGIN READ ONLY');
    const roCheck = await client.query('SHOW transaction_read_only');
    const results = [];
    for (const [slug, date, tier, proposedPolicy, sourceUrl, noteText, quote] of EVENTS) {
      const found = await client.query(
        `SELECT id, slug, city, start_date::text AS start_date, official_event_url, official_ticket_url,
                metadata->>'transfer_policy' AS transfer_policy,
                metadata->>'pic_coverage_status' AS pic_coverage_status,
                metadata->>'resale_listing_enabled' AS resale_listing_enabled,
                metadata->>'verification_notes' AS verification_notes
           FROM canonical_events WHERE slug = $1`,
        [slug]
      );
      if (found.rowCount !== 1) {
        results.push({ slug, expectedDate: date, status: found.rowCount ? 'AMBIGUOUS' : 'NOT_FOUND', diff: 'none' });
        continue;
      }
      const row = found.rows[0];
      const oldPolicy = row.transfer_policy;
      const newPolicy = tier === 'UNKNOWN_REVIEW_HOLD' ? oldPolicy : proposedPolicy;
      // Unknown evidence never overwrites an existing policy. PIC coverage is set
      // to ACTIVE_JAKARTA only when blank and alongside a verified Green/Yellow Jabodetabek tier.
      const shouldSetPic = (tier === 'YELLOW_REDEMPTION_PIC_REQUIRED' || tier === 'GREEN_OFFICIAL_TRANSFER') && !row.pic_coverage_status;
      const newPic = shouldSetPic ? 'ACTIVE_JAKARTA' : row.pic_coverage_status;
      const newNotes = tier === 'UNKNOWN_REVIEW_HOLD'
        ? row.verification_notes
        : `[${VERIFICATION_STAMP}] ${tier} (${proposedPolicy}) via ${sourceUrl} - ${noteText}`;

      const diff = {
        transfer_policy: oldPolicy === newPolicy ? null : { from: oldPolicy, to: newPolicy },
        pic_coverage_status: row.pic_coverage_status === newPic ? null : { from: row.pic_coverage_status, to: newPic },
        verification_notes: row.verification_notes === newNotes ? null : { from: row.verification_notes, to: newNotes }
      };

      const hasChange = Boolean(diff.transfer_policy || diff.pic_coverage_status || diff.verification_notes);
      if (apply && row.start_date === date && hasChange) {
        const patch = {
          ...(diff.transfer_policy ? { transfer_policy: newPolicy } : {}),
          ...(diff.pic_coverage_status ? { pic_coverage_status: newPic } : {}),
          ...(diff.verification_notes ? {
            verification_notes: newNotes,
            transfer_tier_audit: {
              verified_at: VERIFICATION_STAMP,
              reviewer: 'tikum-jabodetabek-9-audit-2027-01-01',
              proposed_tier: tier,
              source_url: sourceUrl,
              quote
            }
          } : {})
        };
        await client.query(
          `UPDATE canonical_events SET metadata = COALESCE(metadata, '{}'::jsonb) || $2::jsonb, updated_at = NOW()
            WHERE id = $1 AND slug = $3`,
          [row.id, JSON.stringify(patch), slug]
        );
        writesExecuted++;
      }
      results.push({
        slug,
        id: row.id,
        city: row.city,
        expectedDate: date,
        actualDate: row.start_date,
        status: row.start_date === date ? 'MATCH' : 'DATE_MISMATCH',
        officialEventUrl: row.official_event_url,
        officialTicketUrl: row.official_ticket_url,
        sourceUrl,
        proposedTier: tier,
        proposedTransferPolicy: proposedPolicy,
        changed: hasChange,
        current: {
          transfer_policy: row.transfer_policy,
          pic_coverage_status: row.pic_coverage_status,
          resale_listing_enabled: row.resale_listing_enabled,
          verification_notes: row.verification_notes
        },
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
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}

if (require.main === module) main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
module.exports = { EVENTS, main };
