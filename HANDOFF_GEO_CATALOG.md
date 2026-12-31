# Handoff — TIKUM vNext GEO-Ready Event Catalog, `/llms.txt` & Public Read-Only API

- **Tanggal:** 1 Januari 2027 WIB
- **Branch:** `feat/geo-catalog-llms-public-api` (dari `origin/main` `36d692a13448541631fae94ffd2882b660fd92fc`)
- **Ruang Lingkup:** Murni *read-only discovery & GEO* (tanpa checkout/booking AI, tanpa perubahan auth/pembayaran/admin).

## Modul Baru
- `src/discovery/publicCatalogProjection.js` — Proyeksi *allowlist-only* (17 field publik, bebas PII/email/HP/evidence/catatan admin), filter `city`/`category`/`q`/`from`/`to`/`status`, clamp `limit` (default 20, max 100), penghitungan kota aktif, dan generator OpenAPI `3.1.0`.
- `src/discovery/publicApiRouter.js` — Router `GET`/`HEAD` (405 untuk mutasi) dengan `Cache-Control: public, s-maxage=300, stale-while-revalidate=600` dan `Access-Control-Allow-Origin: *`:
  - `GET /api/public/events`
  - `GET /api/public/events/:slug`
  - `GET /api/public/cities`
  - `GET /api/public/openapi.json`
- `src/discovery/geoCityPage.js` — Renderer SSR untuk halaman kota `/events/kota/:city` dengan paragraf jawaban langsung, tabel jadwal WIB + rentang harga IDR, meta/canonical/OG unik, serta JSON-LD `ItemList` + `BreadcrumbList`.
- `test_geo_vnext_public_api.js` — Suite kontrak & privasi berbasis fixture lokal (0 panggilan jaringan eksternal).

## Integrasi Minimal pada File Eksisting
- `src/server.js` — Memasang `/api/public` di atas `paymentRouter`.
- `src/discovery/discoveryRouter.js` — Menambahkan `/events/kota/:city`, redirect 301 `/events/city/:city` → `/events/kota/:city`, JSON-LD `ItemList` + tautan kota aktif di `/events`, serta cache 180s untuk `/events` tanpa filter.
- `src/seo/TechnicalSEOService.js` — Memasukkan URL `/events/kota/:slug` aktif ke `/sitemap.xml`.
- `src/blog/blogRouter.js` — Memperbarui `/robots.txt` (izinkan bot AI & `/api/public/`, blokir `/api/admin`, `/api/auth`, `/admin`), `/llms.txt` (bilingual ID/EN + contoh query API), `/llms-full.txt` (hingga 100 event mendatang terdekat), dan `/sitemap.xml` dengan header `Cache-Control` (300s / 600s).

## Guardrails Terjaga
- Tidak menyentuh `ADMIN_PASSWORD`, `.env.production`, transaksi/pembayaran, `/etc/caddy/Caddyfile`, maupun 4 layanan PM2 saudara (`shinerva`, `shinerva-com`, `salmo-web-next`, `selidiki-app`).
