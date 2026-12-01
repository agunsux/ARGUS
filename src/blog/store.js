'use strict';

const { randomUUID } = require('node:crypto');
const { getSharedPool } = require('../storage/connectionPool');
const { GeoSeoScorer } = require('./GeoSeoScorer');
const { articleRepository } = require('../content/ArticleRepository');

const VISIBLE = "(status = 'PUBLISHED' OR (status = 'SCHEDULED' AND scheduled_publish_at <= NOW()))";
const CATEGORIES = { PRICE_GUIDE: 'Harga & biaya', ANTI_SCAM_SAFETY: 'Keamanan tiket', ASEAN_GUIDE: 'Konser ASEAN', TIPS_TICKETING: 'Checklist tiket' };
const STATUSES = ['DRAFT', 'SCHEDULED', 'PUBLISHED', 'ARCHIVED'];
const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const reserved = new Set(['author', 'editorial-standards', 'tentang-editorial', 'category']);
function problem(status, message) { return Object.assign(new Error(message), { status }); }
function validate(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw problem(400, 'Artikel harus berupa objek.');
  const text = (item, key, max, required = true) => {
    const value = item?.[key] ?? '';
    if (typeof value !== 'string' || value.length > max || (required && !value.trim())) throw problem(400, `Kolom ${key} tidak valid.`);
    return value.trim();
  };
  const list = (key, max, parse) => {
    const items = raw[key] ?? [];
    if (!Array.isArray(items) || items.length > max) throw problem(400, `Kolom ${key} tidak valid.`);
    return items.map(parse);
  };
  const slug = text(raw, 'slug', 160);
  if (!slugPattern.test(slug) || reserved.has(slug) || articleRepository.getArticleBySlug(slug)) throw problem(409, `Slug tidak tersedia: ${slug}`);
  const status = raw.status ?? 'DRAFT';
  if (!STATUSES.includes(status) || !Object.hasOwn(CATEGORIES, raw.category)) throw problem(400, 'Status atau kategori tidak valid.');
  const date = raw.scheduled_publish_at;
  if (date != null && (typeof date !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d{1,3})?)?(?:Z|[+-]\d\d:\d\d)$/.test(date) || !Number.isFinite(Date.parse(date)))) throw problem(400, 'Jadwal harus berupa ISO 8601 dengan zona waktu.');
  if (status === 'SCHEDULED' && !date) throw problem(400, 'Artikel terjadwal wajib memiliki waktu rilis.');
  const lang = raw.lang ?? 'id';
  if (!['id', 'en', 'ms', 'tl', 'th'].includes(lang)) throw problem(400, 'Bahasa tidak valid.');
  const document = { title: text(raw, 'title', 220), category: raw.category, lang,
    tldr: text(raw, 'tldr', 1800), body_markdown: text(raw, 'body_markdown', 35000),
    author_name: text(raw, 'author_name', 150), reviewed_by: text(raw, 'reviewed_by', 150, false), featured: raw.featured === true,
    key_facts_json: list('key_facts_json', 20, item => ({ label: text(item, 'label', 160), value: text(item, 'value', 1200) })),
    faq_json: list('faq_json', 20, item => ({ question: text(item, 'question', 260), answer: text(item, 'answer', 2000) })),
    related_event_slugs: [...new Set(list('related_event_slugs', 8, item => {
      if (typeof item !== 'string' || item.length > 255 || !slugPattern.test(item)) throw problem(400, 'Slug event tidak valid.');
      return item;
    }))] };
  if (['SCHEDULED', 'PUBLISHED'].includes(status) && (!document.key_facts_json.length || !document.faq_json.length)) throw problem(400, 'Lengkapi tabel fakta dan FAQ sebelum rilis.');
  const audit = GeoSeoScorer.evaluate({ ...document, slug, updated_at: new Date().toISOString() });
  if (audit.violations.length && ['SCHEDULED', 'PUBLISHED'].includes(status)) throw problem(400, audit.violations.join(' '));
  return { slug, status, scheduled_publish_at: status === 'SCHEDULED' ? new Date(date).toISOString() : null, document, geo_score: audit.geo_score, geo_audit_json: audit };
}
const unpack = row => row && ({ ...row.document, ...Object.fromEntries(Object.entries(row).filter(([key]) => key !== 'document')) });
const visible = (row, now) => row.status === 'PUBLISHED' || (row.status === 'SCHEDULED' && row.scheduled_publish_at && new Date(row.scheduled_publish_at) <= now);
const order = (a, b) => +new Date(b.published_at || b.scheduled_publish_at || b.updated_at) - +new Date(a.published_at || a.scheduled_publish_at || a.updated_at) || a.slug.localeCompare(b.slug);

function createStore({ pool, clock = () => new Date(), offline = false } = {}) {
  const rows = new Map(), runs = [];
  const query = async (...args) => {
    if (!pool) throw problem(503, 'Penyimpanan blog tidak tersedia.');
    return pool.query(...args);
  };
  const values = p => [p.slug, p.status, p.scheduled_publish_at, JSON.stringify(p.document), p.geo_score, JSON.stringify(p.geo_audit_json)];
  const insert = (db, p, ignore = false) => db(`INSERT INTO public.blog_posts (id,slug,status,scheduled_publish_at,document,geo_score,geo_audit_json,published_at)
    VALUES ($7,$1,$2,$3,$4,$5,$6,CASE WHEN $2='PUBLISHED' THEN NOW() END) ${ignore ? 'ON CONFLICT (slug) DO NOTHING' : ''} RETURNING *`, [...values(p), randomUUID()]);
  const memorySave = (p, old) => {
    const stamp = clock().toISOString();
    const row = { ...p, id: old?.id || randomUUID(), updated_at: stamp,
      published_at: p.status === 'PUBLISHED' ? (old?.published_at || (visible(old || {}, clock()) && old?.scheduled_publish_at) || stamp) : null };
    rows.set(row.id, row);
    return row;
  };
  const bySlug = slug => [...rows.values()].find(r => r.slug === slug);
  const check = (items, known) => {
    const seen = new Set(known);
    for (const p of items) {
      if (seen.has(p.slug)) throw problem(409, `Slug duplikat: ${p.slug}`);
      seen.add(p.slug);
    }
  };
  return {
    async publicList() {
      if (offline) return [...rows.values()].filter(p => visible(p, clock())).sort(order).map(unpack);
      return (await query(`SELECT * FROM public.blog_posts WHERE ${VISIBLE} ORDER BY COALESCE(published_at,scheduled_publish_at,updated_at) DESC, slug`)).rows.map(unpack);
    },
    async lookupSlug(slug) {
      if (offline) { const p = bySlug(slug); return p ? { exists: true, post: visible(p, clock()) ? unpack(p) : null } : { exists: false }; }
      const row = (await query(`SELECT ${VISIBLE} AS is_visible, CASE WHEN ${VISIBLE} THEN to_jsonb(p) END AS post FROM public.blog_posts p WHERE slug=$1`, [slug])).rows[0];
      return row ? { exists: true, post: unpack(row.post) } : { exists: false };
    },
    async list() {
      return (offline ? [...rows.values()] : (await query('SELECT * FROM public.blog_posts ORDER BY updated_at DESC, slug')).rows).map(unpack);
    },
    async get(id) {
      if (!/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(id)) return null;
      return unpack(offline ? rows.get(id) : (await query('SELECT * FROM public.blog_posts WHERE id=$1', [id])).rows[0]);
    },
    async save(raw, id) {
      const old = id ? await this.get(id) : null;
      if (id && !old) throw problem(404, 'Artikel tidak ditemukan.');
      if (old && raw.slug && old.slug !== raw.slug) throw problem(400, 'Slug yang sudah tersimpan tidak dapat diubah.');
      const p = validate({ ...old, ...raw });
      if (offline) {
        if (!old) check([p], [...rows.values()].map(r => r.slug));
        return unpack(memorySave(p, old));
      }
      if (!id) return unpack((await insert(query, p)).rows[0]);
      const row = (await query(`UPDATE public.blog_posts SET status=$2,scheduled_publish_at=$3,document=$4,geo_score=$5,geo_audit_json=$6,
        published_at=CASE WHEN $2='PUBLISHED' THEN COALESCE(published_at,CASE WHEN ${VISIBLE} THEN scheduled_publish_at END,NOW()) END,
        updated_at=NOW() WHERE id=$7 AND slug=$1 RETURNING *`, [...values(p), id])).rows[0];
      if (!row) throw problem(404, 'Artikel tidak ditemukan.');
      return unpack(row);
    },
    async batch(raw, { dryRun = false, seed = false } = {}) {
      if (!Array.isArray(raw) || raw.length < 1 || raw.length > 40) throw problem(400, 'Batch harus berisi 1–40 artikel.');
      const items = raw.map(validate);
      check(items, []);
      if (dryRun || offline) {
        const existing = (await this.list()).map(r => r.slug);
        if (!seed) check(items, existing);
        if (dryRun) return items.map(p => ({ ...unpack(p), skipped: existing.includes(p.slug) }));
        return items.map(p => existing.includes(p.slug) ? null : unpack(memorySave(p))).filter(Boolean);
      }
      if (!pool) throw problem(503, 'Penyimpanan blog tidak tersedia.');
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const saved = [];
        for (const p of items) {
          const row = (await insert(client.query.bind(client), p, seed)).rows[0];
          if (row) saved.push(unpack(row));
        }
        await client.query('COMMIT');
        return saved;
      } catch (err) { await client.query('ROLLBACK'); throw err; }
      finally { client.release(); }
    },
    async publish(trigger, actor = null) {
      if (!['VERCEL_CRON', 'ADMIN_MANUAL'].includes(trigger)) throw problem(400, 'Trigger tidak valid.');
      if (offline) {
        const due = [...rows.values()].filter(p => p.status === 'SCHEDULED' && visible(p, clock()));
        const stamp = clock().toISOString();
        for (const p of due) Object.assign(p, { status: 'PUBLISHED', published_at: p.published_at || p.scheduled_publish_at || stamp, updated_at: stamp });
        const run = { id: runs.length + 1, trigger_source: trigger, actor_id: actor, published_count: due.length, executed_at: stamp };
        runs.unshift(run);
        return run;
      }
      return (await query(`WITH released AS (
        UPDATE public.blog_posts SET status='PUBLISHED', published_at=COALESCE(published_at,scheduled_publish_at,NOW()), updated_at=NOW()
        WHERE status='SCHEDULED' AND scheduled_publish_at<=NOW() RETURNING id)
        INSERT INTO public.blog_publish_runs (trigger_source,actor_id,published_count)
        SELECT $1,$2,count(*)::integer FROM released RETURNING *`, [trigger, actor])).rows[0];
    },
    async recentRuns() {
      return offline ? runs.slice(0, 10) : (await query('SELECT * FROM public.blog_publish_runs ORDER BY id DESC LIMIT 10')).rows;
    },
    async related(slugs) {
      if (offline || !slugs?.length) return [];
      return (await query(`SELECT slug,canonical_name,venue_name,city,start_date::text FROM public.canonical_events
        WHERE slug=ANY($1) AND public_visibility IS TRUE AND (is_verified IS TRUE OR verification_status IN ('VERIFIED','PRIMARY_SOURCE_VERIFIED'))
        AND COALESCE(verification_status,'') NOT IN ('CANCELLED','STALE','REJECTED','EXPIRED') AND COALESCE(lifecycle_status,'') <> 'CANCELLED'
        AND COALESCE(archive_status,'ACTIVE')='ACTIVE' AND COALESCE(end_date,start_date) >= (NOW() AT TIME ZONE 'Asia/Jakarta')::date
        ORDER BY start_date,slug`, [slugs])).rows;
    }
  };
}
let instance;
function getBlogStore() {
  if (!instance) {
    const offline = process.env.NODE_ENV === 'test' && !process.env.VERCEL;
    const url = process.env.BLOG_DATABASE_URL || process.env.TARGET_DATABASE_URL || process.env.DATABASE_URL || process.env.POSTGRES_URL || process.env.SUPABASE_DB_URL;
    instance = createStore({ offline, pool: !offline && url ? getSharedPool(url) : null });
  }
  return instance;
}
module.exports = { createStore, getBlogStore, validate, CATEGORIES, visible, problem, slugPattern };