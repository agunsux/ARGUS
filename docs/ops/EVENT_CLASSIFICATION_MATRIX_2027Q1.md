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
