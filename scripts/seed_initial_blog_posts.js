'use strict';
const { readFile } = require('node:fs/promises');
const path = require('node:path');
const { createStore, validate } = require('../src/blog/store');
const { words } = require('../src/blog/GeoSeoScorer');
const { getSharedPool, closeAllSharedPools } = require('../src/storage/connectionPool');

const article = (slug, title, category, tldr, facts, faq) => ({ slug, title, category, tldr, lang: 'id', author_name: 'Redaksi TIKUM',
  key_facts_json: facts.map(([label, value]) => ({ label, value })), faq_json: faq.map(([question, answer]) => ({ question, answer })) });
const metadata = [
  article('harga-wajar-tiket-konser-2026-2027', 'Panduan Harga Wajar Tiket Konser 2026–2027: Batas Anti-Calo (+30%) & Biaya Layanan Transparan', 'PRICE_GUIDE',
    'Bandingkan tiket dengan harga dasar resmi untuk kategori yang sama. Batas markup TIKUM adalah +30%; biaya pembeli dan penjual dihitung terpisah. Periksa total sebelum menyetujui pesanan.',
    [['Batas markup', '+30% dari harga dasar resmi'], ['Harga listing minimum', 'Rp500.000 per tiket'], ['Transfer Mandiri', '6% per pihak; minimum Rp35.000, maksimum Rp300.000 per tiket'], ['PIC Venue', '9% per pihak; minimum Rp35.000, maksimum Rp450.000 per tiket']],
    [['Harga mana yang jadi patokan?', 'Harga dasar resmi promotor untuk kategori dan sesi yang sama.'], ['Apakah biaya layanan termasuk batas markup?', 'Tidak. Batas membatasi harga listing; biaya layanan diperiksa terpisah.'], ['Jika harga dasar belum jelas?', 'Cari sumber resmi dan tunda keputusan sampai pembandingnya jelas.'], ['Apakah harga lebih murah memastikan tiket bisa dipakai?', 'Tidak. Periksa provenance, aturan transfer, dan mekanisme serah terima.']]),
  article('beli-tiket-konser-sold-out-aman', 'Cara Aman Beli Tiket Konser Sold Out di Indonesia: Kenali Modus Calo & Proteksi PIC Venue Jabodetabek-Bandung', 'ANTI_SCAM_SAFETY',
    'Jangan transfer karena dikejar waktu atau diyakinkan oleh screenshot. Cocokkan kanal promotor, aturan transfer, dan identitas pesanan. Konfirmasi bantuan PIC untuk event yang dimaksud sebelum memilihnya.',
    [['Lokasi PIC', 'Jabodetabek dan Bandung; konfirmasi event dan titik temu'], ['Batas harga listing', '+30% dari harga dasar resmi'], ['Transfer Mandiri', 'Biaya 6% per pihak, minimal Rp35.000 per tiket']],
    [['Apakah screenshot email cukup?', 'Tidak. Screenshot bisa disalin atau diubah dan tidak membuktikan tiket masih aktif.'], ['Bolehkah bayar deposit ke rekening penjual?', 'Jangan keluar dari alur pembayaran yang tercatat di platform.'], ['PIC selalu tersedia?', 'Tidak. Konfirmasi cakupan dan penugasan event terlebih dahulu.'], ['Jika tiket ditolak?', 'Catat alasan petugas tanpa menyebarkan QR, simpan bukti, dan hubungi dukungan resmi.']]),
  article('biaya-dan-pembayaran-konser-asean', 'Panduan Biaya Layanan & Pembayaran Lintas Negara untuk Konser ASEAN', 'ASEAN_GUIDE',
    'Pisahkan harga tiket, biaya layanan, dan biaya konversi bank. Verifikasi metode pembayaran yang benar-benar tersedia serta aturan alih tiket negara tujuan sebelum membayar atau memesan perjalanan.',
    [['Transfer Mandiri', '6% per pihak, minimum Rp35.000 dan maksimum Rp300.000 per tiket'], ['PIC Venue', '9% per pihak, minimum Rp35.000 dan maksimum Rp450.000 per tiket; konfirmasi lokasi'], ['Pembayaran lintas negara', 'Periksa mata uang tagihan, kanal yang aktif, dan biaya penerbit kartu']],
    [['Apakah semua metode pembayaran tersedia?', 'Tidak diasumsikan. Gunakan metode yang ditampilkan untuk pesanan dan wilayah Anda.'], ['Apakah kurs bank masuk biaya TIKUM?', 'Tidak. Konversi dan biaya penerbit kartu merupakan komponen terpisah.'], ['Apakah konser di luar negeri otomatis mendapat PIC?', 'Tidak. Konfirmasi ketersediaan ke dukungan resmi.'], ['Kapan sebaiknya memesan perjalanan?', 'Pisahkan konfirmasi akses acara dari pemesanan perjalanan; cek aturan pembatalan masing-masing.']]),
  article('checklist-beli-tiket-sekunder', 'Checklist Wajib Sebelum Beli Tiket Sekunder: Bukti Pembelian, Wristband, hingga Masuk Venue', 'TIPS_TICKETING',
    'Mulai dari aturan nama dan transfer, lalu cek bukti pembelian yang sudah disamarkan. Pastikan siapa yang menukar wristband, di mana titik temu, dan bagaimana melapor jika akses ditolak.',
    [['Bukti awal', 'Cocokkan sesi, kategori, dan kanal penerbit; samarkan data sensitif'], ['Biaya metode serah terima', 'Transfer Mandiri 6%; PIC Venue 9% per pihak'], ['Cakupan PIC Venue', 'Jabodetabek dan Bandung, dengan konfirmasi dukungan per event']],
    [['Bolehkah meminta foto QR penuh?', 'Jangan, QR harus tetap privat hingga dibutuhkan di kanal resmi.'], ['Apakah surat kuasa selalu diterima?', 'Tidak. Ikuti aturan penyelenggara untuk acara yang tepat.'], ['Apa arti penyerahan wristband?', 'Penyerahan fisik; belum tentu membuktikan akses jika penyelenggara mensyaratkan identitas atau registrasi.'], ['Kapan perlu menghubungi dukungan?', 'Saat ketentuan serah terima berubah, tiket tidak bisa dialihkan, atau petugas menolak akses.']])
];

function schedules(now) {
  const shift = 7 * 3600000, day = 86400000;
  const jakarta = new Date(+now + shift);
  const midnight = Date.UTC(jakarta.getUTCFullYear(), jakarta.getUTCMonth(), jakarta.getUTCDate());
  const weekday = jakarta.getUTCDay();
  const nine = midnight + 9 * 3600000 - shift;
  const friday = nine + ((5 - weekday + 7) % 7) * day;
  const nextTuesday = nine + (8 - ((weekday + 6) % 7)) * day;
  return [new Date(friday <= +now ? friday + 7 * day : friday).toISOString(), new Date(nextTuesday).toISOString()];
}
async function initialPosts(now = new Date()) {
  const dates = schedules(now);
  return Promise.all(metadata.map(async (m, i) => ({ ...m, status: i < 2 ? 'PUBLISHED' : 'SCHEDULED', featured: i < 2,
    scheduled_publish_at: dates[i - 2] || null, body_markdown: await readFile(path.join(__dirname, 'blog-seed', `${m.slug}.md`), 'utf8') })));
}
async function main() {
  const mode = process.argv[2];
  if (!['--dry-run', '--apply'].includes(mode)) throw new Error('Gunakan --dry-run atau --apply.');
  const posts = await initialPosts();
  const audits = posts.map(p => validate(p).geo_audit_json);
  if (posts.some((p, i) => words(p.body_markdown) <= 700 || audits[i].geo_score < 85 || audits[i].slop_hits.length)) throw new Error('Seed tidak lolos gate editorial.');
  const url = process.env.BLOG_SEED_DATABASE_URL;
  let applied = [];
  try {
    if (mode === '--apply') {
      if (!url) throw new Error('BLOG_SEED_DATABASE_URL wajib menunjuk database yang telah dikonfirmasi dan dimigrasi.');
      applied = await createStore({ pool: getSharedPool(url) }).batch(posts, { seed: true });
    }
    const wib = new Intl.DateTimeFormat('id-ID', { dateStyle: 'long', timeStyle: 'short', timeZone: 'Asia/Jakarta' });
    console.table(posts.map((p, i) => ({ slug: p.slug, status: p.status, jadwal: p.scheduled_publish_at ? `${wib.format(new Date(p.scheduled_publish_at))} WIB` : 'Saat apply', geo: audits[i].geo_score, kata: audits[i].word_count, slop: audits[i].slop_hits.length,
      hasil: mode === '--dry-run' ? 'Validasi lokal' : applied.some(a => a.slug === p.slug) ? 'Disimpan' : 'Tidak ditimpa' })));
  } finally { await closeAllSharedPools(); }
}
if (require.main === module) main().catch(error => { console.error(error.code || error.message); process.exitCode = 1; });
module.exports = { initialPosts, schedules };