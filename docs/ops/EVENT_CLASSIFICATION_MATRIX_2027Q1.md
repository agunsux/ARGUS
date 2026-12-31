# Matriks Klasifikasi Event Aktif — TIKUM.app (Q1 2027)

- **Operator:** CV Surya Cipta Mandiri (`TIKUM.app`)
- **Tanggal Snapshot Read-Only:** 31 Desember 2026, 22:26 WIB (`GET https://tikum.app/api/events`)
- **Mode Runtime Live:** `PRELAUNCH_LISTING_ONLY` (`PAYMENT_GATEWAY_FROZEN=true`)
- **Single Source of Truth Kebijakan:** `src/discovery/EventTransferTierPolicy.js`
- **Cakupan Reguler PIC:** Jabodetabek dan Bandung

## 1. Ringkasan Komposisi Katalog Aktif (19 Event)

| Kelas TIKUM | Jumlah Event | Persentase | Perlakuan Transaksi |
| :--- | ---: | ---: | :--- |
| **Hijau (`GREEN_OFFICIAL_TRANSFER`)** | **2** | 10,5% | Listing penuh. Transfer Mandiri default (PIC opsional di Jabodetabek & Bandung). |
| **Kuning-Loket (`YELLOW_REDEMPTION_PIC_REQUIRED`)** | **2** | 10,5% | Wajib Pendampingan PIC di Loket Penukaran (*Redemption-Window Lock*) di Jabodetabek & Bandung. |
| **Merah (`RED_NON_TRANSFERABLE_BLOCKED`)** | **2** | 10,5% | Blokir total listing & transaksi (HTTP 422 `EVENT_NON_TRANSFERABLE_BLOCKED`). Tampil informatif saja. |
| **Dalam Tinjauan (`UNKNOWN_REVIEW_HOLD`)** | **13** | 68,4% | *Fail-closed* — listing ditahan (HTTP 422 `EVENT_TRANSFER_POLICY_UNKNOWN`) sampai `transfer_policy` diverifikasi dari sumber primer. |
| **Total Katalog Live** | **19** | **100,0%** | — |

> **Peringatan Komposisi Jabodetabek & Bandung (`2` < `5` Event):**
> Saat ini hanya terdapat **2 event** berkelas Hijau atau Kuning-Loket yang siap transaksi di wilayah Jabodetabek & Bandung (`SOHYANG JAKARTA CONCERT` dan `TOTO 50th Anniversary Tour`).
> **Rekomendasi Tindakan Segera (Q1 2027):**
> 1. Verifikasi segera S&K pemindahtanganan dari sumber primer untuk **9 event Jabodetabek** yang masih berstatus `UNKNOWN_REVIEW_HOLD` (`N.Flying`, `Jimmy Carr Jakarta`, `BIGBANG`, `LaLaLa Festival`, `ENHYPEN`, `AKMU`, `Maroon 5`, `TXT`, dan `M2M`) — terutama event LOKET/Megatix/tiket.com agar dapat segera diklasifikasikan ke **Hijau** atau **Kuning-Loket**.
> 2. Tambah pasokan terkurasi pada segmen *stand-up comedy*, olahraga lokal, dan konser skala menengah *below-market* yang tidak menerapkan kunci KTP/biometrik ketat.
> 3. Perbarui snapshot `TIKUM_BI_FX_JSON` (lihat laporan Track 4) agar event SEA berharga valas murni tanpa `min_face_value_idr` tidak tersaring oleh `BI_FX_REQUIRED`.

## 2. Tabel Lengkap 19 Event Aktif (Status Sistem per 31 Des 2026 WIB)

| # | Event | Tanggal | Kota | Primary Ticketing | `transfer_policy` DB | Kelas TIKUM | Mode Layanan | Ambang Min. Order PIC | Catatan Risiko & Tindak Lanjut |
| ---: | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| 1 | JIMMY CARR - Laughs Funny BALI (January 10th) | 2027-01-10 | Bali | `MEGATIX_ID` | `null` | **Dalam Tinjauan** | Ditahan (`BLOCKED`) | N/A (di luar PIC) | Cek S&K Megatix; komedi umumnya dapat dipromosikan ke **Hijau** (*Transfer Mandiri*). |
| 2 | 2027 N.Flying LIVE '&CON5 : into REM' in Jakarta | 2027-01-10 | Jakarta | `LOKET` | `null` | **Dalam Tinjauan** | Ditahan (`BLOCKED`) | 4–5 tiket/event | Prioritas audit H-10! Cek fitur transfer/loket penukaran LOKET. |
| 3 | JIMMY CARR - Laughs Funny JAKARTA (January 12th) | 2027-01-12 | Jakarta | `MEGATIX_ID` | `null` | **Dalam Tinjauan** | Ditahan (`BLOCKED`) | 4–5 tiket/event | Prioritas audit! Event komedi di Jakarta — kandidat kuat **Hijau** / *below-market*. |
| 4 | SOHYANG JAKARTA CONCERT | 2027-01-16 | Jakarta | `TBA` | `ALLOWED_WITH_POA` | **Kuning-Loket** | `REDEMPTION_PIC_ASSIST` | 4–5 tiket/event | Wajib *Redemption-Window Lock* di loket resmi; catat primary provider. |
| 5 | BIGBANG 2026–2027 WORLD TOUR `< XX : COSMOS >` IN JAKARTA | 2027-01-16 | Jakarta | `PK_ENTERTAINMENT_LOKET` | `null` | **Dalam Tinjauan** | Ditahan (`BLOCKED`) | 4–5 tiket/event | Risiko tinggi calo & kloning e-voucher; verifikasi PK Entertainment apakah **Kuning-Loket** atau **Merah**. |
| 6 | GUF Live in Bali 2027 | 2027-01-16 | Bali | `MEGATIX_ID` | `null` | **Dalam Tinjauan** | Ditahan (`BLOCKED`) | N/A (di luar PIC) | Di luar cakupan reguler PIC; hanya bisa dibuka jika berkelas **Hijau** (*Transfer Mandiri*). |
| 7 | LaLaLa Festival 2027 | 2027-01-17 | Tangerang | `LALALA_OFFICIAL` | `null` | **Dalam Tinjauan** | Ditahan (`BLOCKED`) | 4–5 tiket/event | Festival wristband massal — kandidat kuat **Kuning-Loket** setelah S&K terverifikasi. |
| 8 | ENHYPEN WORLD TOUR 'BLOOD SAGA' IN JAKARTA | 2027-01-23 | Jakarta | `PK_ENTERTAINMENT_LOKET` | `null` | **Dalam Tinjauan** | Ditahan (`BLOCKED`) | 4–5 tiket/event | Konser K-Pop permintaan tinggi; wajib konfirmasi aturan KTP promotor (rawan **Kuning-Loket** / **Merah**). |
| 9 | AKMU ASIA TOUR 2027 [AKDONGDEUL] IN JAKARTA | 2027-01-23 | Jakarta | `LOKET` | `null` | **Dalam Tinjauan** | Ditahan (`BLOCKED`) | 4–5 tiket/event | Verifikasi jadwal penukaran wristband & fitur transfer LOKET. |
| 10 | HSBC SVNS Singapore 2027 | 2027-01-30 | Singapore | `TBA` | `OFFICIAL_APP_TRANSFER` | **Hijau** | `SELF_TRANSFER` | N/A (luar negeri) | Olahraga resmi lintas negara; transaksi mandiri setelah FX & rail pembayaran aktif. |
| 11 | Maroon 5 Asia 2027 in Jakarta | 2027-02-05 | Jakarta | `LIVE_NATION_ASIA` | `null` | **Dalam Tinjauan** | Ditahan (`BLOCKED`) | 4–5 tiket/event | Konser stadion besar; cek ketentuan ID matching & jadwal penukaran wristband Live Nation. |
| 12 | THE KEHLANI WORLD TOUR: Manila | 2027-02-15 | Pasay | `TBA` | `OFFICIAL_APP_TRANSFER` | **Hijau** | `SELF_TRANSFER` | N/A (luar negeri) | Transfer aplikasi resmi; di luar cakupan PIC domestik. |
| 13 | PT Grand Prix of Thailand 2027 (MotoGP Buriram) | 2027-03-05 | Buriram, Thailand | `MOTOGP_PREMIER` | `null` | **Dalam Tinjauan** | Ditahan (`BLOCKED`) | N/A (luar negeri) | Verifikasi kebijakan transfer MotoGP Premier sebelum membuka *Transfer Mandiri*. |
| 14 | TOMORROW X TOGETHER WORLD TOUR 'STEAL THE WIND' IN JAKARTA | 2027-03-20 | Jakarta | `TIKET_COM` | `null` | **Dalam Tinjauan** | Ditahan (`BLOCKED`) | 4–5 tiket/event | Audit S&K tiket.com & promotor K-Pop (risiko pembobolan loket H-1 bila tidak memakai PIC). |
| 15 | L'Arc-en-Ciel 35th L'Anniversary TOUR -BEYOND- in JAKARTA | 2027-03-27 | Jakarta | `TIKET_COM` | `NON_TRANSFERABLE_ID_LOCK` | **Merah** | Diblokir total | Diblokir | Terikat KTP ketat; hanya tampil informatif/SEO tanpa tombol jual/beli. |
| 16 | TOTO 50th Anniversary Tour | 2027-04-02 | Jakarta | `TBA` | `ALLOWED_WITH_POA` | **Kuning-Loket** | `REDEMPTION_PIC_ASSIST` | 4–5 tiket/event | Wajib *Redemption-Window Lock*; pastikan penjual membawa KTP asli ke petugas loket. |
| 17 | The Script — Man in the Arena Tour 2027 in Jakarta | 2027-04-03 | Jakarta | `TIPTIP` | `NON_TRANSFERABLE_ID_LOCK` | **Merah** | Diblokir total | Diblokir | Terikat KTP ketat di TipTip; diblokir penuh demi perlindungan pembeli. |
| 18 | M2M: TWO. Tour 2027 — Jakarta | 2027-04-10 | Jakarta | `LOKET` | `null` | **Dalam Tinjauan** | Ditahan (`BLOCKED`) | 4–5 tiket/event | Kandidat kuat **Hijau** atau **Kuning-Loket** setelah S&K LOKET diverifikasi. |
| 19 | DAY ZERO BALI 2027 | 2027-04-16 | Bali | `MEGATIX_ID` | `null` | **Dalam Tinjauan** | Ditahan (`BLOCKED`) | N/A (di luar PIC) | Festival Bali di luar area reguler PIC; hanya bisa dibuka jika mendukung *Transfer Mandiri*. |

## 3. Prinsip Keamanan & Kepatuhan

1. **Tidak ada kompromi pada `UNKNOWN_REVIEW_HOLD`:** Event tanpa `transfer_policy` terverifikasi otomatis tertahan (*fail-closed*).
2. **Ambang Break-Even PIC:** Berdasarkan struktur biaya `V3_HYBRID` (biaya PIC tetap Rp 100.000/tiket), biaya penugasan PIC lokal Rp 400.000–Rp 500.000/event tercapai pada **4–5 tiket per event** di wilayah Jabodetabek dan Bandung.
3. **Kepatuhan UU PDP:** Pada seluruh event **Kuning-Loket**, penjual wajib hadir menunjukkan KTP asli langsung ke petugas loket resmi promotor — scan/fotokopi KTP penjual **dilarang** dikirim ke pembeli.

## 4. Audit Sumber Primer — 9 Event Jabodetabek (Read-Only Dry-Run 1 Jan 2027 WIB)

Audit dilakukan 100% *read-only* (`PGOPTIONS='-c default_transaction_read_only=on'`, `BEGIN READ ONLY`, `writes_executed: 0`) menggunakan URL aktual dari database produksi (`canonical_events` / `https://tikum.app/api/events`), bukan URL tebakan. Sumber primer diperiksa melalui HTTP langsung, ekstraksi JSON/HTML halaman resmi, pembacaan gambar carousel T&C resmi (`N.Flying`), dan *headless Chromium* untuk halaman berbasis JS (`TXT`, `AKMU`).

> **Catatan Snapshot DB Aktual (1 Jan 2027 WIB):** Database produksi mencatat **39 event** `ACTIVE`/`UPCOMING` (**13 event** di Jabodetabek: 2 `ALLOWED_WITH_POA`, 2 `NON_TRANSFERABLE_ID_LOCK`, dan 9 `null` yang diaudit di bawah ini). Baseline Hijau + Kuning-Loket Jabodetabek saat ini = **2 event** (`SOHYANG JAKARTA CONCERT` dan `TOTO 50th Anniversary Tour`).

| # | Slug | Tanggal | Status Jendela (per 1 Jan 2027) | URL Aktual DB / Primer | Kutipan / Ringkasan S&K | Kelas Usulan (`transfer_policy`) | Exact DB Diff (Before → After, Read-Only) |
|---:|:---|:---|:---|:---|:---|:---|:---|
| 1 | `n-flying-con5-into-rem-jakarta-2027` | 2027-01-10 | **H-9 (Darurat <14 hari)** | https://nflyingjakarta2027.com/ \| https://orion.loket.com/order/yvffgjmi11wwmwdib | 4 slide gambar T&C resmi terbaca: *"Reselling above the official price is prohibited. ... Bring your e-voucher and original ID (ID card/passport) for ticket redemption."* Wajib `<= face value`; penukaran e-voucher + ID asli di loket bersama PIC. | `YELLOW_REDEMPTION_PIC_REQUIRED` (`REDEMPTION_PIC_REQUIRED`) | `transfer_policy: null → "REDEMPTION_PIC_REQUIRED"`; `pic_coverage_status: "ACTIVE_JAKARTA"` (tetap); `verification_notes: null → set` |
| 2 | `ev-can-jimmy-carr-jakarta-2027` | 2027-01-12 | **H-11 (Darurat <14 hari)** | https://megatix.co.id/events/jimmy-carr-jakarta-jan12 \| https://megatix.co.id/faq \| https://megatix.co.id/terms-conditions | Halaman event hanya 18+ (tanpa ID-lock). FAQ Megatix: *"The names on tickets only represent the account from which the ticket was purchased."* Batas harga ketat di bawah nominal resmi; boilerplate T&C Megatix (*without prior written consent*) masuk daftar tinjauan konsultan hukum sebelum pembayaran live. | `GREEN_OFFICIAL_TRANSFER` (`BELOW_FACE_VALUE_ONLY`) | `transfer_policy: null → "BELOW_FACE_VALUE_ONLY"`; `pic_coverage_status: null → "ACTIVE_JAKARTA"`; `verification_notes: null → set` |
| 3 | `bigbang-cosmos-tour-jakarta-2027` | 2027-01-16 s/d 2027-01-17 | **H-15 (Q1)** | https://bigbanginjakarta.com/ \| https://www.pk-ent.com/ | T&C resmi: *"Your Ticket/s will IMMEDIATELY BECOME INVALID if resold OR OFFERED FOR SALE."* + wajib Photo ID bersama gelang saat *show day* & data tidak dapat diubah. *(Nuansa: ada klausul Surat Kuasa bermaterai Rp10.000 khusus penukaran gelang yang diwakili).* Fail-closed → **Merah**. | `RED_NON_TRANSFERABLE_BLOCKED` (`NON_TRANSFERABLE_ID_LOCK`) | `transfer_policy: null → "NON_TRANSFERABLE_ID_LOCK"`; `pic_coverage_status: null` (tetap); `verification_notes: null → set` |
| 4 | `lalala-festival-2027` | 2027-01-17 | **H-16 (Q1)** | https://lalalafest.com/jakarta (dari https://lalalafest.com/) | T&C resmi: *"For transferable tickets, visitors must bring: a printed ticket e-voucher; a printed Letter of Attorney (available on lalalafest.com) signed by the original ticket holder; and a photocopy of the original ticket holder's ID."* Tanpa klausul pembatalan otomatis karena resale. *(Demi UU PDP, salinan fisik KTP dibawa penjual langsung ke petugas loket resmi; jangan dikirim via chat/server TIKUM).* | `YELLOW_REDEMPTION_PIC_REQUIRED` (`ALLOWED_WITH_POA`) | `transfer_policy: null → "ALLOWED_WITH_POA"`; `pic_coverage_status: null → "ACTIVE_JAKARTA"`; `verification_notes: null → set` |
| 5 | `enhypen-blood-saga-jakarta-2027` | 2027-01-23 | **H-22 (Q1)** | https://enhypeninjakarta.com/ | T&C resmi (template PK Entertainment serupa BIGBANG): *"Your Ticket/s will IMMEDIATELY BECOME INVALID if resold OR OFFERED FOR SALE."* + Reserve & Hold *non-transferable* + wajib Photo ID saat *show day*. *(Nuansa: ada klausul POA Rp10.000 untuk penukaran gelang).* Fail-closed → **Merah**. | `RED_NON_TRANSFERABLE_BLOCKED` (`NON_TRANSFERABLE_ID_LOCK`) | `transfer_policy: null → "NON_TRANSFERABLE_ID_LOCK"`; `pic_coverage_status: null` (tetap); `verification_notes: null → set` |
| 6 | `akmu-akdongdeul-jakarta-2027` | 2027-01-23 | **H-22 (Q1)** | https://orion.loket.com/order/ywwre2qomushc5hyl | **`MANUAL_CHECK_REQUIRED`** — Halaman terbuka HTTP 200 di Chromium, tetapi terkunci antrean kode membership Weverse (*"Please enter your Weverse Membership Code to continue."*). Tidak ditemukan URL publik General Sale yang memuat S&K penuh. | `UNKNOWN_REVIEW_HOLD` (`null`) | `transfer_policy: null → null`; `pic_coverage_status: "ACTIVE_JAKARTA"` (tetap); `verification_notes: null` (tetap) |
| 7 | `maroon-5-asia-2027-in-jakarta` | 2027-02-05 | **H-35 (Q1)** | https://maroon5jakarta2027.com/ \| https://www.livenation.asia/event/maroon-5-asia-2027-in-jakarta-jakarta-ticket-edp1690841 | T&C resmi: *"Your Ticket/s will IMMEDIATELY BECOME INVALID if resold OR OFFERED FOR SALE."* + *"Your ticket(s) cannot be changed and/or modified once the purchase has been made."* + wajib Photo ID saat *show day*. *(Nuansa: ada klausul POA Rp10.000 untuk penukaran gelang).* Fail-closed → **Merah**. | `RED_NON_TRANSFERABLE_BLOCKED` (`NON_TRANSFERABLE_ID_LOCK`) | `transfer_policy: null → "NON_TRANSFERABLE_ID_LOCK"`; `pic_coverage_status: null` (tetap); `verification_notes: null → set` |
| 8 | `txt-steal-the-wind-jakarta-2027` | 2027-03-20 | **H-78 (Q1)** | https://www.tiket.com/en-id/to-do/txt-jakarta \| https://ime.co/blog/tour/tomorrow-x-together-world-tour-in-jakarta-2/ | Terbaca penuh via Chromium HTTP 200 *(curl HEAD mengembalikan 403)*. FAQ #7: *"You must bring your registration ID card and e-voucher for ticket redemption."* Tanpa klausul *offer-for-sale void* dan tanpa POA tertulis. **Wajib re-check T&C & jadwal penukaran wristband pada H-7.** | `YELLOW_REDEMPTION_PIC_REQUIRED` (`REDEMPTION_PIC_REQUIRED`) | `transfer_policy: null → "REDEMPTION_PIC_REQUIRED"`; `pic_coverage_status: "ACTIVE_JAKARTA"` (tetap); `verification_notes: null → set` |
| 9 | `m2m-two-tour-jakarta-2027` | 2027-04-10 | **H-99 (Q2 / Apr)** | https://m2minjakarta.com/ \| https://here.loket.com/m2mjkt2027loklinktree | T&C resmi: *"To enter the concert area, each attendee must present an e-ticket through the LOKET app ... along with valid identification matching the name on the ticket."* + larangan berbagi e-tiket ber-barcode + tanpa klausul POA. | `RED_NON_TRANSFERABLE_BLOCKED` (`NON_TRANSFERABLE_ID_LOCK`) | `transfer_policy: null → "NON_TRANSFERABLE_ID_LOCK"`; `pic_coverage_status: "ACTIVE_JAKARTA"` (tetap); `verification_notes: null → set` |

**Hasil gate & proyeksi (Read-Only):**
- **8/9** event memiliki bukti S&K primer yang terbaca; **1/9** (`akmu-akdongdeul-jakarta-2027`) tetap `UNKNOWN_REVIEW_HOLD` (`MANUAL_CHECK_REQUIRED` — perlu kode Weverse / URL General Sale).
- Klasifikasi usulan dari batch 9 event: **1 Hijau** (`Jimmy Carr Jakarta`), **3 Kuning-Loket** (`N.Flying`, `LaLaLa Festival`, `TXT`), **4 Merah** (`BIGBANG`, `ENHYPEN`, `Maroon 5`, `M2M`), **1 Dalam Tinjauan** (`AKMU`).
- **Total proyeksi event Jabodetabek Hijau + Kuning-Loket:** `2` (eksisting: `SOHYANG`, `TOTO`) + `4` (`1` Hijau + `3` Kuning-Loket) = **`6` event** (melampaui ambang `>= 5`).
- **Temuan Kepatuhan Tambahan (di luar cakupan tulis):** Halaman Loket aktual `SOHYANG` dan `TOTO` juga memuat klausul larangan resale / *non-transferable* dan kecocokan KTP. Disarankan peninjauan ulang oleh *founder* apakah klausul POA/anti-resale untuk `SOHYANG`, `TOTO`, `BIGBANG`, `ENHYPEN`, dan `Maroon 5` diperlakukan seragam (**Merah** fail-closed vs **Kuning-Loket**).
- `--apply` **tidak dijalankan** (`writes_executed: 0`).

## 5. Konsistensi Kebijakan & Penguncian Markup Nol (1 Jan 2027 WIB)

Sebagai tindak lanjut audit konsistensi S&K Loket terhadap standar `BIGBANG`/`ENHYPEN`/`Maroon 5` dan perbaikan bug `max_markup_pct: 0` di `src/config/pricingConfig.js`:

| Slug | Perubahan `transfer_policy` | Perubahan Tambahan | Alasan & Bukti Primer |
| :--- | :--- | :--- | :--- |
| `sohyang-jakarta-concert-2027-01-16` | `ALLOWED_WITH_POA` → **`NON_TRANSFERABLE_ID_LOCK`** (Merah) | `verification_notes` diperbarui | T&C resmi Loket: *"Your Ticket/s will IMMEDIATELY BECOME INVALID if resold OR OFFERED FOR SALE"*, *"Tickets are non-transferable to other persons"*, KTP/Paspor wajib cocok e-tiket di gerbang, nol klausul POA. |
| `toto-50th-anniversary-jakarta-2027-04-02` | `ALLOWED_WITH_POA` → **`NON_TRANSFERABLE_ID_LOCK`** (Merah) | `verification_notes` diperbarui | T&C resmi Loket: *"5. Purchased tickets cannot be canceled and/or transferred to another party for any reason."*, *"8. We will conduct an identity check prior to entering the venue."*, nol klausul POA. |
| `n-flying-con5-into-rem-jakarta-2027` | Tetap `REDEMPTION_PIC_REQUIRED` (Kuning-Loket) | `metadata.max_markup_pct: 0` (`<= face_value`) | T&C resmi melarang resale di atas harga resmi; perbaikan `pricingConfig.js` & `public/create.html` kini mengenali `0` sebagai batas sah. |

**Proyeksi katalog live setelah cleanup (30 event publik / 13 Jabodetabek):**
- **Merah (`RED_NON_TRANSFERABLE_BLOCKED`):** `6` → **`8`** (`bigbang`, `enhypen`, `maroon-5`, `m2m`, `larc-en-ciel`, `the-script`, `sohyang`, `toto`).
- **Kuning-Loket (`YELLOW_REDEMPTION_PIC_REQUIRED`):** `5` → **`3`** (`n-flying`, `lalala`, `txt`).
- **Hijau (`GREEN_OFFICIAL_TRANSFER`):** tetap **`3`** (`jimmy-carr` + 2 SEA).
- **Total Jabodetabek Hijau + Kuning-Loket:** `6` → **`4` event** (`jimmy-carr`, `n-flying`, `lalala`, `txt`).
