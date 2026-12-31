# KPI Founder (90 Hari) & Spesifikasi MVP Secure My Deal (Catalog-Locked)

- **Operator:** CV Surya Cipta Mandiri (`TIKUM.app`)
- **Horizon Evaluasi:** Q1 2027 (Hari 1–90 pasca-peluncuran pembayaran berizin BI)
- **Status Pembayaran Saat Ini:** `MARKETPLACE_MODE=PRELAUNCH_LISTING_ONLY`, `PAYMENT_GATEWAY_FROZEN=true`

---

## 1. Dashboard 4 KPI Utama Founder (Menggantikan GMV)

Pada tahap awal pasar tiket sekunder, **GMV mentah bersifat menyesatkan** karena satu kasus penipuan/refund besar mampu menghapus keuntungan puluhan transaksi. Oleh karena itu, manajemen harian wajib memantau 4 metrik berikut:

| # | KPI Utama | Formula | Sumber Tabel / Event ARGUS | Target Sehat | Ambang Bahaya (*Red Alert*) |
| ---: | :--- | :--- | :--- | :--- | :--- |
| **1** | **Fraud & Refund Loss Rate** | `(Total Nilai Refund akibat Fraud / Gagal Serah Terima) ÷ (Total Gross Nilai Transaksi Selesai)` | `disputes` (`resolution = 'BUYER_REFUND'`), `financial_orders`, `refund_records` | **`< 1,0%`** *(ideal `0%`)* | **`>= 1,5%`** atau **`>= 1` kasus kolusi PIC** → hentikan ekspansi event Kuning-Loket sementara |
| **2** | **Successful Redemption / Admission Rate** | `(Transaksi status REDEMPTION_VERIFIED / ENTRY_CONFIRMED tanpa dispute) ÷ (Total Transaksi PAYMENT_CONFIRMED)` | `order_status_history` (`PAYMENT_CONFIRMED` → `REDEMPTION_VERIFIED` ≠ `ENTRY_CONFIRMED`) | **`>= 98,0%`** | **`< 95,0%`** → audit segera SOP promotor & cakupan PIC |
| **3** | **Net Contribution Margin / Transaksi** | `Total Fee TIKUM (Platform + PIC) − MDR Payment Gateway Riil (~1% / Rp15rb) − Honor PIC − Alokasi Risk Reserve (0,5%)` | `financial_orders` (`buyer_fee`, `seller_fee`, `fee_policy_version='V3_HYBRID'`), `pic_assignments` | **`> Rp 0`** pada setiap transaksi; break-even PIC `<= 5` tiket/event | **Margin negatif** pada 2 event berturut-turut → tinjau ambang min. tiket PIC |
| **4** | **Checkout Drop-Off / Disintermediation Rate** | `(Sesi checkout yang berhenti di layar rincian biaya V3_HYBRID + laporan anti-tikung) ÷ (Total sesi quote dibuat)` | `transaction_quotes` (`status='EXPIRED'` tanpa order), log laporan PIC anti-tikung | **`< 35%`** drop-off di layar fee | **`>= 50%`** → evaluasi ulang elastisitas fee `V3_HYBRID` |

### Tabel Sensitivitas Dampak 1 Refund Penuh (*Unit Economics* `V3_HYBRID`)

Asumsi biaya payment gateway QRIS/VA riil ≈ **1,0%** (`~Rp 15.000–Rp 35.000`/transaksi) dan honor PIC lokal ≈ **Rp 100.000/tiket** (setara Rp 400.000–Rp 500.000 per event pada 4–5 tiket):

| Skenario Tiket | Fee Total `V3_HYBRID` | Biaya Langsung (PG + PIC) | Margin Kontribusi Bersih / Tiket | 1 Refund Penuh Menghapus Kontribusi Dari |
| :--- | ---: | ---: | ---: | ---: |
| **Rp 1.500.000 — Level 1 (Transfer Mandiri)** | Rp 105.000 (7,0%) | ~Rp 15.000 (PG) | **~Rp 90.000** | **~16,7 transaksi** |
| **Rp 1.500.000 — Level 2 (PIC Loket)** | Rp 190.000 (12,7%) | ~Rp 115.000 (PG + PIC) | **~Rp 75.000** | **~20,0 transaksi** |
| **Rp 3.500.000 — Level 1 (Transfer Mandiri)** | Rp 245.000 (7,0%) | ~Rp 35.000 (PG) | **~Rp 210.000** | **~16,7 transaksi** |
| **Rp 3.500.000 — Level 2 (PIC Loket)** | Rp 310.000 (8,9%) | ~Rp 135.000 (PG + PIC) | **~Rp 175.000** | **~20,0 transaksi** |

> **Catatan Kritis ARGUS Ledger Truth:** Jangan pernah menggabungkan `REDEMPTION_VERIFIED` dengan `ENTRY_CONFIRMED`, dan jangan pernah menganggap status ledger internal sebagai bukti penyelesaian dana provider tanpa webhook/rekonsiliasi resmi mitra pembayaran berizin BI.

---

## 2. Spesifikasi MVP *Secure My Deal* (Catalog-Locked — Target Hari 61–90)

> **Catatan Status:** Dokumen ini adalah **spesifikasi arsitektur saja**. Dilarang mengaktifkan endpoint pembayaran publik sebelum `PAYMENT_GATEWAY_FROZEN=false` dan persetujuan tertulis mitra pembayaran berizin BI diterima.

### Masalah & Tujuan
Banyak transaksi tiket sekunder sudah menemukan kecocokan antara penjual dan pembeli di **X (Twitter), Telegram, atau komunitas penggemar**, namun gagal terlindungi karena rawan penipuan transfer langsung. *Secure My Deal* memungkinkan penjual membuat **tautan transaksi aman TIKUM** langsung untuk calon pembeli yang sudah ditemukannya.

### Batasan Kepatuhan Mutlak (Anti-Rekber Umum / Anti-*Cash-Out*)
Untuk menjaga kepatuhan terhadap kebijakan risiko mitra PJP berizin BI (DOKU) yang melarang skema *rekber* umum bebas barang/jasa atau *cash-out*, *Secure My Deal* **wajib dikunci keras pada katalog event (`Catalog-Locked`)**:

1. **Whitelist Event Katalog Saja:**
   - `eventId` **wajib** ada di tabel `canonical_events` dengan status `UPCOMING`, terverifikasi sumber primer, dan berada di kelas **`GREEN_OFFICIAL_TRANSFER`** atau **`YELLOW_REDEMPTION_PIC_REQUIRED`**.
   - Event **Merah** (`NON_TRANSFERABLE_ID_LOCK`), event **`UNKNOWN_REVIEW_HOLD`**, input event bebas (teks bebas), atau produk non-tiket **wajib ditolak HTTP 422**.
2. **Validasi Harga & Anti-Money Laundering Ringan:**
   - Harga per tiket wajib mematuhi batas `BELOW_FACE_VALUE_ONLY` (bila berlaku) dan batas markup maksimum `+30%` dari *face value* resmi.
   - Kuantitas dibatasi `1–4` tiket per tautan.
   - `booking_code_hash_sha256` dicek unik per event untuk mencegah satu tiket dikirim ke dua tautan sekaligus.
3. **Alur Transaksi Terkunci (`Deal Link Contract`):**
   - `POST /api/deals/catalog-locked` *(spesifikasi target Hari 61–90)* → menerima `{ eventId, seatInfo, faceValue, price, quantity, fulfillmentType, bookingCodeHash }`.
   - Server memanggil `validateListingFulfillmentForEvent(event, fulfillmentType)` dan menghitung fee memakai **`calculateHybridFeeV3`**.
   - Output mengembalikan `deal_url` bertanda tangan kriptografis + kedaluwarsa 24 jam + status awal `AWAITING_BUYER_PAYMENT`.
   - Saat pembeli membayar via mitra pembayaran berizin BI → status bergerak ke `PAYMENT_CONFIRMED` → mengikuti SOP *Redemption-Window Lock* (untuk Kuning-Loket) atau *Transfer Mandiri* (untuk Hijau) → pelepasan dana tetap melalui Maker-Checker Admin Pusat.

---

## 3. Brief 3 Pertanyaan Opini Hukum (Siap Kirim ke Konsultan Hukum Indonesia)

Kepada Yth. Konsultan Hukum / Advokat Komersial & Fintech,

Kami (**CV Surya Cipta Mandiri**, operator platform marketplace tiket sekunder **TIKUM.app**) memohon opini hukum tertulis atas 3 pertanyaan kunci sebelum mengaktifkan pembayaran publik:

1. **Model Penahanan Dana (*Hold & Release*) via Mitra PJP Berizin BI vs Larangan Menampung Dana Pengguna:**
   - Dalam skema transaksi tiket sekunder, dana pembeli dibayarkan langsung ke kanal **DOKU (PJP berizin Bank Indonesia)** dengan fitur *Hold & Release* / *Settlement Delay* dan **tidak** ditampung di rekening operasional pribadi CV Surya Cipta Mandiri sebelum pelepasan dana.
   - *Pertanyaan:* Apakah alur ini sepenuhnya memenuhi batas kepatuhan PBI Penyelenggara Jasa Pembayaran (tidak dianggap menyelenggarakan *escrow*/PJP tanpa izin)? Klausul kontrak apa saja yang wajib ada pada Perjanjian Kerja Sama (PKS) dengan DOKU serta Syarat & Ketentuan pengguna?

2. **Kewajiban Perizinan Berusaha / NIB Penjual (Permendag 19/2026) vs Penjual Perorangan Insidental:**
   - Mayoritas penjual di TIKUM.app adalah penonton perorangan yang batal hadir (*accidental seller*) dan hanya menjual 1–4 tiket secara insidental, bukan pedagang/pengecer komersial rutin.
   - *Pertanyaan:* Bagaimana batasan hukum pembeda antara penjual perorangan insidental yang dikecualikan dari kewajiban NIB/izin usaha PMSE dengan pelaku usaha komersial rutin? Parameter kuantitatif apa yang perlu kami terapkan di sistem (mis. batas maksimal listing/transaksi per tahun per NIK) agar TIKUM tetap patuh?

3. **Kepatuhan UU No. 27 Tahun 2022 (UU PDP) atas Bukti Pembelian & Penghapusan Eksposur KTP:**
   - Untuk mencegah penipuan e-voucher ganda, TIKUM menyimpan bukti pembelian tiket terenkripsi secara privat (hanya diakses admin/Maker-Checker dengan masa retensi terbatas), sementara pada serah terima di loket penukaran, **KTP penjual tidak pernah difoto atau dikirimkan kepada pembeli**.
   - *Pertanyaan:* Apakah dasar pemrosesan data (*lawful basis*), jangka waktu retensi & penghapusan otomatis bukti transaksi, serta pernyataan persetujuan (*consent*) pada `/deal/create`, `/surat-kuasa`, dan `/privacy` telah memadai secara hukum menurut UU PDP?
