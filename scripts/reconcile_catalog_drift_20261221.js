'use strict';
/**
 * Idempotent Catalog Drift Reconciliation Script (2026-12-21 WIB)
 *
 * Default mode is strictly --dry-run (READ ONLY transaction on Postgres).
 * Does NOT mutate production unless explicitly invoked with --apply --confirm-write.
 * Never prints secrets or DATABASE_URL.
 *
 * Reconciles:
 * 1. Maroon 5 Asia 2027 in Jakarta (ev-can-30949569):
 *    - Venue: JIS -> Indonesia Arena, Kompleks Gelora Bung Karno, Jakarta
 *    - Official price range: Rp 1.250.000 – Rp 4.900.000 (pre-tax/platform fees)
 *    - Source: https://maroon5jakarta2027.com/
 *    - Keep resale_listing_enabled = false (official terms prohibit resale)
 * 2. Three ARCHIVED rows still carrying lifecycle_status = 'UPCOMING':
 *    - ev-can-cc1f95f7 (merged_into: event-dwp-2026) -> DUPLICATE_MERGED
 *    - evt_dwp-2026_wVb9 (merged_into: event-dwp-2026) -> DUPLICATE_MERGED
 *    - evt_edp1690841 (merged_into: ev-can-30949569) -> DUPLICATE_MERGED
 *    (Pre-checks 0 active FK references before planning updates)
 * 3. Backfill verified multi-day metadata.show_dates:
 *    - bts-world-tour-arirang-jakarta-2026 -> ["2026-12-26","2026-12-27","2026-12-29"] + align description
 *    - bigbang-cosmos-tour-jakarta-2027 -> ["2027-01-16","2027-01-17"]
 *    - hsbc-svns-singapore-2027-01-30 -> ["2027-01-30","2027-01-31"] + end_date='2027-01-31'
 *
 * Usage:
 *   node scripts/reconcile_catalog_drift_20261221.js --dry-run
 *   node scripts/reconcile_catalog_drift_20261221.js --snapshot ./snapshot.json --dry-run
 *   node scripts/reconcile_catalog_drift_20261221.js --apply --confirm-write
 */

const fs = require('fs');

const PLAN = Object.freeze({
  maroon5: {
    id: 'ev-can-30949569',
    venue_name: 'Indonesia Arena, Kompleks Gelora Bung Karno, Jakarta',
    min_price: 1250000,
    max_price: 4900000,
    lowest_official_price: 1250000,
    price_status: 'QUALIFIED',
    official_event_url: 'https://maroon5jakarta2027.com/',
    metadata_patch: {
      description: 'Maroon 5 Asia 2027 in Jakarta berlangsung pada 5 Februari 2027 di Indonesia Arena, Kompleks Gelora Bung Karno, Jakarta (dipindahkan dari JIS, pengumuman TEM Presents / Live Nation 10 Des 2026 via maroon5jakarta2027.com). Harga tiket resmi Rp 1.250.000 (CAT 7 A & B Restricted View) – Rp 4.900.000 (Early Entry Package), belum termasuk pajak 10% & biaya platform.',
      resale_listing_enabled: false,
      resale_policy_note: 'Resale dinonaktifkan sesuai ketentuan resmi penyelenggara (maroon5jakarta2027.com melarang penjualan ulang).',
      price_source_url: 'https://maroon5jakarta2027.com/',
      venue_updated_at: '2026-12-21T00:00:00+07:00',
      venue_previous: 'Jakarta International Stadium (JIS)'
    }
  },
  archivedDuplicates: [
    { id: 'ev-can-cc1f95f7', expected_merged_into: 'event-dwp-2026', target_lifecycle: 'DUPLICATE_MERGED' },
    { id: 'evt_dwp-2026_wVb9', expected_merged_into: 'event-dwp-2026', target_lifecycle: 'DUPLICATE_MERGED' },
    { id: 'evt_edp1690841', expected_merged_into: 'ev-can-30949569', target_lifecycle: 'DUPLICATE_MERGED' }
  ],
  multiDayBackfill: [
    {
      id: 'bts-world-tour-arirang-jakarta-2026',
      show_dates: ['2026-12-26', '2026-12-27', '2026-12-29'],
      description: 'BTS WORLD TOUR ARIRANG di Jakarta pada 26, 27, dan 29 Desember 2026 bertempat di Gelora Bung Karno (GBK) Main Stadium. Penjualan tiket resmi diselenggarakan melalui Tiket.com.'
    },
    {
      id: 'bigbang-cosmos-tour-jakarta-2027',
      show_dates: ['2027-01-16', '2027-01-17']
    },
    {
      id: 'hsbc-svns-singapore-2027-01-30',
      show_dates: ['2027-01-30', '2027-01-31'],
      end_date: '2027-01-31'
    }
  ]
});

const FK_CHECKS = [
  ['marketplace_listings', 'canonical_event_id'],
  ['marketplace_tickets', 'canonical_event_id'],
  ['financial_orders', 'canonical_event_id'],
  ['financial_disputes', 'canonical_event_id'],
  ['event_pic_assignments', 'event_id'],
  ['event_partner_offers', 'event_id'],
  ['buyer_inquiries', 'event_id'],
  ['demand_alerts', 'event_id'],
  ['marketplace_offers', 'event_id'],
  ['marketplace_negotiations', 'event_id']
];

function computeDiff(rowsById, fkCountsById = {}) {
  const diffs = [];

  // 1. Maroon 5
  const m5 = rowsById.get(PLAN.maroon5.id);
  if (!m5) {
    diffs.push({ id: PLAN.maroon5.id, action: 'MISSING_ROW' });
  } else {
    const meta = m5.metadata || {};
    const changes = {};
    if (m5.venue_name !== PLAN.maroon5.venue_name) changes.venue_name = { from: m5.venue_name, to: PLAN.maroon5.venue_name };
    if (Number(m5.min_price) !== PLAN.maroon5.min_price) changes.min_price = { from: m5.min_price, to: PLAN.maroon5.min_price };
    if (Number(m5.max_price) !== PLAN.maroon5.max_price) changes.max_price = { from: m5.max_price, to: PLAN.maroon5.max_price };
    if (Number(m5.lowest_official_price) !== PLAN.maroon5.lowest_official_price) changes.lowest_official_price = { from: m5.lowest_official_price, to: PLAN.maroon5.lowest_official_price };
    if (m5.price_status !== PLAN.maroon5.price_status) changes.price_status = { from: m5.price_status, to: PLAN.maroon5.price_status };
    if (m5.official_event_url !== PLAN.maroon5.official_event_url) changes.official_event_url = { from: m5.official_event_url, to: PLAN.maroon5.official_event_url };
    if (meta.resale_listing_enabled !== false) changes['metadata.resale_listing_enabled'] = { from: meta.resale_listing_enabled ?? null, to: false };
    if (meta.description !== PLAN.maroon5.metadata_patch.description) changes['metadata.description'] = { from: meta.description ?? null, to: PLAN.maroon5.metadata_patch.description };
    diffs.push({
      id: PLAN.maroon5.id,
      group: 'MAROON_5_JAKARTA',
      action: Object.keys(changes).length > 0 ? 'UPDATE' : 'NO_CHANGE',
      changes
    });
  }

  // 2. Archived duplicates
  for (const spec of PLAN.archivedDuplicates) {
    const row = rowsById.get(spec.id);
    if (!row) {
      diffs.push({ id: spec.id, group: 'ARCHIVED_DUPLICATE_CLEANUP', action: 'MISSING_ROW' });
      continue;
    }
    const meta = row.metadata || {};
    const activeRefs = fkCountsById[spec.id] || 0;
    const mergedMatches = meta.merged_into === spec.expected_merged_into;
    if (activeRefs > 0 || !mergedMatches || row.archive_status !== 'ARCHIVED') {
      diffs.push({
        id: spec.id,
        group: 'ARCHIVED_DUPLICATE_CLEANUP',
        action: 'BLOCKED_PRECHECK',
        reason: { activeRefs, merged_into: meta.merged_into ?? null, expected_merged_into: spec.expected_merged_into, archive_status: row.archive_status }
      });
      continue;
    }
    const changes = {};
    if (row.lifecycle_status !== spec.target_lifecycle) changes.lifecycle_status = { from: row.lifecycle_status, to: spec.target_lifecycle };
    if (meta.status !== spec.target_lifecycle) changes['metadata.status'] = { from: meta.status ?? null, to: spec.target_lifecycle };
    if (row.public_visibility !== false) changes.public_visibility = { from: row.public_visibility, to: false };
    if (row.homepage_visibility !== false) changes.homepage_visibility = { from: row.homepage_visibility, to: false };
    diffs.push({
      id: spec.id,
      group: 'ARCHIVED_DUPLICATE_CLEANUP',
      action: Object.keys(changes).length > 0 ? 'UPDATE' : 'NO_CHANGE',
      active_fk_refs: activeRefs,
      merged_into: meta.merged_into,
      changes
    });
  }

  // 3. Multi-day backfill
  for (const spec of PLAN.multiDayBackfill) {
    const row = rowsById.get(spec.id);
    if (!row) {
      diffs.push({ id: spec.id, group: 'MULTIDAY_SHOW_DATES_BACKFILL', action: 'MISSING_ROW' });
      continue;
    }
    const meta = row.metadata || {};
    const changes = {};
    const curShowDates = Array.isArray(meta.show_dates) ? meta.show_dates : null;
    if (JSON.stringify(curShowDates) !== JSON.stringify(spec.show_dates)) {
      changes['metadata.show_dates'] = { from: curShowDates, to: spec.show_dates };
    }
    if (spec.end_date && String(row.end_date || '').slice(0, 10) !== spec.end_date) {
      changes.end_date = { from: row.end_date ? String(row.end_date).slice(0, 10) : null, to: spec.end_date };
    }
    if (spec.description && meta.description !== spec.description) {
      changes['metadata.description'] = { from: meta.description ?? null, to: spec.description };
    }
    diffs.push({
      id: spec.id,
      group: 'MULTIDAY_SHOW_DATES_BACKFILL',
      action: Object.keys(changes).length > 0 ? 'UPDATE' : 'NO_CHANGE',
      changes
    });
  }

  return diffs;
}

async function main() {
  const args = process.argv.slice(2);
  const applyMode = args.includes('--apply');
  const confirmed = args.includes('--confirm-write');
  const snapshotIdx = args.indexOf('--snapshot');
  const snapshotPath = snapshotIdx >= 0 ? args[snapshotIdx + 1] : null;

  if (applyMode && !confirmed) {
    console.error('Refusing to run --apply without explicit --confirm-write flag.');
    process.exit(1);
  }

  const targetIds = [
    PLAN.maroon5.id,
    ...PLAN.archivedDuplicates.map(x => x.id),
    ...PLAN.multiDayBackfill.map(x => x.id)
  ];

  if (snapshotPath) {
    const raw = JSON.parse(fs.readFileSync(snapshotPath, 'utf8'));
    const rows = Array.isArray(raw) ? raw : (raw.rows || []);
    const byId = new Map(rows.map(r => [r.id, r]));
    const diffs = computeDiff(byId, raw.fkCountsById || {});
    console.log(JSON.stringify({ mode: 'DRY_RUN_SNAPSHOT', writes_executed: 0, diffs }, null, 2));
    return;
  }

  const dbUrl = process.env.DATABASE_URL || process.env.POSTGRES_URL;
  if (!dbUrl) {
    console.error('DATABASE_URL is not set. Pass --snapshot <file> for offline dry-run.');
    process.exit(1);
  }

  const { Client } = require('pg');
  const client = new Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });
  await client.connect();
  try {
    await client.query(applyMode ? 'BEGIN' : 'BEGIN READ ONLY');
    const res = await client.query(`
      SELECT id, venue_name, start_date::text AS start_date, end_date::text AS end_date,
             min_price, max_price, lowest_official_price, price_status,
             official_event_url, lifecycle_status, archive_status,
             public_visibility, homepage_visibility, metadata
      FROM canonical_events
      WHERE id = ANY($1::text[])
    `, [targetIds]);
    const rowsById = new Map(res.rows.map(r => [r.id, r]));

    const fkCountsById = {};
    for (const spec of PLAN.archivedDuplicates) fkCountsById[spec.id] = 0;
    const dupIds = PLAN.archivedDuplicates.map(d => d.id);
    for (const [table, col] of FK_CHECKS) {
      const c = await client.query(
        `SELECT "${col}"::text AS eid, COUNT(*)::int AS cnt FROM "${table}" WHERE "${col}"::text = ANY($1::text[]) GROUP BY 1`,
        [dupIds]
      );
      for (const row of c.rows) fkCountsById[row.eid] = (fkCountsById[row.eid] || 0) + row.cnt;
    }

    const diffs = computeDiff(rowsById, fkCountsById);

    if (!applyMode) {
      await client.query('ROLLBACK');
      console.log(JSON.stringify({ mode: 'DRY_RUN_READ_ONLY', writes_executed: 0, diffs }, null, 2));
      return;
    }

    // Apply phase (only reachable with --apply --confirm-write)
    const blocked = diffs.filter(d => d.action === 'BLOCKED_PRECHECK' || d.action === 'MISSING_ROW');
    if (blocked.length > 0) {
      throw new Error(`Precheck failed for rows: ${blocked.map(b => b.id).join(', ')}`);
    }

    let writes = 0;
    const m5Diff = diffs.find(d => d.id === PLAN.maroon5.id);
    if (m5Diff && m5Diff.action === 'UPDATE') {
      await client.query(`
        UPDATE canonical_events
        SET venue_name = $2,
            min_price = $3,
            max_price = $4,
            lowest_official_price = $5,
            price_status = $6,
            official_event_url = $7,
            price_verified_at = NOW(),
            metadata = COALESCE(metadata, '{}'::jsonb) || $8::jsonb,
            updated_at = NOW()
        WHERE id = $1
      `, [
        PLAN.maroon5.id,
        PLAN.maroon5.venue_name,
        PLAN.maroon5.min_price,
        PLAN.maroon5.max_price,
        PLAN.maroon5.lowest_official_price,
        PLAN.maroon5.price_status,
        PLAN.maroon5.official_event_url,
        JSON.stringify(PLAN.maroon5.metadata_patch)
      ]);
      writes++;
    }

    for (const spec of PLAN.archivedDuplicates) {
      const d = diffs.find(x => x.id === spec.id);
      if (d && d.action === 'UPDATE') {
        await client.query(`
          UPDATE canonical_events
          SET lifecycle_status = $2::text,
              public_visibility = FALSE,
              homepage_visibility = FALSE,
              metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object('status', $2::text),
              updated_at = NOW()
          WHERE id = $1 AND archive_status = 'ARCHIVED'
        `, [spec.id, spec.target_lifecycle]);
        writes++;
      }
    }

    for (const spec of PLAN.multiDayBackfill) {
      const d = diffs.find(x => x.id === spec.id);
      if (d && d.action === 'UPDATE') {
        const metaPatch = { show_dates: spec.show_dates };
        if (spec.description) metaPatch.description = spec.description;
        await client.query(`
          UPDATE canonical_events
          SET end_date = COALESCE($2::date, end_date),
              metadata = COALESCE(metadata, '{}'::jsonb) || $3::jsonb,
              updated_at = NOW()
          WHERE id = $1
        `, [spec.id, spec.end_date || null, JSON.stringify(metaPatch)]);
        writes++;
      }
    }

    await client.query('COMMIT');
    console.log(JSON.stringify({ mode: 'APPLIED', writes_executed: writes, diffs }, null, 2));
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch (_) {}
    throw err;
  } finally {
    await client.end();
  }
}

if (require.main === module) {
  main().catch(err => {
    console.error('RECONCILE_ERR:', err.message);
    process.exit(1);
  });
}

module.exports = { PLAN, computeDiff };
