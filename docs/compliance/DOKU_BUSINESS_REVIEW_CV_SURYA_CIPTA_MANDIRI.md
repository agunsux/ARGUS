# PENGAJUAN BUSINESS REVIEW & PEMBARUAN UNIT USAHA — DOKU (PT NUSA SATU INTI ARTHA)

**Kepada Yth.**\
Tim Risk, Underwriting, Compliance & Partnership\
**DOKU (PT Nusa Satu Inti Artha)**\

**Dari:**\
**CV SURYA CIPTA MANDIRI** (Badan Usaha: Commanditaire Vennootschap / CV)\
Pimpinan / Direktur: **Achmad Gunawan**\
Domisili: Jl. Pasirluyu No. 79, Bandung 40254, Jawa Barat, Indonesia\
Domain Layanan Aktif: `https://tikum.app`\
Email Resmi Korespondensi: `admin@tikum.app` (Support: `support@tikum.app`)\
Tanggal: 26 Desember 2026\

---

## 1. Profil Entitas, Kelanjutan Akun Lama & Klarifikasi Anti-Duplikasi

**CV SURYA CIPTA MANDIRI** mengajukan pembaruan profil unit usaha / *business review* atas **akun merchant DOKU lama yang sudah aktif atas nama CV Surya Cipta Mandiri** untuk melayani platform **TIKUM.app** (*Verified Secondary Ticket Marketplace*).

> **Klarifikasi Transparan Penangguhan Pendaftaran Entitas Baru (Bukan Akun Duplikat):**\
> Sebelumnya sempat dipertimbangkan pendaftaran entitas baru **PT Shinerva Prajna Tejas (PT Perorangan)** untuk operasional masa depan (*Fase 2*). Guna mempercepat proses verifikasi dan menjaga kesinambungan rekam jejak merchant serta rekening settlement aktif, **kami menangguhkan pengajuan merchant baru atas nama PT Shinerva Prajna Tejas** dan memusatkan seluruh operasional awal **TIKUM.app** di bawah **akun aktif CV Surya Cipta Mandiri**. Seluruh halaman publik, syarat & ketentuan, kebijakan privasi, FAQ, dan footer di `https://tikum.app` telah diselaraskan 100% ke **CV Surya Cipta Mandiri** (*0 entity mismatch*).

| Atribut | Keterangan |
| --- | --- |
| **Nama Badan Usaha** | **CV SURYA CIPTA MANDIRI** |
| **Bentuk Badan Usaha** | **CV** (*Commanditaire Vennootschap*) |
| **Pimpinan / Direktur** | **Achmad Gunawan** |
| **Merek Konsumen (Produk)** | **TIKUM.app** (*Verified Secondary Ticket Marketplace*) |
| **Alamat Operasional** | Jl. Pasirluyu No. 79, Bandung 40254, Jawa Barat, Indonesia |
| **Rekening Settlement** | **BNI Cabang Bandung** a.n. **CV SURYA CIPTA MANDIRI** — No. Rekening: `[LAMPIRKAN_SAAT_ONBOARDING_FINAL]` |
| **NIB & NPWP Badan Usaha** | `[LAMPIRKAN_SALINAN_RESMI_SAAT_ONBOARDING_FINAL]` *(tidak dipublikasikan pada repositori publik)* |
| **Status Operasional Saat Ini** | **Pra-Peluncuran (`PRELAUNCH_LISTING_ONLY`)** — seluruh gerbang pembayaran live terkunci (`PAYMENT_GATEWAY_FROZEN=true`) hingga persetujuan tertulis DOKU diterbitkan |

---

## 2. Ringkasan Model Bisnis & 3 Lapis Perlindungan ARGUS

**TIKUM.app** adalah *secondary ticket marketplace* (bukan promotor atau penjual tiket primer) yang mempertemukan pemilik tiket sah yang berhalangan hadir dengan pembeli, tanpa praktik percaloan dan tanpa risiko tiket duplikat.

Untuk menekan risiko *fraud*, *non-delivery*, dan *dispute*, TIKUM mengoperasikan **3 Lapis Perlindungan Terintegrasi (ARGUS Trust Engine)**:

1. **Lapis 1 — Digital KYC & Anti-Duplikasi:**
   - Verifikasi identitas penjual, validasi format e-voucher/barcode, pencegahan duplikasi listing tiket yang sama, serta kewajiban pencocokan data sumber promotor primer.
2. **Lapis 2 — Financial Hold & Release / Settlement Terkontrol:**
   - Dana pembayaran pembeli tidak diteruskan ke penjual saat checkout. Pembukuan internal *double-entry ledger* ARGUS memisahkan status konfirmasi gerbang pembayaran dari status pencairan penjual.
   - Pencairan penjual hanya dapat dipicu setelah **3 gerbang ketat terpenuhi serentak**: (a) verifikasi akses/tiket lulus, (b) `0` sengketa aktif, dan (c) otorisasi ganda **Maker–Checker** terdokumentasi.
3. **Lapis 3 — Verifikasi Fisik Venue PIC (Keunggulan Operasional TIKUM):**
   - Untuk acara berisiko tinggi dan wilayah operasional aktif (Jabodetabek & Bandung), TIKUM menyediakan **Event PIC (Person in Charge)** di Titik Kumpul venue untuk mendampingi serah terima, memverifikasi *scan* gerbang secara langsung, dan membuat berita acara bukti digital secara *real time* bila terjadi penolakan tiket di turnstile.

---

## 3. Kebijakan Kepatuhan Anti-Calo & Anti-Fraud

Sebagai bagian dari mitigasi risiko underwriting kategori *event ticketing*, sistem TIKUM menerapkan pagar aturan teknis sisi server (*fail-closed*):

- **Pemblokiran Tiket Non-Transferable (`NON_TRANSFERABLE_ID_LOCK`):** Event dengan aturan promotor yang melarang penjualan ulang atau mewajibkan identitas pembeli awal tanpa surat kuasa **otomatis dikunci dari listing resale (`resale_listing_enabled=false`)**.
- **Batas Harga Wajar & `BELOW_FACE_VALUE_ONLY`:** Event dengan syarat penjualan setara/di bawah harga resmi dikunci pada nominal resmi; listing lain tunduk pada batas *markup* ketat (+30% maks.) dan struktur biaya transparan (**DualTierFeePolicy V2**, minimum harga listing Rp 500.000).
- **Jendela Transaksi `H+7` s.d. `H+120` per Tanggal Tayang (`show_dates`):** Listing baru ditolak otomatis untuk tanggal tayang `< 7` hari sebelum acara (`MIN_EVENT_LEAD_DAYS=7`) atau `> 120` hari, untuk menjamin kecukupan waktu verifikasi.
- **Kanal Risiko Rendah (VA & QRIS Only — Tolak CC & Paylater):** Pada fase awal peluncuran, TIKUM **hanya membuka Virtual Account (BCA, Mandiri, BNI, BRI, CIMB, Permata) dan QRIS**, serta **menolak tegas `CREDIT_CARD`, `PAYLATER`, dan `DIRECT_DEBIT`** guna meminimalkan risiko *friendly-fraud chargeback* kartu kredit.
- **Integritas Webhook & Rekonsiliasi:** Seluruh callback DOKU diverifikasi dengan HMAC-SHA256 `timingSafeEqual` atas *raw body* (anti-replay 300 detik), dikonfirmasi ulang via *server-to-server inquiry* `GET /orders/v1/status/{invoice}`, dan dilengkapi antrean *recheck* otomatis (`15s → 30s → 60s → 120s`) untuk menangani jeda propagasi status 60 detik tanpa mutasi palsu.

---

## 3A. SLA Pencairan Normal (3×24 Jam Hari Kerja) & Alur Dispute / Investigasi

Untuk menjaga transparansi penuh antara perjanjian underwriting DOKU dan seluruh halaman publik `https://tikum.app`, berikut SLA resmi penyelesaian dana TIKUM:

### Pencairan Normal (*Payout / Release*)
- **SLA Pencairan:** **maksimal 3×24 jam hari kerja** setelah kondisi penyelesaian terpenuhi:
  - **Opsi A — Pendampingan PIC di Venue (`TIKUM_VENUE_PIC`):** memenuhi syarat setelah Event PIC mengonfirmasi pembeli berhasil masuk gerbang (`ENTRY_CONFIRMED`) dan tidak ada laporan insiden.
  - **Opsi B — Transfer Mandiri tanpa PIC (`SELLER_MANAGED`):** memenuhi syarat setelah jendela pelaporan pasca-acara (**48 jam**) berakhir tanpa sengketa terbuka.

### Alur Dispute / Sengketa (*Hold Melampaui Batas 3×24 Jam*)
- Begitu laporan kendala dibuka, status transaksi berubah menjadi **`DISPUTED`** dan **pencairan dana ke penjual otomatis dibekukan melewati batas 3×24 jam hari kerja**.
- **Fase Pengumpulan Bukti:** maksimal **5×24 jam kerja** sejak laporan dibuka (bukti pembelian awal, log transfer resmi, foto/video ber-*timestamp* di gerbang venue, laporan Event PIC bila Opsi A, serta klarifikasi penjual).
- **Fase Investigasi & Keputusan (Maker–Checker Manusia):** maksimal **7–14 hari kerja** sejak bukti dinyatakan lengkap (**bukan** keputusan mesin otomatis; Event PIC yang bertugas dan penjual **dilarang** memutus sengketa miliknya).
- **Eksekusi Akhir:**
  - Bila klaim pembeli sah: ***refund* penuh/parsial melalui jalur resmi DOKU**.
  - Bila klaim ditolak: **pelepasan dana (*payout/release*) ke penjual maksimal 3×24 jam hari kerja** setelah keputusan akhir ditetapkan.

---

## 4. Daftar 5 Konfirmasi Tertulis Wajib yang Dimohonkan dari DOKU

Sebelum membuka mode transaksi live (`PAYMENT_GATEWAY_FROZEN=false`) dan mengaktifkan host produksi `https://api.doku.com`, **CV SURYA CIPTA MANDIRI** memohon **5 konfirmasi tertulis** dari tim Risk, Underwriting, Compliance & Partnership DOKU:

1. **Persetujuan Kategori Bisnis (*Secondary Ticket Marketplace*) pada Akun Aktif CV Surya Cipta Mandiri:**\
   Konfirmasi tertulis bahwa operasional **TIKUM.app** sebagai *secondary ticket marketplace* diizinkan berjalan di bawah akun merchant aktif **CV Surya Cipta Mandiri** (dengan penangguhan pendaftaran PT Shinerva Prajna Tejas hingga Fase 2).
2. **Kelayakan & Batas Maksimum Durasi Fitur *Hold & Release* / *Settlement Terkontrol*:**\
   Konfirmasi tertulis ketersediaan layanan **Payment Gateway + Hold & Release** berizin Bank Indonesia pada akun kami (membedakan tegas antara penahanan *settlement* payment gateway dan rekening escrow perbankan), serta **batas maksimum durasi penahanan dana agar mampu menahan dana melampaui tanggal acara + masa investigasi sengketa** (pencairan normal 3×24 jam hari kerja; bila `DISPUTED`, ditambah pengumpulan bukti hingga 5×24 jam kerja + investigasi manusia Maker–Checker 7–14 hari kerja + eksekusi akhir 3×24 jam hari kerja — mohon konfirmasi apakah mendukung 30/60/90/120+ hari).
3. **Aktivasi & Spesifikasi Teknis *Refund API* dan *Disbursement / Payout API*:**\
   Konfirmasi tertulis atas aktivasi, endpoint, *rate limit*, dan SLA **DOKU Refund API** serta **DOKU Disbursement / Payout API** (atau konfirmasi apakah pencairan penjual dijalankan melalui settlement ke rekening **BNI Cabang Bandung a.n. CV Surya Cipta Mandiri** diikuti transfer bank manual teraudit Maker–Checker).
4. **Daftar Metode Pembayaran Disetujui, Jadwal *Settlement*, & Struktur MDR:**\
   Konfirmasi tertulis kanal yang diaktifkan (**QRIS** serta **Virtual Account BCA, Mandiri, BNI, BRI, CIMB, dan Permata**; tanpa `CREDIT_CARD`/`PAYLATER`), jadwal *settlement* ($T+n$), biaya MDR per kanal, dan batas maksimum nominal per transaksi.
5. **Konfirmasi Dokumen Final & Format *Surat Instruksi Pelimpahan Dana* Terbaru Bermeterai Rp10.000:**\
   Konfirmasi daftar dokumen pembaruan final akun CV Surya Cipta Mandiri (Akta & legalitas CV, NIB, NPWP CV, KTP & NPWP Pimpinan Achmad Gunawan, bukti rekening **BNI Cabang Bandung a.n. CV Surya Cipta Mandiri**) serta **format resmi *Surat Instruksi Pelimpahan Dana* terbaru bermeterai Rp10.000** bila diperlukan untuk pelimpahan/penyesuaian rekening settlement atau migrasi entitas pada Fase 2 nanti.

---

## 5. Kesiapan Teknis Integrasi

Kode integrasi DOKU (`DokuPaymentProvider.js`, `PaymentService.js`, `DualTierFeePolicy.js`, `businessProfile.js`) telah disiapkan dengan:
- Selector entitas env-driven (`LEGAL_ENTITY_PROFILE=cv_surya_cipta_mandiri` aktif secara default; siap dialihkan ke `pt_shinerva_prajna_tejas` pada Fase 2 tanpa mengubah kode).
- Isolasi penuh Sandbox (`https://api-sandbox.doku.com`) dan Production (`https://api.doku.com`) di balik 4 gerbang kunci (`PAYMENT_GATEWAY_FROZEN=false`, `ENABLE_DOKU_PRODUCTION=true`, `DOKU_WRITTEN_APPROVAL_CONFIRMED=true`, `DOKU_CONTRACT_VERIFIED=true`).
- Implementasi HMAC-SHA256 DOKU (Direct API v2 VA/QRIS, Hosted Checkout v1, Refund API, Release API, Disbursement API dengan fallback `MANUAL_BANK_SETTLEMENT`, dan Status Reconciliation).

Atas perhatian, tinjauan, dan dukungan tim DOKU, kami mengucapkan terima kasih.

Hormat kami,

**Achmad Gunawan**\
Pimpinan / Direktur — **CV SURYA CIPTA MANDIRI**\
`https://tikum.app` | `admin@tikum.app`
