# PENGAJUAN COMPLIANCE & KLARIFIKASI TEKNIS — IPAYMU (`CV SURYA CIPTA MANDIRI`)

**Kepada Yth.**\
Tim Risk, Compliance & Partnership\
**iPaymu (PT Inti Prima Mandiri Utama)**\

**Dari:**\
**CV SURYA CIPTA MANDIRI** (Badan Usaha: Commanditaire Vennootschap / CV)\
Pimpinan / Direktur: **Achmad Gunawan**\
Alamat: Jl. Pasirluyu No. 79, Bandung 40254, Jawa Barat, Indonesia\
Domain Layanan: `https://tikum.app`\
Email Resmi: `admin@tikum.app` (Support: `support@tikum.app`)\
Tanggal: 26 Desember 2026\

---

## Tujuan Surat

Menindaklanjuti evaluasi teknis terkait batas escrow standar 7–10 hari pada API v2 iPaymu, **CV SURYA CIPTA MANDIRI** mengajukan **4 gerbang klarifikasi & persetujuan tertulis** sebagai prasyarat aktivasi jalur pembayaran cadangan (*secondary failover*) iPaymu untuk platform **TIKUM.app**.

> **Catatan Kepemilikan Badan Hukum:**\
> Operasional awal **TIKUM.app** berjalan di bawah **CV SURYA CIPTA MANDIRI** (seluruh halaman legal & publik di `https://tikum.app` telah selaras). **Apabila akun aktif iPaymu saat ini sudah terdaftar atas nama CV Surya Cipta Mandiri, maka tidak diperlukan proses migrasi badan hukum pada Fase 1.** Rencana migrasi ke **PT Shinerva Prajna Tejas (PT Perorangan)** disimpan khusus untuk Fase 2 setelah operasional awal stabil (lihat arsip `IPAYMU_BUSINESS_REVIEW_PT_SHINERVA.md`).

> **Status Operasional Saat Ini:** Seluruh gerbang pembayaran live TIKUM tetap terkunci (`MARKETPLACE_MODE=PRELAUNCH_LISTING_ONLY`, `PAYMENT_GATEWAY_FROZEN=true`) dan jalur iPaymu dinonaktifkan secara default hingga seluruh 4 gerbang di bawah memperoleh konfirmasi tertulis dari tim Compliance iPaymu.

---

## 4 Gerbang Keputusan Wajib iPaymu

### 1. Konfirmasi Verifikasi Badan Hukum Aktif (`CV SURYA CIPTA MANDIRI`)
- Mohon konfirmasi tertulis bahwa status akun merchant **CV SURYA CIPTA MANDIRI** aktif, terverifikasi, dan selaras dengan rekening settlement **BNI Cabang Bandung a.n. CV SURYA CIPTA MANDIRI** (`[LAMPIRKAN_NO_REKENING_SAAT_VERIFIKASI_PRIVAT]`).
- Bila akun iPaymu aktif saat ini **sudah atas nama CV Surya Cipta Mandiri**, tidak diperlukan migrasi badan hukum; mohon konfirmasi apakah ada dokumen tambahan yang diperlukan untuk menambahkan unit usaha `https://tikum.app`.

### 2. Persetujuan Tertulis Model Bisnis *Secondary Ticket Marketplace* (`TIKUM.app`)
- Memohon persetujuan tertulis underwriting/compliance iPaymu terhadap model bisnis **TIKUM.app** sebagai *secondary ticket marketplace* dengan 3 lapis perlindungan ARGUS:
  1. Verifikasi KYC penjual & anti-duplikasi barcode.
  2. Pemblokiran otomatis tiket non-transferable (`NON_TRANSFERABLE_ID_LOCK`), pembatasan harga (`BELOW_FACE_VALUE_ONLY`, maks. +30%), dan jendela transaksi `H+7` s.d. `H+120` per tanggal tayang (`show_dates`).
  3. Verifikasi fisik di gerbang venue oleh **Event PIC** (Titik Kumpul) untuk acara cakupan Jabodetabek & Bandung.

### 3. Klarifikasi Teknis Tertulis: *Split Payment*, *Disbursement API*, & Dampak Sengketa
Mohon konfirmasi tertulis atas 3 pertanyaan teknis berikut:
1. **Kontrol Penahanan/Pelepasan *Split Payment*:** Apakah fitur *Split Payment* iPaymu mendukung penundaan pencairan (*hold*) dan pelepasan manual (*release*) atas instruksi API merchant, atau tetap otomatis cair mengikuti jadwal settlement standar tanpa kontrol *hold*?
2. **Ketersediaan API *Disbursement*:** Apakah akun **CV SURYA CIPTA MANDIRI** dapat mengaktifkan **API Disbursement / Payout** ke rekening penjual terverifikasi, beserta batas nominal dan biaya per transaksi?
3. **Dampak Sengketa (*Dispute*) terhadap Pencairan:** Apabila terjadi klaim tiket ditolak di gerbang venue atau acara dibatalkan promotor sebelum settlement selesai, bagaimana mekanisme pembekuan sementara (*hold*) atau penyesuaian saldo merchant di sisi iPaymu?

### 4. Pengesahan Alur Refund & Sengketa di Luar Jendela Escrow 10 Hari
Mengingat escrow bawaan iPaymu memiliki batas otomatis `7×24 jam` (maksimal `10×24 jam` bila diperpanjang pembeli) tanpa API untuk menunda *auto-release* dan tanpa API refund otomatis:
- Di sisi kode TIKUM (`IPaymuPaymentProvider.js`), mode `ipaymu_native_escrow` **diblokir keras (*fail-closed*)** untuk semua event dengan jadwal `> 7 hari` (`IPAYMU_ESCROW_WINDOW_EXCEEDED`), serta menolak `QRIS` dan `CREDIT_CARD` (`IPAYMU_ESCROW_CHANNEL_UNSUPPORTED`).
- Untuk tiket event di luar jendela 7–10 hari, kami **tidak melabelinya sebagai "Third-Party Escrow"**; transaksi hanya diproses pada mode *settlement standar* (apabila disetujui tertulis oleh Compliance iPaymu) dengan seluruh pengembalian dana (*refund*) dicatat sebagai `REFUND_PENDING_MANUAL_RECONCILIATION` yang dieksekusi melalui transfer bank manual teraudit Maker–Checker dari rekening **BNI Cabang Bandung a.n. CV SURYA CIPTA MANDIRI**.
- Mohon pengesahan tertulis bahwa alur *settlement standar + manual refund reconciliation* tersebut diizinkan oleh kebijakan Compliance iPaymu untuk kategori tiket acara.

---

Atas tanggapan tertulis dan kerja sama tim Compliance iPaymu, kami ucapkan terima kasih.

Hormat kami,

**Achmad Gunawan**\
Pimpinan / Direktur — **CV SURYA CIPTA MANDIRI**\
`https://tikum.app` | `admin@tikum.app`
