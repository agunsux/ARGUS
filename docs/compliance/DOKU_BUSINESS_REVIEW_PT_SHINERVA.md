> [!NOTE]
> **ARSIP RENCANA MIGRASI FASE 2 (`PT SHINERVA PRAJNA TEJAS`):**\
> Dokumen ini disimpan sebagai referensi migrasi badan hukum Fase 2. Untuk pengajuan aktif Fase 1 (melanjutkan akun merchant DOKU & rekening BNI Cabang Bandung yang sudah aktif), gunakan dokumen siap-kirim [DOKU_BUSINESS_REVIEW_CV_SURYA_CIPTA_MANDIRI.md](./DOKU_BUSINESS_REVIEW_CV_SURYA_CIPTA_MANDIRI.md).

# PENGAJUAN BUSINESS REVIEW & ONBOARDING MERCHANT — DOKU (PT NUSA SATU INTI ARTHA)

**Kepada Yth.**\
Tim Risk, Underwriting & Partnership\
**DOKU (PT Nusa Satu Inti Artha)**\

**Dari:**\
**PT SHINERVA PRAJNA TEJAS** (Badan Hukum: Perseroan Perorangan / PT Perorangan)\
Direktur: **Achmad Gunawan**\
Domisili: Jl. Pasirluyu No. 79, Bandung 40254, Jawa Barat, Indonesia\
Domain Layanan: `https://tikum.app`\
Email Resmi Korespondensi: `admin@tikum.app` (Support: `support@tikum.app`)\
Tanggal: 26 Desember 2026\

---

## 1. Profil Entitas & Legalitas

| Atribut | Keterangan |
| --- | --- |
| **Nama Badan Hukum** | **PT SHINERVA PRAJNA TEJAS** |
| **Bentuk Badan Hukum** | **PT Perorangan** (Perseroan Perorangan sesuai UU Cipta Kerja & PP No. 8 Tahun 2021) |
| **Dasar Pendirian** | **Sertifikat Pendaftaran & Pernyataan Pendirian AHU Kementerian Hukum dan HAM RI** *(bukan Akta Notaris reguler)* |
| **Direktur / Pendiri** | **Achmad Gunawan** |
| **Merek Konsumen (Produk)** | **TIKUM.app** (*Verified Secondary Ticket Marketplace*) |
| **Alamat Operasional** | Jl. Pasirluyu No. 79, Bandung 40254, Indonesia |
| **Rekening Settlement** | Rekening korporasi atas nama **PT SHINERVA PRAJNA TEJAS** (dilampirkan terpisah bersama NIB & NPWP saat onboarding final) |
| **Status Operasional Saat Ini** | **Pra-Peluncuran (`PRELAUNCH_LISTING_ONLY`)** — seluruh gerbang pembayaran live terkunci (`PAYMENT_GATEWAY_FROZEN=true`) hingga persetujuan tertulis DOKU diterbitkan |

---

## 2. Ringkasan Model Bisnis & 3 Lapis Perlindungan TIKUM.app

**TIKUM.app** adalah *secondary ticket marketplace* (bukan promotor atau penjual tiket primer) yang menjembatani penggemar konser/acara langsung yang berhalangan hadir dengan pembeli sah, tanpa praktik percaloan dan tanpa risiko tiket duplikat.

Untuk meminimalkan risiko *fraud*, *non-delivery*, dan *dispute*, TIKUM mengoperasikan **3 Lapis Perlindungan Terintegrasi (ARGUS Trust Engine)**:

1. **Lapis 1 — Digital KYC & Anti-Duplikasi:**
   - Verifikasi identitas penjual, validasi format e-voucher/barcode, pencegahan duplikasi listing tiket yang sama, serta kewajiban pencocokan data sumber promotor primer.
2. **Lapis 2 — Financial Hold & Release / Settlement Terkontrol:**
   - Dana pembayaran pembeli tidak diteruskan ke penjual saat checkout. Pembukuan internal *double-entry ledger* ARGUS memisahkan status konfirmasi gerbang pembayaran dari status pencairan penjual.
   - Pencairan penjual hanya dapat dipicu setelah **3 gerbang ketat terpenuhi serentak**: (a) verifikasi akses/tiket lulus, (b) `0` sengketa aktif, dan (c) otorisasi ganda **Maker–Checker** terdokumentasi.
3. **Lapis 3 — Verifikasi Fisik Venue PIC (Keunggulan Operasional TIKUM):**
   - Untuk acara berisiko tinggi dan wilayah operasional aktif (Jakarta & sekitarnya), TIKUM menyediakan **Event PIC (Person in Charge)** di Titik Kumpul venue untuk mendampingi serah terima, memverifikasi *scan* gerbang secara langsung, dan membuat berita acara bukti digital secara *real time* bila terjadi penolakan tiket di turnstile.

---

## 3. Kebijakan Kepatuhan Anti-Calo & Anti-Fraud

Sebagai bagian dari mitigasi risiko underwriting kategori *event ticketing*, sistem TIKUM menerapkan pagar aturan teknis yang terkunci di sisi server (*fail-closed*):

- **Pemblokiran Tiket Non-Transferable (`NON_TRANSFERABLE_ID_LOCK`):** Event dengan aturan promotor yang melarang penjualan ulang atau mensyaratkan identitas pembeli awal tanpa surat kuasa **otomatis dikunci dari pembuatan listing resale (`resale_listing_enabled=false`)**.
- **Batas Harga Wajar & `BELOW_FACE_VALUE_ONLY`:** Event yang mewajibkan penjualan setara/di bawah harga resmi dikunci pada ambang nilai nominal resmi; seluruh listing lain tunduk pada batas *markup* ketat dan kebijakan biaya transparan (**DualTierFeePolicy V2**, minimum harga listing Rp 500.000).
- **Jendela Transaksi `H+7` s.d. `H+120` per Tanggal Tayang (`show_dates`):** Listing baru ditolak otomatis untuk tanggal tayang kurang dari 7 hari sebelum acara (`MIN_EVENT_LEAD_DAYS=7`) atau lebih dari 120 hari, guna memastikan kecukupan waktu verifikasi dan kepastian penyelenggaraan acara.
- **Pembatasan Kanal Risiko Rendah (Fase Awal):** TIKUM **memblokir `CREDIT_CARD`, `PAYLATER`, dan `DIRECT_DEBIT`** pada fase awal peluncuran, sehingga risiko *friendly-fraud chargeback* kartu kredit ditekan seminimal mungkin. Fokus kanal adalah **QRIS** dan **Virtual Account (BCA, Mandiri, BNI, BRI, CIMB, Permata)**.
- **Integritas Webhook & Rekonsiliasi:** Seluruh callback DOKU diverifikasi menggunakan HMAC-SHA256 `timingSafeEqual` atas *raw body* dengan jendela anti-replay 300 detik, diverifikasi ulang (*server-to-server inquiry*) via `GET /orders/v1/status/{invoice}`, dan dilengkapi antrean *recheck* otomatis (`15s → 30s → 60s → 120s`) untuk menangani jeda propagasi status 60 detik tanpa mutasi palsu.

### Ringkasan SLA Pencairan & Dispute (Selaras Fase 1 CV Surya Cipta Mandiri)
- **Pencairan Normal:** **maksimal 3×24 jam hari kerja** setelah Opsi A (konfirmasi masuk gerbang oleh PIC tanpa insiden) atau Opsi B (48 jam pasca-acara tanpa sengketa terbuka).
- **Dispute / Sengketa:** status otomatis `DISPUTED` dan pencairan dibekukan melewati 3×24 jam kerja → **pengumpulan bukti maks. 5×24 jam kerja** → **investigasi & keputusan manusia Maker–Checker maks. 7–14 hari kerja** sejak bukti lengkap (PIC & penjual dilarang memutus sengketa miliknya) → *refund* penuh/parsial via jalur resmi DOKU atau pelepasan dana maks. 3×24 jam hari kerja bila klaim ditolak.

---

## 4. Daftar 5 Konfirmasi Tertulis Wajib yang Dimohonkan dari DOKU

Sebelum membuka mode transaksi live (`PAYMENT_GATEWAY_FROZEN=false`) dan mengeksekusi aktivasi host produksi `https://api.doku.com`, **PT SHINERVA PRAJNA TEJAS** memohon **5 konfirmasi tertulis** berikut dari tim Risk, Underwriting & Partnership DOKU:

1. **Persetujuan Underwriting Kategori Bisnis (*Secondary Ticket Marketplace*) untuk PT Perorangan:**\
   Konfirmasi tertulis bahwa model bisnis *secondary ticket marketplace* TIKUM.app yang dioperasikan oleh **PT SHINERVA PRAJNA TEJAS (PT Perorangan)** disetujui oleh komite Risk & Compliance DOKU.
2. **Kelayakan & Batas Maksimum Durasi Fitur *Hold & Release* / *Settlement Terkontrol*:**\
   Konfirmasi tertulis mengenai ketersediaan layanan **Payment Gateway + Hold & Release** berizin Bank Indonesia pada akun merchant kami (dengan membedakan secara tegas bahwa layanan ini adalah penahanan *settlement* payment gateway, bukan rekening escrow perbankan), serta **batas maksimum durasi penahanan dana melampaui tanggal acara + masa investigasi sengketa** (pencairan normal 3×24 jam hari kerja, ditambah hingga 5×24 jam kerja bukti + 7–14 hari kerja investigasi + 3×24 jam hari kerja eksekusi akhir bila `DISPUTED`; apakah mendukung 30/60/90/120+ hari).
3. **Aktivasi & Spesifikasi Teknis *Refund API* dan *Disbursement / Payout API*:**\
   Konfirmasi tertulis atas aktivasi, path endpoint, *rate limit*, dan SLA pemrosesan **DOKU Refund API** (untuk pembatalan promotor / penolakan gerbang) serta **DOKU Disbursement / Payout API** (atau konfirmasi apakah pencairan penjual sementara dijalankan melalui settlement ke rekening PT Shinerva Prajna Tejas + transfer bank manual teraudit Maker–Checker).
4. **Daftar Metode Pembayaran Disetujui, Jadwal *Settlement*, & Struktur MDR:**\
   Konfirmasi tertulis atas metode pembayaran yang diaktifkan (**QRIS** serta **Virtual Account BCA, Mandiri, BNI, BRI, CIMB, dan Permata**), jadwal *settlement* ($T+n$), biaya MDR per kanal, dan batas maksimum nominal per transaksi.
5. **Daftar Dokumen Onboarding Final PT Perorangan:**\
   Konfirmasi daftar dokumen final yang diperlukan untuk aktivasi kredensial Sandbox penuh dan Production (Sertifikat Pendaftaran & Pernyataan Pendirian AHU PT Perorangan, NIB, NPWP PT, KTP & NPWP Direktur Achmad Gunawan, rekening korporasi atas nama PT Shinerva Prajna Tejas, serta format **Surat Instruksi Pelimpahan Dana / Perjanjian Merchant** DOKU).

---

## 5. Kesiapan Teknis Integrasi

Kode integrasi DOKU di repositori TIKUM (`DokuPaymentProvider.js`, `PaymentService.js`, `DualTierFeePolicy.js`) telah disiapkan dengan:
- Isolasi penuh antara Sandbox (`https://api-sandbox.doku.com`) dan Production (`https://api.doku.com`) di balik 4 gerbang kunci (`PAYMENT_GATEWAY_FROZEN=false`, `ENABLE_DOKU_PRODUCTION=true`, `DOKU_WRITTEN_APPROVAL_CONFIRMED=true`, `DOKU_CONTRACT_VERIFIED=true`).
- Implementasi HMAC-SHA256 DOKU (Direct API v2 VA/QRIS, Hosted Checkout v1, Refund API, Release API, Disbursement API dengan fallback `MANUAL_BANK_SETTLEMENT`, dan Status Reconciliation).
- Kesiapan pengujian Sandbox E2E segera setelah kredensial Sandbox resmi dan surat tanggapan dari DOKU kami terima.

Atas perhatian, tinjauan, dan dukungan tim DOKU, kami mengucapkan terima kasih.

Hormat kami,

**Achmad Gunawan**\
Direktur — **PT SHINERVA PRAJNA TEJAS** (PT Perorangan)\
`https://tikum.app` | `admin@tikum.app`
