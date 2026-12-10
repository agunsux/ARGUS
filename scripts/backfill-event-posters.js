'use strict';

const https = require('node:https');
const dns = require('node:dns/promises');
const { spawn } = require('node:child_process');
const { createHash } = require('node:crypto');
const { readFile, writeFile } = require('node:fs/promises');
const ipaddr = require('ipaddr.js'); // Express dependency, pinned by package-lock.
const policy = require('../src/discovery/OfficialPosterPolicy');
const { EventVisualProvenanceService } = require('../src/discovery/EventVisualProvenanceService');
const { createConfiguredPool } = require('../src/storage/connectionPool');

const maxImage = 8_000_000;
const terminal = `'PAST','ARCHIVED','DUPLICATE_MERGED','CANCELLED','DIBATALKAN','COMPLETED','POSTPONED','EXPIRED','ARCHIVED_WITH_OPEN_OPERATIONS'`;
const active = `AND upper(coalesce(lifecycle_status,'')) IN ('UPCOMING','PUBLISHED','ON_SALE','ACTIVE','VERIFIED_ACTIVE','LIVE')
  AND coalesce(end_date,start_date) >= (now() AT TIME ZONE 'Asia/Jakarta')::date
  AND upper(coalesce(archive_status,'')) NOT IN (${terminal})
  AND upper(coalesce(metadata->>'status','')) NOT IN (${terminal})
  AND nullif(metadata->>'merged_into','') IS NULL`;

// Resolve every redirect independently and pin the validated IP to the TLS request.
async function get(value, allow, limit, accept, referer) {
  const deadline = AbortSignal.timeout(12000);
  for (let hop = 0; hop < 5; hop++) {
    const url = policy.httpsUrl(value);
    if (!url || !allow(url)) return { status: 'HOST_REJECTED' };
    deadline.throwIfAborted();
    const addresses = await dns.lookup(url.hostname, { all: true });
    if (!addresses.length || addresses.some(({ address }) => ipaddr.process(address).range() !== 'unicast')) {
      return { status: 'ADDRESS_REJECTED' };
    }
    const result = await new Promise((resolve, reject) => {
      const chosen = addresses[0];
      const request = https.get(url, { agent: false, signal: deadline, autoSelectFamily: false,
        lookup: (_name, options, done) => options.all ? done(null, [chosen]) : done(null, chosen.address, chosen.family),
        headers: { accept, ...(referer ? { referer } : {}) } }, res => {
        const { statusCode: status, headers } = res;
        const type = (headers['content-type'] || '').split(';')[0].toLowerCase();
        if (status !== 200 || !accept.split(',').some(t => t.endsWith('/*') ? type.startsWith(t.slice(0,-1)) : type === t)) {
          res.destroy(); resolve({ status, type, redirect: headers.location, url }); return;
        }
        const buffers = []; let bytes = 0;
        res.on('error', reject);
        res.on('data', part => {
          bytes += part.length;
          if (bytes > limit) res.destroy(Object.assign(new Error('response size limit'), { code:'POSTER_SIZE_LIMIT' }));
          else buffers.push(part);
        });
        res.on('end', () => resolve({ status, type, url, body: Buffer.concat(buffers) }));
      });
      request.on('error', reject);
    });
    if (![301,302,303,307,308].includes(result.status) || !result.redirect) return result;
    value = policy.httpsUrl(result.redirect, url)?.href;
  }
  return { status: 'REDIRECT_LIMIT' };
}

function imageDimensions(b) {
  if (!b || b.length < 30) return null;
  if (b.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex')) && b.toString('ascii',12,16) === 'IHDR') return [b.readUInt32BE(16), b.readUInt32BE(20)];
  if (b.toString('ascii',0,4) === 'RIFF' && b.toString('ascii',8,12) === 'WEBP') {
    const tag = b.toString('ascii',12,16);
    if (tag === 'VP8X') return [1+b.readUIntLE(24,3), 1+b.readUIntLE(27,3)];
    if (tag === 'VP8 ' && b.subarray(23,26).equals(Buffer.from('9d012a','hex'))) return [b.readUInt16LE(26)&16383, b.readUInt16LE(28)&16383];
    if (tag === 'VP8L' && b[20] === 0x2f) { const n = b.readUInt32LE(21); return [1+(n&16383),1+((n>>>14)&16383)]; }
  }
  if (b.readUInt16BE(0) === 0xffd8) {
    for (let i = 2; i+9 < b.length && b[i] === 0xff;) {
      if (b[i+1] === 0xff) { i++; continue; }
      const marker = b[i+1], size = b.readUInt16BE(i+2);
      if ([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf].includes(marker) && size >= 8) return [b.readUInt16BE(i+7),b.readUInt16BE(i+5)];
      if (marker === 0xda || marker === 0xd9 || size < 2) break;
      i += 2+size;
    }
  }
  return null;
}

function metaImages(html) {
  const result = [];
  for (const [tag] of html.matchAll(/<meta\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi)) {
    const a = Object.fromEntries([...tag.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)]
      .map(([, k, x, y, z]) => [k.toLowerCase(), x ?? y ?? z]));
    if (/^(?:og:image(?::(?:url|secure_url))?|twitter:image(?::src)?)$/i.test(a.property || a.name || '') && a.content) {
      result.push(a.content.replace(/&amp;|&#38;|&#x26;/gi, '&'));
    }
  }
  return [...new Set(result)];
}

const dimensionsOK = result => result.status === 200 && /^image\/(jpeg|png|webp)$/.test(result.type) &&
  imageDimensions(result.body)?.every(d => d >= 200 && d <= 8192);
const ephemeral = url => /(?:^|\.)(?:cdninstagram\.com|fbcdn\.net)$/.test(url.hostname) ||
  [...url.searchParams.keys()].some(k => /^(?:expires?|x-amz-signature|x-goog-signature|token)$/i.test(k));

async function findPoster(row, request = get) {
  const m = row.metadata || {};
  const current = EventVisualProvenanceService.resolveCatalogEventImageProvenance(row, m);
  const old = policy.posterUrl(current.image_url);
  const origin = policy.posterOrigin(old, current.image_source_type, current.image_source_url);
  const healthy = async (img, source, ref) => request(img.href, u => Boolean(policy.posterUrl(u.href)) &&
    (origin === 'CLOUD_MIRROR' && !source ? policy.posterOrigin(u) === 'CLOUD_MIRROR' : policy.imageHostAllowed(u, source)), maxImage, 'image/*', ref);
  if (old && origin && current.image_verified && current.image_verified_at && !ephemeral(old)) {
    const check = await healthy(old, origin === 'CLOUD_MIRROR' ? null : policy.httpsUrl(current.image_source_url));
    if (dimensionsOK(check) && !ephemeral(check.url)) return { status:'KEEP', image:old };
  }
  // Only event-specific official links from already verified rows. Never scrape arbitrary source_url values.
  let mirror;
  for (const value of new Set([row.official_event_url, row.official_ticket_url, m.official_event_url, m.official_ticket_url])) {
    const page = policy.httpsUrl(value);
    if (!page) continue;
    const document = await request(page.href, u => u.hostname.replace(/^www\./,'') === page.hostname.replace(/^www\./,''), 2_000_000, 'text/html');
    if (!document.body) continue;
    const type = policy.isTicketing(page.hostname) ? 'OFFICIAL_TICKETING' : 'OFFICIAL_EVENT_WEB';
    for (const value of metaImages(document.body.toString('utf8'))) {
      const img = policy.posterUrl(value, document.url);
      if (!policy.imageHostAllowed(img, page)) continue;
      const check = await healthy(img, page);
      if (dimensionsOK(check) && !ephemeral(check.url)) return { status:'DIRECT', image:check.url, source:page, type };
      const mirrorInput = dimensionsOK(check) ? check : check.status === 403 ? await healthy(img, page, page.href) : null;
      if (!mirror && mirrorInput && dimensionsOK(mirrorInput)) mirror = { status:'MIRROR_REQUIRED', image:mirrorInput.url, body:mirrorInput.body, source:page, type };
    }
  }
  return mirror || { status:'NO_VERIFIED_POSTER' };
}

async function webp(bytes) {
  for (const [w,q] of [[1200,78],[1200,55],[960,55],[720,50],[480,48]]) {
    const child = spawn('ffmpeg', ['-nostdin','-hide_banner','-loglevel','error','-threads','1','-i','pipe:0','-frames:v','1',
      '-vf',`scale=w='min(iw,${w})':h=-1`,'-c:v','libwebp','-quality',String(q),'-f','webp','pipe:1'], { timeout:12000, stdio:['pipe','pipe','ignore'] });
    const data = [];
    child.stdout.on('data', d => data.push(d));
    child.stdin.on('error', () => {});
    const exit = new Promise((resolve, reject) => { child.once('error', reject); child.once('close', resolve); });
    child.stdin.end(bytes);
    if (await exit !== 0) throw new Error('WEBP_ENCODER_FAILED');
    const out = Buffer.concat(data);
    if (out.length <= 120000 && imageDimensions(out)?.[0] <= 1200) return out;
  }
  throw new Error('WEBP_LIMIT_NOT_MET');
}

async function upload(bytes, config, key) {
  const content = await webp(bytes);
  const name = `${createHash('sha256').update(content).digest('hex')}.webp`;
  const res = await fetch(`${config.origin}/storage/v1/object/${config.bucket}/event-posters/${name}`, {
    method:'POST', redirect:'error', signal:AbortSignal.timeout(12000), body:content,
    headers:{ authorization:`Bearer ${key}`, apikey:key, 'content-type':'image/webp', 'x-upsert':'true' }
  });
  await res.body?.cancel();
  if (!res.ok) throw new Error(`MIRROR_WRITE_HTTP_${res.status}`);
  const publicUrl = `${config.origin}${config.prefix}${name}`;
  const result = await get(publicUrl, u => policy.posterOrigin(u) === 'CLOUD_MIRROR', 120000, 'image/webp');
  if (!result.body?.equals(content)) throw new Error('MIRROR_NOT_PUBLIC_OR_CONTENT_MISMATCH');
  return publicUrl;
}

const fingerprint = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

function snapshotEntry(row, url, fields) {
  const keys = Object.keys(fields);
  return { id:row.id, slug:row.slug, metadata_fingerprint:fingerprint(row.metadata),
    target_fingerprint:fingerprint(url),
    absent_keys:keys.filter(key => !Object.hasOwn(row.metadata || {},key)),
    previous_image_metadata:Object.fromEntries(keys.filter(key => Object.hasOwn(row.metadata || {},key)).map(key => [key,row.metadata[key]])) };
}

function parseScope(args) {
  const [mode, scope] = args;
  const ids = scope?.startsWith('--ids=') ? scope.slice(6).split(',') : [];
  if (args.length !== 2 || !['--dry-run', '--apply'].includes(mode) || !ids.length || ids.length > 100 ||
      ids.some(id => !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id) || id.length > 64) || new Set(ids).size !== ids.length) {
    throw new Error('REQUIRE_MODE_AND_EXPLICIT_IMPORT_IDS');
  }
  return { apply: mode === '--apply', ids };
}

async function main(args) {
  const { apply, ids } = parseScope(args);
  const snapshotPath = process.env.TIKUM_POSTER_SNAPSHOT_PATH;
  const directOnly = true; // Scoped catalog rollout is direct-HTTPS only, never a mirror upload.
  const exclude = new Set((process.env.TIKUM_POSTER_SKIP_SLUGS || '').split(',').map(s => s.trim()).filter(Boolean));
  if (snapshotPath && !directOnly) throw new Error('SNAPSHOT_REQUIRES_DIRECT_ONLY');
  const pool = createConfiguredPool(process.env.DATABASE_URL, { max:1 });
  if (!pool) throw new Error('DATABASE_URL_REQUIRED');
  const cfg = policy.mirrorConfig();
  // Use a dedicated write credential; never reuse the private evidence-storage key implicitly.
  const key = process.env.TIKUM_POSTER_SUPABASE_KEY;
  const mirrorReady = Boolean(!directOnly && cfg && key && process.env.TIKUM_POSTER_OFF_VPS === 'true');
  const client = await pool.connect().catch(async err => { await pool.end(); throw err; });
  try {
    const { rows } = await client.query(`SELECT id, slug, is_verified, poster_verification_status, official_event_url, official_ticket_url, metadata
      FROM canonical_events WHERE id = ANY($1::text[]) AND metadata ? 'verified_import_fingerprint' ${active} ORDER BY id`, [ids]);
    if (rows.length !== ids.length) throw new Error('IMPORT_IDS_MISSING_OR_INELIGIBLE');
    const plan = []; let blocking = false;
    const counts = {};
    for (const row of rows) {
      let result;
      try {
        result = row.metadata?.image_verified === true || /^(?:VERIFIED|PRIMARY_SOURCE_VERIFIED)$/i.test(row.poster_verification_status || '')
          ? { status:'KEEP_VERIFIED' } : exclude.has(row.slug) ? { status:'SKIP_MANUAL_REVIEW' }
          : row.is_verified ? await findPoster(row) : { status:'SKIP_UNVERIFIED_EVENT' };
      }
      catch (err) { result = { status:`CHECK_ERROR_${/^[A-Z0-9_]+$/.test(err.code || '') ? err.code : 'UNEXPECTED'}` }; }
      const status = result.status === 'MIRROR_REQUIRED' && directOnly ? 'SKIP_MIRROR_REQUIRED' : result.status;
      counts[status] = (counts[status] || 0) + 1;
      console.log(JSON.stringify({ slug:row.slug, status, url:result.image && `${result.image.origin}${result.image.pathname}` }));
      if (!directOnly && (result.status.startsWith('CHECK_ERROR') || (result.status === 'MIRROR_REQUIRED' && !mirrorReady))) blocking = true;
      if (status === 'DIRECT' || (status === 'MIRROR_REQUIRED' && mirrorReady)) plan.push({ row, result });
    }
    if (blocking) throw new Error('CHECK_ERRORS_OR_MIRROR_REQUIRES_PUBLIC_STORAGE_AND_OFF_VPS_RUNNER');
    console.log(JSON.stringify({ mode:apply ? 'apply' : 'dry-run', scanned:rows.length, planned:plan.length, counts }));
    if (!apply && !snapshotPath) return;
    const updates = [];
    for (const { row, result } of plan) {
      const mirrored = result.status === 'MIRROR_REQUIRED';
      const url = mirrored ? await upload(result.body, cfg, key) : result.image.href;
      const fields = { image_url:url, poster_url:url, banner_url:url, event_image:url, thumbnail_url:url,
        image_source:result.source.hostname, image_source_url:result.source.href, image_source_type:result.type,
        image_status:result.type === 'OFFICIAL_TICKETING' ? 'VERIFIED_AUTHORIZED_SELLER' : 'VERIFIED_OFFICIAL',
        image_origin_type:mirrored ? 'CLOUD_MIRROR' : policy.posterOrigin(result.image, result.type, result.source.href),
        image_verified_at:new Date().toISOString(), image_verified:true, image_verified_by:'TIKUM_POSTER_BACKFILL_V1',
        image_credit:result.source.hostname, image_attribution:result.source.hostname, broken_image_url:null, is_fallback_image:false };
      updates.push({ row, fields, snapshot:snapshotEntry(row,url,fields) });
    }
    if (snapshotPath) {
      const snapshot = { version:1, records:updates.map(update => update.snapshot) };
      if (!apply) {
        await writeFile(snapshotPath, JSON.stringify(snapshot,null,2)+'\n', { flag:'wx', mode:0o600 });
        return;
      }
      const expected = JSON.parse(await readFile(snapshotPath,'utf8'));
      if (fingerprint(snapshot) !== fingerprint(expected)) throw new Error('PLAN_CHANGED_REVIEW_AND_SNAPSHOT_AGAIN');
    }
    if (!updates.length) return;
    await client.query('BEGIN');
    for (const { row, fields } of updates) {
      const updated = await client.query(`UPDATE canonical_events SET metadata = coalesce(metadata,'{}'::jsonb) || $2::jsonb
        WHERE id=$1 AND metadata IS NOT DISTINCT FROM $3::jsonb AND is_verified = true ${active}`, [row.id, JSON.stringify(fields), row.metadata === null ? null : JSON.stringify(row.metadata)]);
      if (updated.rowCount !== 1) throw new Error('CATALOG_CHANGED_RETRY_DRY_RUN');
    }
    await client.query('COMMIT');
    console.log(`Updated ${plan.length} poster records`);
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally { client.release(); await pool.end(); }
}

if (require.main === module) main(process.argv.slice(2)).catch(err => {
  const safe = /^[A-Z0-9_-]+$/.test(err.code || err.message || '') ? (err.code || err.message) : 'BACKFILL_FAILED';
  console.error(safe); process.exitCode = 1;
});
module.exports = { imageDimensions, metaImages, findPoster, get, webp, parseScope };