# SOP Operasional Lapangan: Redemption-Window Lock (PIC Loket Penukaran)

- **Entitas Operator:** CV Surya Cipta Mandiri (`TIKUM.app`)
- **Berlaku Untuk:** Mitra PIC Freelance & Tim Operasional Pusat (Cakupan: **Jabodetabek dan Bandung**)
- **Kelas Event:** **`YELLOW_REDEMPTION_PIC_REQUIRED` (Kuning-Loket)** — atau event **Hijau** yang secara eksplisit memilih layanan PIC Loket
- **Versi:** 3.0 (Desember 2026 — Audit Pencegahan Modus Loket Penukaran)

> **PRINSIP UTAMA (DEFENCE-IN-DEPTH):**
> Titik kunci pencegahan penipuan tiket konser **bukan hanya di gerbang masuk saat konser hampir mulai**, melainkan di **loket penukaran resmi promotor (H-2, H-1, atau pagi hari H)** saat e-voucher ditukar menjadi *wristband*/tiket fisik (*Redemption-Window Lock*).
> Keputusan resmi masuk venue tetap berada di tangan promotor/penyelenggara.

---

## Tahap 1 — Pra-Pertemuan (H-1 / Sebelum PIC Berangkat)

PIC **dilarang bergerak** ke lokasi apabila salah satu syarat berikut belum terpenuhi di dashboard admin:

1. **Verifikasi Status Dana (`PAYMENT_CONFIRMED` — 0% COD):**
   - Pastikan status order = **`PAYMENT_CONFIRMED`** dari sistem mitra pembayaran berizin BI.
   - **Dilarang keras** menjalankan skema bayar di tempat (COD), transfer langsung ke rekening penjual, atau "verifikasi pembayaran setelah serah terima".
2. **Validasi Kelas & Jadwal Loket Resmi:**
   - Pastikan kelas event tercatat sebagai **`YELLOW_REDEMPTION_PIC_REQUIRED`** (atau opsi PIC berbayar untuk event Hijau).
   - Catat alamat persis, jam buka, dan prosedur resmi loket penukaran dari kanal resmi promotor/ticketing primer.
3. **Konfirmasi Identitas & Kesepakatan Waktu:**
   - Cocokkan nama terdaftar penjual & pembeli dengan catatan order terenkripsi admin.
   - Kirim pengingat jadwal bertemu (disarankan minimal 60 menit sebelum loket ramai).
4. **Deklarasi Bebas Konflik Kepentingan:**
   - PIC memastikan tidak memiliki hubungan keluarga, pertemanan, bisnis, atau jaringan broker/jastip dengan penjual maupun pembeli. Jika ada benturan kepentingan, wajib mundur segera (*recusal*).

---

## Tahap 2 — Titik Pertemuan Resmi (Area Publik Terpantau)

1. Pertemuan **wajib** dilakukan di area publik loket penukaran resmi promotor atau **Titik Kumpul TIKUM** yang terang, ramai, dan sebisa mungkin terpantau kamera keamanan.
2. **Dilarang keras** bertemu di area parkir sepi, kamar hotel, kendaraan pribadi, atau lokasi privat mana pun.
3. Jika penjual atau pembeli memaksa pindah ke lokasi tidak resmi, hentikan proses dan hubungi Admin Pusat segera.

---

## Tahap 3 — Verifikasi Tiket Asli (*Zero Screenshot Policy*)

1. **Akses Langsung Aplikasi/Email Resmi:** Penjual wajib membuka akun aplikasi resmi atau email konfirmasi sumber primer (LOKET, tiket.com, TipTip, Megatix, dll.) **secara langsung di layar perangkatnya** di hadapan PIC.
2. **Pencocokan Rincian:** Cocokkan secara visual:
   - Nama acara, tanggal, dan kota.
   - Nomor pesanan / kode booking (cocokkan dengan prefix/hash catatan order admin).
   - Kategori/section/seat dan jumlah tiket.
3. **Larangan Keras Screenshot QR:** ***Screenshot* gambar QR, foto layar HP lain, atau file PDF yang diteruskan lewat WhatsApp tidak pernah diterima sebagai bukti valid.**

---

## Tahap 4 — Penukaran *Wristband* & Kepatuhan Mutlak UU PDP

1. **Penjual Menukar Langsung dengan KTP Asli:**
   - Penjual mendampingi/antre bersama PIC dan pembeli di loket resmi promotor, lalu **menunjukkan KTP asli miliknya langsung kepada petugas loket resmi promotor**.
2. **Aturan Keras UU PDP (Larangan Ekspos KTP Penjual):**
   - Pembeli dan PIC **dilarang meminta, memotret, menyimpan, menggandakan, atau meneruskan fotokopi/scan KTP penjual kepada pembeli**.
   - Jika promotor mewajibkan administrasi surat kuasa tambahan untuk kasus resmi tertentu, seluruh verifikasi fisik dilakukan langsung di hadapan petugas loket promotor — bukan dengan menyebarluaskan dokumen identitas ke chat pribadi.
3. **Penyerahan Langsung *Wristband* Fisik:**
   - Begitu petugas loket resmi menyerahkan *wristband*/tiket fisik, PIC memeriksa keutuhan segel, kategori, dan kecocokan jumlah.
   - *Wristband* **langsung diserahkan (dan bila memungkinkan langsung dipasang)** ke pergelangan tangan pembeli di hadapan PIC agar tidak bisa berpindah tangan atau ditukar ulang.

---

## Tahap 5 — Dokumentasi Audit & Maker-Checker Pencairan

1. **Perekaman Bukti Minim Data Pribadi:**
   - Dengan persetujuan di awal, PIC mengambil **1 foto atau video pendek (<= 15 detik)** berstempel waktu yang memperlihatkan momen serah terima *wristband* fisik di sekitar loket resmi.
   - **WAJIB MENUTUPI / TIDAK MENAMPAKKAN:** NIK, foto KTP, barcode/QR tiket, maupun informasi sensitif pada layar HP penjual.
2. **Unggah Privat & Penghapusan Instan di HP PIC:**
   - Unggah bukti langsung ke jalur penyimpanan privat terenkripsi milik sistem TIKUM.
   - **Segera hapus permanen** foto/video tersebut dari galeri, folder *Recently Deleted*, dan cache WhatsApp HP pribadi PIC pada hari yang sama.
3. **Pemisahan Wewenang Status (ARGUS Ledger Truth Invariant):**
   - PIC hanya berwenang menandai status operasional **`REDEMPTION_VERIFIED`**.
   - PIC **tidak pernah** mengklaim atau mengubah status menjadi `ENTRY_CONFIRMED` sebelum masuk venue terkonfirmasi, dan **tidak memiliki wewenang** melepaskan dana.
   - **Pelepasan dana adalah wewenang penuh Maker-Checker Admin Pusat** (SLA pencairan maksimal **3×24 jam kerja** setelah konfirmasi selesai dan tanpa sengketa aktif).

---

## Protokol Insiden Darurat di Loket

| Skenario Insiden | Tindakan Wajib PIC (Seketika) | Status Sistem & Perlindungan Dana |
| :--- | :--- | :--- |
| **A. E-voucher sudah ditukar pihak lain (*already redeemed*)** | Minta konfirmasi lisan/tertulis singkat dari petugas loket (tanpa memotret data pribadi petugas/pengunjung lain). Catat jam kejadian & susun Berita Acara Insiden. | Tandai **`DISPUTED`**. Dana pembeli otomatis dibekukan; **jangan** melepas dana ke penjual. Eskalasi ke Maker-Checker Pusat untuk refund resmi via mitra pembayaran berizin BI. |
| **B. Penjual *no-show* / tidak hadir > 30 menit** | Lakukan 2× upaya panggilan & 1× pesan teks resmi melalui kanal terpantau. Dokumentasikan bukti kehadiran PIC & pembeli di Titik Kumpul. | Tandai **`DISPUTED` (`SELLER_NO_SHOW`)**. Pembeli tidak boleh membayar pengganti langsung di luar sistem. |
| **C. Kategori *wristband* tidak sesuai listing** | Hentikan serah terima fisik. Jangan memasang *wristband* yang salah kategori di tangan pembeli kecuali kedua pihak sepakat tertulis via Admin Pusat. | Tandai **`DISPUTED` (`CATEGORY_MISMATCH`)**. Eskalasi seketika ke Admin Pusat untuk keputusan pembatalan/refund. |
| **D. Penjual/pembeli mencoba transaksi di luar sistem (*anti-tikung*)** | Tolak tegas dan ingatkan bahwa transaksi di luar TIKUM kehilangan seluruh perlindungan pembayaran & sengketa. Laporkan insiden ke Admin Pusat dalam 1 jam. | Catat pada log pelanggaran akun & pengawasan anti-disintermediation. |

---

## Ringkasan Larangan Mutlak PIC
1. **0% COD** / menerima atau memegang uang tunai pengguna.
2. **0% Screenshot QR** sebagai bukti keaslian.
3. **0% Foto/Salinan KTP Penjual** diteruskan ke pembeli atau disimpan di HP pribadi.
4. **0% Pelepasan Dana Sepihak** tanpa keputusan Maker-Checker Admin Pusat.
5. **0% Transaksi Pribadi / Konflik Kepentingan** dengan pengguna TIKUM.
