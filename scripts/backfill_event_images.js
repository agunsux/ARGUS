'use strict';

/**
 * TIKUM — Idempotent Multi-Source Event Image Backfill CLI
 *
 * Usage:
 *   node scripts/backfill_event_images.js --dry-run [--include-all-active] [--output-json out.json]
 *   node scripts/backfill_event_images.js --apply --confirm-write [--include-all-active]
 *   node scripts/backfill_event_images.js --events-json snapshot.json --dry-run
 *
 * Guardrails:
 * - Zero ephemeral files written to disk / container filesystem.
 * - Anti-overwrite: never replaces image_source_type='manual' or already 'verified' HTTPS images.
 * - Uses DATABASE_URL / TARGET_DATABASE_URL only for DB mode; dry-run performs zero writes.
 */

const fs = require('node:fs');
const path = require('node:path');
const { resolveEventImage, isProtectedFromOverwrite } = require('../src/discovery/resolveEventImage');

function parseArgs(argv) {
  const args = {
    apply: false,
    confirmWrite: false,
    includeAllActive: false,
    eventsJson: null,
    outputJson: null,
    limit: 50,
    onlyMissing: true
  };
  for (let i = 0; i < argv.length; i++) {
    const t = argv[i];
    if (t === '--dry-run') args.apply = false;
    else if (t === '--apply') args.apply = true;
    else if (t === '--confirm-write') args.confirmWrite = true;
    else if (t === '--include-all-active') args.includeAllActive = true;
    else if (t === '--force-check-all') args.onlyMissing = false;
    else if (t === '--events-json' && argv[i + 1]) args.eventsJson = argv[++i];
    else if (t === '--output-json' && argv[i + 1]) args.outputJson = argv[++i];
    else if (t === '--limit' && argv[i + 1]) args.limit = Math.max(1, Math.min(200, Number(argv[++i]) || 50));
    else throw new Error(`UNKNOWN_ARG:${t}`);
  }
  if (args.apply && !args.confirmWrite) {
    throw new Error('APPLY_REQUIRES_CONFIRM_WRITE_FLAG');
  }
  return args;
}

function needsImageResolution(event) {
  if (isProtectedFromOverwrite(event)) return false;
  const meta = event.metadata || {};
  const candidates = [event.image_url, event.poster_url, meta.image_url, meta.poster_url].filter(Boolean);
  const hasRealHttps = candidates.some(u => /^https:\/\//i.test(String(u)) && !/\.svgz?(?:[?#]|$)/i.test(String(u)));
  return !hasRealHttps;
}

async function applyMigration036(client) {
  const migrationPath = path.resolve(__dirname, '../migrations/036_event_image_metadata.sql');
  if (!fs.existsSync(migrationPath)) return;
  const sql = fs.readFileSync(migrationPath, 'utf8');
  await client.query(sql);
}

async function runBackfill(events, opts = {}) {
  const results = [];
  const manualQueue = [];
  let resolvedCount = 0;
  let skippedCount = 0;

  for (const event of events) {
    if (opts.onlyMissing && !needsImageResolution(event)) {
      skippedCount++;
      results.push({ id: event.id, name: event.canonical_name || event.title, action: 'SKIP_ALREADY_HAS_IMAGE' });
      continue;
    }

    const r = await resolveEventImage(event, {
      fetchImpl: opts.fetchImpl,
      lookupImpl: opts.lookupImpl,
      timeoutMs: opts.timeoutMs || 8000,
      now: opts.now || new Date()
    });

    if (r.action === 'SKIP_PROTECTED') {
      skippedCount++;
      results.push({ id: event.id, name: event.canonical_name || event.title, action: 'SKIP_PROTECTED', reason: r.reason });
    } else if (r.action === 'RESOLVED') {
      resolvedCount++;
      results.push({
        id: event.id,
        name: event.canonical_name || event.title,
        category: event.category,
        action: 'RESOLVED',
        image_url: r.image_url,
        image_source_url: r.image_source_url,
        image_source_type: r.image_source_type,
        image_origin_type: r.image_origin_type,
        image_credit: r.image_credit,
        image_status: r.image_status,
        image_checked_at: r.image_checked_at,
        width: r.width,
        height: r.height,
        aspectRatio: r.aspectRatio,
        matched_title: r.matched_title || null
      });
    } else {
      manualQueue.push({
        id: event.id,
        name: event.canonical_name || event.title,
        category: event.category,
        official_event_url: event.official_event_url || null,
        reason: r.reason,
        attempts: r.attempts || []
      });
      results.push({
        id: event.id,
        name: event.canonical_name || event.title,
        category: event.category,
        action: 'MISSING',
        image_status: 'missing',
        image_checked_at: r.image_checked_at,
        reason: r.reason
      });
    }
  }

  return {
    checked_count: events.length,
    resolved_count: resolvedCount,
    skipped_count: skippedCount,
    manual_queue_count: manualQueue.length,
    results,
    manual_queue: manualQueue
  };
}

async function main(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  let pool = null;
  let client = null;

  try {
    let events = [];
    if (args.eventsJson) {
      if (args.apply) throw new Error('CANNOT_APPLY_FROM_EVENTS_JSON');
      events = JSON.parse(fs.readFileSync(args.eventsJson, 'utf8')).slice(0, args.limit);
    } else {
      const connStr = process.env.TARGET_DATABASE_URL || process.env.DATABASE_URL;
      if (!connStr) throw new Error('DATABASE_URL_REQUIRED_OR_USE_EVENTS_JSON');
      const { Pool } = require('pg');
      pool = new Pool({ connectionString: connStr, max: 1, connectionTimeoutMillis: 8000 });
      client = await pool.connect();
      const whereClause = args.includeAllActive
        ? `WHERE archive_status IS DISTINCT FROM 'ARCHIVED' AND public_visibility IS DISTINCT FROM FALSE`
        : `WHERE archive_status IS DISTINCT FROM 'ARCHIVED' AND public_visibility IS DISTINCT FROM FALSE AND start_date >= (NOW() AT TIME ZONE 'Asia/Jakarta')::date`;
      const q = await client.query(
        `SELECT id, slug, canonical_name, category, start_date, city, country,
                official_event_url, official_ticket_url, poster_url, metadata
         FROM canonical_events ${whereClause}
         ORDER BY start_date ASC NULLS LAST, id ASC
         LIMIT $1`,
        [args.limit]
      );
      events = q.rows;
    }

    const report = await runBackfill(events, { onlyMissing: args.onlyMissing });
    let writes = 0;

    if (args.apply && client) {
      await client.query('BEGIN');
      try {
        await applyMigration036(client);
        for (const item of report.results) {
          if (item.action === 'RESOLVED') {
            const metaPatch = {
              image_url: item.image_url,
              poster_url: item.image_url,
              image_source_url: item.image_source_url,
              image_source_type: item.image_source_type,
              image_origin_type: item.image_origin_type,
              image_credit: item.image_credit,
              image_status: 'verified',
              image_checked_at: item.image_checked_at,
              image_verified: true,
              image_verified_at: item.image_checked_at,
              image_verified_by: 'TIKUM_IMAGE_RESOLVER_V2',
              image_width: item.width,
              image_height: item.height
            };
            const res = await client.query(
              `UPDATE canonical_events
               SET poster_url = $2,
                   poster_source_url = $3,
                   poster_attribution = $4,
                   poster_verification_status = 'VERIFIED',
                   image_source_url = $3,
                   image_source_type = $5,
                   image_credit = $4,
                   image_status = 'verified',
                   image_checked_at = $6::timestamptz,
                   metadata = COALESCE(metadata, '{}'::jsonb) || $7::jsonb,
                   updated_at = NOW()
               WHERE id = $1
                 AND COALESCE(image_source_type, LOWER(COALESCE(metadata->>'image_source_type', ''))) <> 'manual'
                 AND COALESCE(image_status, LOWER(COALESCE(metadata->>'image_status', ''))) <> 'manual'`,
              [
                item.id,
                item.image_url,
                item.image_source_url,
                item.image_credit,
                item.image_source_type,
                item.image_checked_at,
                JSON.stringify(metaPatch)
              ]
            );
            writes += Number(res.rowCount || 0);
          } else if (item.action === 'MISSING') {
            await client.query(
              `UPDATE canonical_events
               SET image_status = 'missing',
                   image_checked_at = $2::timestamptz,
                   metadata = COALESCE(metadata, '{}'::jsonb) || $3::jsonb
               WHERE id = $1
                 AND COALESCE(image_source_type, LOWER(COALESCE(metadata->>'image_source_type', ''))) <> 'manual'
                 AND COALESCE(image_status, LOWER(COALESCE(metadata->>'image_status', ''))) <> 'verified'`,
              [
                item.id,
                item.image_checked_at,
                JSON.stringify({ image_status: 'missing', image_checked_at: item.image_checked_at })
              ]
            );
          }
        }
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
      }
    }

    const finalOut = {
      mode: args.apply ? 'apply' : 'dry-run',
      writes,
      ...report
    };
    if (args.outputJson) {
      fs.writeFileSync(args.outputJson, `${JSON.stringify(finalOut, null, 2)}\n`, 'utf8');
    }
    console.log(JSON.stringify(finalOut, null, 2));
  } finally {
    if (client) client.release();
    if (pool) await pool.end();
  }
}

if (require.main === module) {
  main().catch(err => {
    console.error(`BACKFILL_FAILED: ${err.message}`);
    process.exitCode = 1;
  });
}

module.exports = { parseArgs, needsImageResolution, runBackfill };
