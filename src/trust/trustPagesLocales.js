'use strict';

const { normalizeLocale } = require('../i18n');

function pickLocale(map, lang) {
  const loc = normalizeLocale(lang);
  return map[loc] || map.en || map.id;
}

const TRUST_PAGES_CONTENT = {
  howItWorks: {
    id: {
      title: 'Cara Kerja TIKUM — Alur Jual Beli Tiket yang Jelas | Tikum',
      description: 'Alur jelas jual beli tiket di TIKUM: rincian biaya sejak awal, opsi pendampingan Event PIC di Jabodetabek & Bandung (kota lain segera menyusul), serta jalur penanganan kendala.',
      h1: 'Cara kerja yang jelas dari awal sampai acara.',
      subtitle: 'Tidak ada biaya tersembunyi dan tidak perlu menebak aturan. Berikut alur jual beli tiket di TIKUM.',
      breadcrumb: 'Cara Kerja',
      prelaunchBox: 'Mode pra-peluncuran: pendaftaran tiket sudah dibuka, sementara transaksi pembayaran dan penahanan dana baru aktif setelah persetujuan mitra pembayaran berizin BI.',
      tabBuy: 'Beli tiket',
      tabSell: 'Jual tiket',
      buySteps: [
        { title: 'Cari tiket sesuai acara', desc: 'Setiap listing mencantumkan kategori, harga jual dibanding harga resmi, aturan transfer promotor, dan ketersediaan PIC di lokasi.' },
        { title: 'Bayar melalui kanal resmi (aktif setelah peluncuran pembayaran)', desc: 'Pilih metode pembayaran digital yang tersedia. Rincian biaya tampil penuh sebelum kamu membayar, dan dana belum langsung diteruskan ke penjual.' },
        { title: 'Siapkan tiket & prosedur penukaran resmi', desc: 'Penjual membuka aplikasi/email resmi sumber primer secara langsung (screenshot QR tidak berlaku). Jika promotor mengizinkan penukaran dengan surat kuasa, /surat-kuasa tersedia sebagai alat bantu administrasi gratis — tanpa mengirim foto/scan KTP penjual ke pembeli.' },
        { title: 'Pendampingan di Loket Penukaran (Redemption-Window Lock)', desc: 'Untuk event Kuning-Loket di Jabodetabek dan Bandung, penjual hadir bersama pembeli & PIC TIKUM di loket penukaran resmi (H-2/H-1/pagi hari H) sampai wristband fisik diterima pembeli. Penjual menunjukkan KTP asli langsung ke petugas loket promotor. Keputusan resmi masuk venue tetap berada di tangan promotor/penyelenggara.' },
        { title: 'Transaksi selesai', desc: 'Setelah tiket digunakan tanpa kendala sesuai prosedur verifikasi, barulah dana diteruskan ke penjual.' }
      ],
      sellSteps: [
        { title: 'Pilih acara & detail tiket', desc: 'Tentukan acara yang masih dalam jendela penjualan, kategori, jumlah tiket, serta jenisnya (e-ticket atau wristband/fisik).' },
        { title: 'Atur harga wajar', desc: 'Masukkan harga resmi di tiket dan harga jualmu. Sistem langsung menampilkan potongan biaya layanan dan estimasi dana yang kamu terima sebelum listing tayang.' },
        { title: 'Lampirkan bukti kepemilikan', desc: 'Masukkan nomor pesanan atau kode unik tiket beserta bukti pembelian (maks. 5 file × 5 MB). Seluruh file disimpan privat dan tidak ditampilkan ke publik.' },
        { title: 'Serah terima sesuai kelas event', desc: 'Event Kuning-Loket (Jabodetabek & Bandung) wajib Pendampingan PIC di Loket Penukaran (Redemption-Window Lock) setelah pembayaran terkonfirmasi. Event Hijau mendukung Transfer Mandiri lewat fitur resmi promotor.' },
        { title: 'Terima pencairan dana (aktif setelah peluncuran pembayaran)', desc: 'Setelah serah terima terverifikasi dan tidak ada laporan kendala, dana bersih diteruskan ke rekeningmu.' }
      ],
      feeBlock: {
        heading: 'Biaya jelas sejak awal (Hybrid V3)',
        subtitle: 'Tanpa biaya tersembunyi atau tarif persen berlebihan untuk tiket bernilai tinggi. Contoh untuk 1 tiket Rp 1.500.000:',
        rowPriceLabel: 'Harga jual tiket',
        rowPriceVal: 'Rp 1.500.000',
        rowFeeLabel: 'Biaya layanan penjual — Transfer Mandiri (3,5%, min. Rp20.000, maks. Rp150.000/sisi)',
        rowFeeVal: '–Rp 52.500',
        rowNetLabel: 'Estimasi yang kamu terima (Transfer Mandiri)',
        rowNetVal: 'Rp 1.447.500',
        note: 'Untuk opsi PIC Loket Penukaran (Kuning-Loket): platform 3% per sisi (maks. Rp150.000/sisi) + biaya PIC tetap Rp50.000/sisi (Rp100.000/tiket). Pada tiket Rp1.500.000: potongan penjual Rp95.000 (estimasi terima Rp1.405.000). Pada tiket Rp3.500.000: total biaya platform + PIC hanya Rp310.000 (8,9%), jauh lebih hemat dari skema persentase murni.'
      },
      checksBlock: {
        heading: 'Pemeriksaan sebelum tiket tayang',
        items: [
          { title: 'Verifikasi bukti pembelian', desc: 'Tim memeriksa kesesuaian acara, kategori, dan nominal resmi dari dokumen privat penjual sebelum transaksi diproses.' },
          { title: 'Satu kode, satu listing aktif', desc: 'Kode unik atau nomor pesanan tiket dicatat untuk mencegah tiket yang sama dijual berulang kali di platform.' },
          { title: 'Kepatuhan aturan promotor', desc: 'Acara yang melarang pemindahtanganan identitas dikunci hanya sebagai informasi katalog, dan acara dengan batas harga dijaga agar tidak melewati nominal resmi.' }
        ]
      },
      suratKuasaBlock: {
        heading: 'Perlu Surat Kuasa untuk penukaran tiket?',
        body: 'Alat bantu administrasi gratis khusus untuk event yang secara resmi mengizinkan penukaran dengan surat kuasa. Diproses client-side di browser (0 byte disimpan di server). Surat Kuasa bukan bukti kepemilikan tiket — demi keamanan data pribadi (UU PDP), jangan pernah mengirim foto/scan KTP penjual kepada pembeli.',
        cta: 'Buat Surat Kuasa →'
      },
      closingBlock: {
        heading: 'Siap jual atau cari tiket dengan lebih tenang?',
        browseCta: 'Jelajahi Acara',
        sellCta: '+ Jual Tiket'
      },
      steps: [
        { title: 'Cari tiket sesuai acara', desc: 'Setiap listing mencantumkan kategori, harga jual dibanding harga resmi, aturan transfer promotor, dan ketersediaan PIC di lokasi.' },
        { title: 'Bayar melalui kanal resmi (aktif setelah peluncuran pembayaran)', desc: 'Rincian biaya tampil penuh sebelum kamu membayar, dan dana belum langsung diteruskan ke penjual.' },
        { title: 'Serah terima & masuk ke venue', desc: 'Acara bertanda Event PIC sementara tersedia di Jabodetabek dan Bandung (kota lain segera menyusul).' },
        { title: 'Transaksi selesai', desc: 'Setelah tiket digunakan tanpa kendala sesuai prosedur verifikasi, barulah dana diteruskan ke penjual.' }
      ],
      faqs: [
        { q: 'Apakah TIKUM menjual tiket langsung sebagai promotor?', a: 'Bukan. TIKUM adalah marketplace tiket sekunder yang menyediakan alur verifikasi, pencatatan kode tiket, dan opsi pendampingan Event PIC di lokasi acara (sementara Jabodetabek & Bandung, kota lain segera menyusul).' },
        { q: 'Kapan pembayaran online mulai aktif?', a: 'Mode pra-peluncuran saat ini membuka pendaftaran tiket. Transaksi pembayaran dan penahanan dana baru aktif setelah persetujuan tertulis mitra pembayaran berizin BI.' }
      ]
    },
    en: {
      title: 'How TIKUM Works — Clear Ticket Buying & Selling Flow | Tikum',
      description: 'Clear flow for buying and selling tickets on TIKUM: Hybrid V3 upfront fees, Redemption-Window Lock Event PIC assistance in Jabodetabek & Bandung, and transparent issue handling.',
      h1: 'A clear flow from listing to showtime.',
      subtitle: 'No hidden fees and no guessing the rules. Here is how buying and selling tickets works on TIKUM.',
      breadcrumb: 'How It Works',
      prelaunchBox: 'Pre-launch mode: ticket listing is open, while online payments and fund holding will activate only after approval by our Bank Indonesia–licensed payment partner.',
      tabBuy: 'Buy tickets',
      tabSell: 'Sell tickets',
      buySteps: [
        { title: 'Find tickets for your event', desc: 'Each listing shows the category, asking price vs official face value, Green/Yellow-Booth/Red transfer classification, and on-site PIC availability.' },
        { title: 'Pay via official channels (active after payment launch)', desc: 'Payment must reach PAYMENT_CONFIRMED through our Bank Indonesia–licensed payment partner before handover begins. No COD or pay-after-handover flow.' },
        { title: 'Prepare official ticket access (Zero Screenshot)', desc: 'Sellers open the official primary ticketing app/email directly. Screenshots of QR codes are never accepted. If a promoter permits redemption by authorization letter, /surat-kuasa is available as a free administrative helper — never send seller ID scans to buyers.' },
        { title: 'Redemption-Window Lock at the official booth', desc: 'For Yellow-Booth events in Jabodetabek and Bandung, the seller attends the official redemption booth (H-2/H-1/show day) with the buyer and TIKUM Event PIC until the physical wristband is in hand. Seller shows original ID directly to the promoter clerk. Final venue admission remains the promoter’s decision.' },
        { title: 'Transaction completed', desc: 'Funds are released to the seller through Maker-Checker review only after redemption verification with no active dispute.' }
      ],
      sellSteps: [
        { title: 'Choose event & ticket details', desc: 'Select an event still inside its listing window, ticket category, quantity, and format (e-ticket or physical wristband).' },
        { title: 'Set a fair price', desc: 'Enter the official face value and your asking price. You see the Hybrid V3 service fee deduction and estimated net payout before publishing.' },
        { title: 'Attach ownership proof', desc: 'Enter the order number or unique ticket code plus purchase proof (max 5 files × 5 MB). All files stay private and are never shown publicly.' },
        { title: 'Handover by event classification', desc: 'Yellow-Booth events (Jabodetabek & Bandung) require Redemption-Window Lock PIC assistance after payment confirmation. Green events support Self-Transfer via official promoter channels.' },
        { title: 'Receive payout (active after payment launch)', desc: 'Once handover is verified with no active issue report, your net payout is sent to your registered bank account.' }
      ],
      feeBlock: {
        heading: 'Upfront, transparent fees (Hybrid V3)',
        subtitle: 'No hidden deductions or steep percentage fees on high-value tickets. Example for 1 ticket priced at Rp 1,500,000:',
        rowPriceLabel: 'Ticket selling price',
        rowPriceVal: 'Rp 1,500,000',
        rowFeeLabel: 'Seller service fee — Self-Transfer (3.5%, min. Rp20,000, max. Rp150,000/side)',
        rowFeeVal: '–Rp 52,500',
        rowNetLabel: 'Estimated payout you receive (Self-Transfer)',
        rowNetVal: 'Rp 1,447,500',
        note: 'For Redemption-Window Lock PIC (Yellow-Booth): 3% platform fee per side (max. Rp150,000/side) + fixed PIC fee Rp50,000/side (Rp100,000/ticket). On a Rp1,500,000 ticket: seller deduction Rp95,000 (net Rp1,405,000). On a Rp3,500,000 ticket: total platform + PIC fee is Rp310,000 (8.9%).'
      },
      checksBlock: {
        heading: 'Checks before a ticket goes live',
        items: [
          { title: 'Purchase proof verification', desc: 'Our team checks event, category, and official face value against private seller documents before a transaction proceeds.' },
          { title: 'One code, one active listing', desc: 'Unique ticket codes or order numbers are recorded to stop the same ticket from being listed more than once.' },
          { title: 'Promoter rule compliance', desc: 'Non-transferable ID-locked events stay catalog-info only, and capped events are locked below official face value.' }
        ]
      },
      suratKuasaBlock: {
        heading: 'Need a Surat Kuasa for wristband exchange?',
        body: 'Free client-side administrative helper strictly for events that officially allow redemption by power of attorney (0 bytes stored on server). Not proof of ticket ownership — under UU PDP, never share seller ID scans with buyers.',
        cta: 'Create Surat Kuasa →'
      },
      closingBlock: {
        heading: 'Ready to buy or sell tickets with peace of mind?',
        browseCta: 'Browse Events',
        sellCta: '+ Sell Ticket'
      },
      steps: [
        { title: 'Find tickets for your event', desc: 'Each listing shows category, asking price vs official face value, transfer rules, and on-site PIC availability.' },
        { title: 'Pay via official channels (active after payment launch)', desc: 'Full fee breakdown appears upfront and funds are not sent straight to the seller.' },
        { title: 'Handover & venue entry', desc: 'Event PIC support is currently available in Jabodetabek and Bandung (other cities coming soon).' },
        { title: 'Transaction completed', desc: 'Funds are released after verification procedures complete without issues.' }
      ],
      faqs: [
        { q: 'Does TIKUM sell tickets directly as a promoter?', a: 'No. TIKUM is a secondary ticket marketplace providing verification, duplicate-code checks, and optional on-site Event PIC assistance (currently Jabodetabek & Bandung — other cities coming soon).' },
        { q: 'When do online payments go live?', a: 'Pre-launch mode currently accepts ticket listings. Payments and fund holding activate only after written approval from our Bank Indonesia–licensed payment partner.' }
      ]
    },
    ms: {
      title: 'Cara Kerja TIKUM — Aliran Jual Beli Tiket yang Jelas | Tikum',
      description: 'Aliran jelas jual beli tiket di TIKUM: caj telus sejak awal, pilihan bantuan Event PIC di Jabodetabek & Bandung (bandar lain akan menyusul), serta laluan penyelesaian kendala.',
      h1: 'Cara kerja yang jelas dari awal hingga acara.',
      subtitle: 'Tiada caj tersembunyi dan tidak perlu meneka peraturan. Berikut aliran jual beli tiket di TIKUM.',
      breadcrumb: 'Cara Kerja',
      prelaunchBox: 'Mod pra-pelancaran: pendaftaran tiket sudah dibuka, manakala pembayaran dalam talian dan penahanan dana hanya aktif selepas kelulusan rakan pembayaran berlesen BI.',
      tabBuy: 'Beli tiket',
      tabSell: 'Jual tiket',
      buySteps: [
        { title: 'Cari tiket ikut acara', desc: 'Setiap penyenaraian memaparkan kategori, harga jualan berbanding harga rasmi, peraturan pindahan penganjur, dan ketersediaan PIC di lokasi.' },
        { title: 'Bayar melalui saluran rasmi (aktif selepas pelancaran pembayaran)', desc: 'Pilih kaedah pembayaran digital tersedia. Butiran caj dipaparkan penuh sebelum bayaran dibuat, dan dana tidak terus dihantar kepada penjual.' },
        { title: 'Sediakan tiket & Surat Kuasa', desc: 'Jika acara memerlukan semakan nama, sediakan draf Surat Kuasa di halaman /surat-kuasa. Penjual menandatanganinya dengan setem hasil / meterai Rp10.000 beserta salinan KTP.' },
        { title: 'Serahan & masuk ke venue', desc: 'Untuk acara bertanda PIC (kini tersedia di Jabodetabek dan Bandung — bandar lain akan menyusul), pasukan TIKUM membantu serahan di Titik Pertemuan. Untuk bandar lain atau pindahan kendiri, penjual menghantar tiket melalui saluran rasmi.' },
        { title: 'Transaksi selesai', desc: 'Selepas tiket digunakan tanpa masalah mengikut prosedur pengesahan, barulah dana disalurkan kepada penjual.' }
      ],
      sellSteps: [
        { title: 'Pilih acara & butiran tiket', desc: 'Pilih acara yang masih dalam tempoh jualan, kategori, kuantiti, serta jenis tiket (e-tiket atau gelang fizikal).' },
        { title: 'Tetapkan harga wajar', desc: 'Masukkan harga rasmi dan harga jualan. Sistem terus memaparkan potongan caj perkhidmatan serta anggaran bayaran bersih sebelum disiarkan.' },
        { title: 'Lampirkan bukti pemilikan', desc: 'Masukkan nombor pesanan atau kod unik tiket bersama bukti pembelian (maks. 5 fail × 5 MB). Semua fail disimpan secara peribadi.' },
        { title: 'Serahan mengikut pilihan', desc: 'Pilih Dibantu PIC di Venue (kini Jabodetabek dan Bandung — bandar lain akan menyusul) atau Pindahan Kendiri melalui saluran rasmi.' },
        { title: 'Terima bayaran (aktif selepas pelancaran pembayaran)', desc: 'Selepas serahan disahkan tanpa laporan masalah, dana bersih disalurkan ke akaun bank anda.' }
      ],
      feeBlock: {
        heading: 'Caj jelas sejak awal',
        subtitle: 'Tiada potongan mengejut selepas tiket terjual. Contoh untuk 1 tiket:',
        rowPriceLabel: 'Harga jualan tiket',
        rowPriceVal: 'Rp 1.500.000',
        rowFeeLabel: 'Caj perkhidmatan penjual (6%, min. Rp35.000, maks. Rp300.000)',
        rowFeeVal: '–Rp 90.000',
        rowNetLabel: 'Anggaran yang anda terima',
        rowNetVal: 'Rp 1.410.000',
        note: 'Bagi acara tertentu dengan had harga penganjur, harga jualan tidak boleh menyamai atau melebihi harga rasmi tiket.'
      },
      checksBlock: {
        heading: 'Semakan sebelum tiket disiarkan',
        items: [
          { title: 'Pengesahan bukti pembelian', desc: 'Pasukan menyemak acara, kategori, dan nilai rasmi daripada dokumen peribadi penjual sebelum transaksi diproses.' },
          { title: 'Satu kod, satu penyenaraian aktif', desc: 'Kod unik atau nombor pesanan direkodkan bagi menghalang tiket yang sama dijual berulang kali.' },
          { title: 'Pematuhan peraturan penganjur', desc: 'Acara yang melarang pindahan identiti dikunci sebagai info katalog sahaja, dan acara berhad harga dijaga di bawah nilai rasmi.' }
        ]
      },
      suratKuasaBlock: {
        heading: 'Perlukan Surat Kuasa untuk penukaran tiket?',
        body: 'Isi butiran asas pembeli dan penjual terus dari pelayar, kemudian cetak atau simpan sebagai PDF. Dokumen tidak disimpan di pelayan kami.',
        cta: 'Buat Surat Kuasa →'
      },
      closingBlock: {
        heading: 'Bersedia menjual atau mencari tiket dengan lebih tenang?',
        browseCta: 'Layari Acara',
        sellCta: '+ Jual Tiket'
      },
      steps: [
        { title: 'Cari tiket ikut acara', desc: 'Setiap penyenaraian memaparkan kategori, harga jualan berbanding harga rasmi, dan ketersediaan Event PIC.' },
        { title: 'Bayar melalui saluran rasmi', desc: 'Butiran caj dipaparkan penuh dan dana tidak terus dihantar kepada penjual.' },
        { title: 'Serahan & masuk ke venue', desc: 'Event PIC sementara tersedia di Jabodetabek dan Bandung (bandar lain akan menyusul).' },
        { title: 'Transaksi selesai', desc: 'Dana disalurkan selepas pengesahan selesai tanpa masalah.' }
      ],
      faqs: [
        { q: 'Adakah TIKUM menjual tiket sebagai penganjur?', a: 'Tidak. TIKUM ialah pasaran tiket sekunder dengan semakan bukti, pencegahan penduaan kod, dan pilihan bantuan Event PIC (kini Jabodetabek & Bandung — bandar lain akan menyusul).' }
      ]
    },
    tl: {
      title: 'Paano Gumagana ang TIKUM — Malinaw na Daloy ng Tiket | Tikum',
      description: 'Malinaw na proseso sa pagbili at pagbebenta ng tiket sa TIKUM: malinaw na bayarin, Event PIC sa Jabodetabek at Bandung (susunod ang ibang lungsod), at patas na pagresolba.',
      h1: 'Malinaw na proseso mula simula hanggang event.',
      subtitle: 'Walang nakatagong bayarin at hindi kailangang hulaan ang patakaran. Narito ang daloy sa TIKUM.',
      breadcrumb: 'Paano Ito Gumagana',
      prelaunchBox: 'Pre-launch mode: bukas na ang paglilista ng tiket, habang ang online payment at fund holding ay magiging aktibo matapos aprubahan ng payment partner na lisensyado ng BI.',
      tabBuy: 'Bumili ng tiket',
      tabSell: 'Magbenta ng tiket',
      buySteps: [
        { title: 'Maghanap ng tiket ayon sa event', desc: 'Makikita sa bawat listing ang kategorya, presyo kumpara sa opisyal na presyo, patakaran ng promoter, at kung may PIC sa venue.' },
        { title: 'Magbayad sa opisyal na kanal (aktibo pagkatapos ng payment launch)', desc: 'Pumili ng digital payment method. Makikita ang buong bayarin bago magbayad, at hindi agad ipinapadala ang pondo sa nagbebenta.' },
        { title: 'Ihanda ang tiket at Surat Kuasa', desc: 'Kung kailangan ng name check, gumawa ng draft sa /surat-kuasa. Pipirmahan ito ng nagbebenta na may Rp10.000 meterai at kopya ng ID.' },
        { title: 'Paglipat at pagpasok sa venue', desc: 'Para sa mga event na may PIC (kasalukuyang Jabodetabek at Bandung — susunod ang ibang lungsod), tumutulong ang TIKUM sa Meeting Point.' },
        { title: 'Tapos na ang transaksyon', desc: 'Ilalabas lamang ang pondo sa nagbebenta matapos magamit ang tiket nang walang problema.' }
      ],
      sellSteps: [
        { title: 'Pumili ng event at detalye ng tiket', desc: 'Piliin ang aktibong event, kategorya, dami, at uri ng tiket (e-ticket o pisikal na wristband).' },
        { title: 'Magtakda ng patas na presyo', desc: 'Ilagay ang opisyal na presyo at presyo ng benta. Ipinapakita agad ang fee at tinatayang matatanggap.' },
        { title: 'Maglakip ng patunay ng pagbili', desc: 'Ilagay ang order number o unique ticket code kasama ang patunay (hanggang 5 file × 5 MB). Pribado ang lahat ng file.' },
        { title: 'Paglipat ayon sa napiling opsyon', desc: 'Piliin ang Event PIC sa Venue (Jabodetabek at Bandung — susunod ang ibang lungsod) o Self-Transfer.' },
        { title: 'Tanggapin ang payout (aktibo pagkatapos ng payment launch)', desc: 'Pagkatapos ng beripikasyon nang walang reklamo, ipinapadala ang net payout sa iyong bank account.' }
      ],
      feeBlock: {
        heading: 'Malinaw na bayarin mula simula',
        subtitle: 'Walang biglaang bawas kapag nabenta ang tiket. Halimbawa para sa 1 tiket:',
        rowPriceLabel: 'Presyo ng pagbenta ng tiket',
        rowPriceVal: 'Rp 1.500.000',
        rowFeeLabel: 'Service fee ng nagbebenta (6%, min. Rp35.000, max. Rp300.000)',
        rowFeeVal: '–Rp 90.000',
        rowNetLabel: 'Tinatayang matatanggap mo',
        rowNetVal: 'Rp 1.410.000',
        note: 'Para sa ilang event na may price cap mula sa promoter, hindi maaaring pumantay o lumampas sa opisyal na presyo.'
      },
      checksBlock: {
        heading: 'Pagsusuri bago i-post ang tiket',
        items: [
          { title: 'Beripikasyon ng patunay ng pagbili', desc: 'Sinusuri ng team ang event, kategorya, at opisyal na halaga bago ituloy ang transaksyon.' },
          { title: 'Isang code, isang aktibong listing', desc: 'Itinatala ang ticket code o order number upang maiwasan ang dobleng pagbebenta.' },
          { title: 'Pagsunod sa patakaran ng promoter', desc: 'Naka-lock bilang info lang ang non-transferable events, at pinapanatiling mas mababa sa face value ang capped events.' }
        ]
      },
      suratKuasaBlock: {
        heading: 'Kailangan ng Surat Kuasa sa pagkuha ng tiket?',
        body: 'Punan ang detalye sa browser at i-print o i-save bilang PDF. Hindi ito iniimbak sa aming server.',
        cta: 'Gumawa ng Surat Kuasa →'
      },
      closingBlock: {
        heading: 'Handa nang bumili o magbenta ng tiket nang panatag?',
        browseCta: 'Tingnan ang mga Event',
        sellCta: '+ Magbenta ng Tiket'
      },
      steps: [
        { title: 'Maghanap ng tiket', desc: 'Makikita ang kategorya, presyo, patakaran ng promoter, at Event PIC.' },
        { title: 'Magbayad sa opisyal na kanal', desc: 'Malinaw ang bayarin at hindi agad ipinapadala ang pondo.' },
        { title: 'Paglipat sa venue', desc: 'Available ang Event PIC sa Jabodetabek at Bandung (susunod ang ibang lungsod).' },
        { title: 'Tapos na ang transaksyon', desc: 'Ilalabas ang pondo pagkatapos ng beripikasyon.' }
      ],
      faqs: [
        { q: 'Nagbebenta ba ng tiket ang TIKUM bilang promoter?', a: 'Hindi. Ang TIKUM ay secondary ticket marketplace na may beripikasyon at opsyonal na Event PIC (Jabodetabek at Bandung — susunod ang ibang lungsod).' }
      ]
    },
    th: {
      title: 'วิธีการทำงานของ TIKUM — ขั้นตอนซื้อขายบัตรที่ชัดเจน | Tikum',
      description: 'ขั้นตอนการซื้อขายบัตรบน TIKUM ที่โปร่งใส ค่าธรรมเนียมชัดเจน พร้อมบริการ Event PIC ใน Jabodetabek และ Bandung (เมืองอื่นเร็ว ๆ นี้)',
      h1: 'ขั้นตอนชัดเจนตั้งแต่ลงขายจนถึงวันงาน',
      subtitle: 'ไม่มีค่าธรรมเนียมแอบแฝง ไม่ต้องเดากติกา นี่คือวิธีซื้อขายบัตรบน TIKUM',
      breadcrumb: 'วิธีการทำงาน',
      prelaunchBox: 'โหมดก่อนเปิดใช้งานจริง: เปิดให้ลงทะเบียนบัตรแล้ว ส่วนการชำระเงินและพักเงินจะเปิดใช้งานหลังได้รับการอนุมัติจากพันธมิตรชำระเงินที่ได้รับใบอนุญาตจาก BI',
      tabBuy: 'ซื้อบัตร',
      tabSell: 'ขายบัตร',
      buySteps: [
        { title: 'ค้นหาบัตรตามงานอีเวนต์', desc: 'ทุกรายการแสดงประเภท ราคาเทียบกับหน้าบัตรทางการ กติกาผู้จัด และความพร้อมของเจ้าหน้าที่ PIC หน้างาน' },
        { title: 'ชำระผ่านช่องทางทางการ (เปิดหลังระบบชำระเงินพร้อม)', desc: 'แสดงค่าธรรมเนียมครบก่อนชำระ และเงินจะยังไม่ถูกโอนให้ผู้ขายทันที' },
        { title: 'เตรียมบัตรและหนังสือมอบอำนาจ (Surat Kuasa)', desc: 'หากงานต้องตรวจชื่อ สามารถสร้างร่างได้ที่ /surat-kuasa พร้อมอากร Rp10.000 และสำเนาบัตรผู้ขาย' },
        { title: 'ส่งมอบและเข้างาน', desc: 'สำหรับงานที่มี Event PIC (ปัจจุบัน Jabodetabek และ Bandung — เมืองอื่นเร็ว ๆ นี้) ทีมจะช่วยประสานงานที่จุดนัดพบ' },
        { title: 'ปิดธุรกรรม', desc: 'เงินจะถูกโอนให้ผู้ขายหลังจากใช้บัตรเข้างานได้เรียบร้อยตามขั้นตอนตรวจสอบ' }
      ],
      sellSteps: [
        { title: 'เลือกงานและรายละเอียดบัตร', desc: 'เลือกงานที่ยังเปิดรับลงขาย ประเภท จำนวน และรูปแบบบัตร (e-ticket หรือสายรัดข้อมือ)' },
        { title: 'ตั้งราคายุติธรรม', desc: 'กรอกราคาหน้าบัตรและราคาขาย ระบบแสดงค่าบริการและยอดสุทธิโดยประมาณทันที' },
        { title: 'แนบหลักฐานความเป็นเจ้าของ', desc: 'กรอกเลขคำสั่งซื้อหรือรหัสบัตร พร้อมหลักฐาน (สูงสุด 5 ไฟล์ × 5 MB) โดยจัดเก็บเป็นความลับ' },
        { title: 'ส่งมอบตามตัวเลือกที่กำหนด', desc: 'เลือก Event PIC หน้างาน (Jabodetabek และ Bandung — เมืองอื่นเร็ว ๆ นี้) หรือส่งมอบด้วยตนเอง' },
        { title: 'รับเงินโอน (เปิดหลังระบบชำระเงินพร้อม)', desc: 'เมื่อยืนยันการส่งมอบและไม่มีปัญหา ยอดสุทธิจะถูกโอนเข้าบัญชีของคุณ' }
      ],
      feeBlock: {
        heading: 'ค่าธรรมเนียมชัดเจนตั้งแต่ต้น',
        subtitle: 'ไม่มีหักเพิ่มทีหลัง ตัวอย่างสำหรับ 1 ใบ:',
        rowPriceLabel: 'ราคาขายบัตร',
        rowPriceVal: 'Rp 1.500.000',
        rowFeeLabel: 'ค่าบริการผู้ขาย (6%, ขั้นต่ำ Rp35.000, สูงสุด Rp300.000)',
        rowFeeVal: '–Rp 90.000',
        rowNetLabel: 'ยอดสุทธิโดยประมาณที่คุณได้รับ',
        rowNetVal: 'Rp 1.410.000',
        note: 'สำหรับงานที่มีเพดานราคาจากผู้จัด ราคาขายต้องไม่เท่ากับหรือสูงกว่าราคาหน้าบัตรทางการ'
      },
      checksBlock: {
        heading: 'การตรวจสอบก่อนรายการบัตรเผยแพร่',
        items: [
          { title: 'ตรวจสอบหลักฐานการซื้อ', desc: 'ทีมตรวจงาน ประเภท และราคาทางการจากเอกสารลับของผู้ขายก่อนดำเนินการ' },
          { title: 'หนึ่งรหัส หนึ่งรายการที่เปิดขาย', desc: 'บันทึกรหัสบัตรหรือเลขคำสั่งซื้อเพื่อป้องกันการขายซ้ำ' },
          { title: 'ปฏิบัติตามกติกาผู้จัด', desc: 'งานที่ห้ามโอนสิทธิ์จะแสดงเป็นข้อมูลเท่านั้น และงานที่จำกัดราคาจะถูกล็อกไม่ให้เกินหน้าบัตร' }
        ]
      },
      suratKuasaBlock: {
        heading: 'ต้องการหนังสือมอบอำนาจ (Surat Kuasa) หรือไม่?',
        body: 'กรอกข้อมูลพื้นฐานจากเบราว์เซอร์แล้วพิมพ์หรือบันทึกเป็น PDF ไม่มีการเก็บไฟล์ไว้บนเซิร์ฟเวอร์ของเรา',
        cta: 'สร้าง Surat Kuasa →'
      },
      closingBlock: {
        heading: 'พร้อมซื้อหรือขายบัตรอย่างสบายใจแล้วหรือยัง?',
        browseCta: 'เลือกดูงานอีเวนต์',
        sellCta: '+ ขายบัตร'
      },
      steps: [
        { title: 'ค้นหาบัตรตามงานอีเวนต์', desc: 'แสดงประเภท ราคา กติกาผู้จัด และความพร้อมของ Event PIC' },
        { title: 'ชำระผ่านช่องทางทางการ', desc: 'แสดงค่าธรรมเนียมครบและยังไม่โอนเงินทันที' },
        { title: 'ส่งมอบและเข้างาน', desc: 'Event PIC ให้บริการใน Jabodetabek และ Bandung (เมืองอื่นเร็ว ๆ นี้)' },
        { title: 'ปิดธุรกรรม', desc: 'โอนเงินหลังตรวจสอบเสร็จสิ้นโดยไม่มีปัญหา' }
      ],
      faqs: [
        { q: 'TIKUM เป็นผู้จัดงานหรือไม่?', a: 'ไม่ใช่ TIKUM เป็นตลาดซื้อขายบัตรมือสองพร้อมระบบตรวจสอบและบริการ Event PIC (Jabodetabek และ Bandung — เมืองอื่นเร็ว ๆ นี้)' }
      ]
    }
  },
  sellerProtection: {
    id: {
      title: 'Perlindungan Penjual — Penahanan Dana Platform & Transaksi Aman | Tikum',
      description: 'Jual tiket konser dan event dengan tenang di Tikum: penahanan pembayaran terkelola platform sebelum kirim tiket, perlindungan dari penipuan pembeli, dan transfer dana transparan.',
      h1: 'Perlindungan Transaksi untuk Penjual Tiket',
      subtitle: 'Jual tiket yang tidak terpakai dengan sistem penahanan pembayaran terkelola platform dan bebas klaim palsu.',
      breadcrumb: 'Perlindungan Penjual',
      cards: [
        { color: '#10b981', icon: 'fa-money-bill-transfer', title: 'Perlindungan Penahanan Pembayaran Platform', body: 'Anda hanya mengirimkan dokumen tiket setelah pembayaran pembeli terverifikasi berhasil oleh gateway dan tercatat dalam sistem penahanan platform (platform-held). Tidak ada risiko pembeli kabur atau bukti transfer palsu.' },
        { color: '#38bdf8', icon: 'fa-file-shield', title: 'Perlindungan dari Klaim Palsu Pembeli', body: 'Klaim pembeli hanya dapat diproses dengan bukti fisik penolakan turnstile resmi promotor atau verifikasi Event PIC. Pembeli tidak dapat membatalkan pesanan sepihak tanpa bukti sah.' }
      ],
      faqs: [
        { q: 'Berapa lama waktu pencairan dana ke rekening bank penjual?', a: 'Pencairan normal diproses maksimal 3×24 jam hari kerja setelah Opsi A (konfirmasi masuk gerbang oleh PIC tanpa insiden) atau Opsi B (48 jam pasca-acara tanpa sengketa terbuka). Bila ada sengketa (DISPUTED), pencairan otomatis dibekukan selama pengumpulan bukti (maks. 5×24 jam kerja) dan investigasi manusia Maker-Checker (maks. 7–14 hari kerja sejak bukti lengkap).' },
        { q: 'Apakah penjual harus menyerahkan KTP fisik?', a: 'Sesuai protokol acara, jika tiket membutuhkan surat kuasa penukaran, penjual wajib menyediakan dokumen pendukung resmi yang aman.' }
      ]
    },
    en: {
      title: 'Seller Protection — Platform-Held Settlement & Safe Ticket Selling | Tikum',
      description: 'Sell unused concert and event tickets safely: verified platform-held funding before ticket handover, fraud protection against false claims, and prompt bank payout.',
      h1: 'Transaction Protection for Ticket Sellers',
      subtitle: 'Sell unused tickets with platform-held funding protection and safeguard against baseless claims.',
      breadcrumb: 'Seller Protection',
      cards: [
        { color: '#10b981', icon: 'fa-money-bill-transfer', title: 'Platform-Held Payment Protection', body: 'You only transfer ticket credentials after the buyer has completed payment into the platform-held transaction system. Zero risk of phantom transfers or unpaid handovers.' },
        { color: '#38bdf8', icon: 'fa-file-shield', title: 'Protection Against Baseless Buyer Claims', body: 'Dispute claims require authentic turnstile rejection slips or on-site Event PIC verification. Buyers cannot cancel unilaterally without objective evidence.' }
      ],
      faqs: [
        { q: 'How fast are seller proceeds disbursed?', a: 'Normal payouts process within a maximum of 3×24 business hours after Option A (PIC gate-entry confirmation with zero incidents) or Option B (48 hours post-event with no open dispute). If DISPUTED, payout is frozen past 3×24 business hours during evidence collection (up to 5×24 business hours) and human Maker-Checker investigation (7–14 business days from complete evidence).' },
        { q: 'Do sellers have to provide physical national ID (KTP)?', a: 'When event promoters require power of attorney for wristband collection, sellers provide authorized encrypted delegation documents.' }
      ]
    },
    ms: {
      title: 'Perlindungan Penjual — Pegangan Dana Platform & Jualan Selamat | Tikum',
      description: 'Jual tiket konsert yang tidak digunakan dengan selamat di Tikum: dana pegangan platform disahkan sebelum serahan tiket dan perlindungan daripada tuntutan palsu.',
      h1: 'Perlindungan Transaksi untuk Penjual Tiket',
      subtitle: 'Jual tiket anda dengan perlindungan dana pegangan platform dan kawalan terhadap tuntutan tidak berasas.',
      breadcrumb: 'Perlindungan Penjual',
      cards: [
        { color: '#10b981', icon: 'fa-money-bill-transfer', title: 'Perlindungan Pegangan Pembayaran Platform', body: 'Anda hanya menyerahkan kelayakan tiket selepas pembayaran pembeli disahkan dalam sistem pegangan platform. Tiada risiko resit palsu atau serahan tidak berbayar.' },
        { color: '#38bdf8', icon: 'fa-file-shield', title: 'Perlindungan Daripada Tuntutan Palsu Pembeli', body: 'Tuntutan pertikaian memerlukan bukti penolakan pengimbas pintu masuk rasmi atau pengesahan Event PIC. Pembeli tidak boleh membatalkan pesanan secara sebelah pihak tanpa bukti sah.' }
      ],
      faqs: [
        { q: 'Berapa lamakah masa pembayaran ke akaun bank penjual?', a: 'Pembayaran biasa diproses maksimum 3×24 jam hari bekerja selepas Pilihan A (pengesahan PIC tanpa insiden) atau Pilihan B (48 jam pasca-acara tanpa pertikaian). Jika DISPUTED, pembayaran dibekukan sepanjang pengumpulan bukti (maks. 5×24 jam bekerja) dan siasatan manusia Maker-Checker (7–14 hari bekerja).' },
        { q: 'Perlukah penjual menyerahkan kad pengenalan fizikal?', a: 'Apabila penganjur memerlukan surat kuasa penukaran gelang tangan, penjual menyediakan dokumen perwakilan disulitkan yang sah.' }
      ]
    },
    tl: {
      title: 'Proteksyon ng Nagbebenta — Ligtas na Pagbebenta ng Tiket | Tikum',
      description: 'Ibenta ang hindi nagamit na tiket sa konsyerto nang ligtas sa Tikum gamit ang proteksyon ng pondo sa platform at depensa laban sa walang basehang reklamo.',
      h1: 'Proteksyon sa Transaksyon para sa mga Nagbebenta ng Tiket',
      subtitle: 'Magbenta ng tiket nang may proteksyon sa bayad na hawak ng platform at proteksyon laban sa maling pag-aangkin.',
      breadcrumb: 'Proteksyon ng Nagbebenta',
      cards: [
        { color: '#10b981', icon: 'fa-money-bill-transfer', title: 'Proteksyon sa Bayad na Hawak ng Platform', body: 'Ipapadala mo lamang ang tiket matapos makumpirma ng gateway ang bayad ng mamimili sa sistema ng platform. Walang panganib ng pekeng resibo.' },
        { color: '#38bdf8', icon: 'fa-file-shield', title: 'Proteksyon Laban sa Walang Basehang Reklamo', body: 'Ang mga reklamo ng alitan ay nangangailangan ng opisyal na turnstile rejection evidence o beripikasyon ng Event PIC. Hindi makakapagkansela ang mamimili nang walang ebidensya.' }
      ],
      faqs: [
        { q: 'Gaano kabilis ipinapadala ang kita ng nagbebenta?', a: 'Ang normal na payout ay pinoproseso nang hanggang 3×24 oras ng trabaho matapos ang Option A (kumpirmasyon ng PIC nang walang insidente) o Option B (48 oras pagkatapos ng event nang walang alitan). Kapag DISPUTED, naka-freeze ang payout habang kumukuha ng ebidensya (hanggang 5×24 oras ng trabaho) at imbestigasyon ng Maker-Checker (7–14 araw ng trabaho).' },
        { q: 'Kailangan bang ibigay ng nagbebenta ang pisikal na ID?', a: 'Kung humihingi ang organizer ng authorization letter para sa wristband pickup, nagbibigay lamang ang nagbebenta ng naka-encrypt na dokumento.' }
      ]
    },
    th: {
      title: 'การคุ้มครองผู้ขาย — ระบบพักเงินและขายบัตรอย่างปลอดภัย | Tikum',
      description: 'ขายบัตรคอนเสิร์ตและอีเวนต์อย่างมั่นใจบน Tikum ด้วยระบบตรวจสอบยอดชำระก่อนส่งมอบบัตรและมาตรการป้องกันการเคลมเท็จ',
      h1: 'การคุ้มครองธุรกรรมสำหรับผู้ขายบัตร',
      subtitle: 'ขายบัตรที่ไม่ได้ใช้ด้วยระบบพักเงินภายใต้การควบคุมของแพลตฟอร์มและหลักฐานป้องกันข้อพิพาทที่ไม่เป็นธรรม',
      breadcrumb: 'การคุ้มครองผู้ขาย',
      cards: [
        { color: '#10b981', icon: 'fa-money-bill-transfer', title: 'การคุ้มครองเงินชำระโดยแพลตฟอร์ม', body: 'คุณจะส่งมอบบัตรหลังจากที่ระบบยืนยันการชำระเงินของผู้ซื้อผ่านเกตเวย์เรียบร้อยแล้วเท่านั้น ลดความเสี่ยงจากสลิปปลอมหรือการไม่ชำระเงิน' },
        { color: '#38bdf8', icon: 'fa-file-shield', title: 'การป้องกันการร้องเรียนเท็จจากผู้ซื้อ', body: 'คำร้องข้อพิพาทต้องมีหลักฐานการปฏิเสธจากเครื่องสแกนประตูทางเข้าจริงหรือการยืนยันจากเจ้าหน้าที่ Event PIC ผู้ซื้อไม่สามารถยกเลิกฝ่ายเดียวโดยไม่มีหลักฐานได้' }
      ],
      faqs: [
        { q: 'ใช้เวลานานเท่าใดในการโอนเงินเข้าบัญชีธนาคารผู้ขาย?', a: 'การจ่ายเงินปกติจะดำเนินการภายในไม่เกิน 3×24 ชั่วโมงทำการ หลังจากตัวเลือก A (Event PIC ยืนยันการเข้างานโดยไม่มีเหตุขัดข้อง) หรือตัวเลือก B (ครบ 48 ชั่วโมงหลังจบงานโดยไม่มีข้อพิพาท) หากมีสถานะ DISPUTED ยอดเงินจะถูกระงับระหว่างเก็บหลักฐาน (สูงสุด 5×24 ชั่วโมงทำการ) และตรวจสอบโดยเจ้าหน้าที่ Maker-Checker (7–14 วันทำการ)' },
        { q: 'ผู้ขายจำเป็นต้องส่งมอบบัตรประชาชนตัวจริงหรือไม่?', a: 'หากผู้จัดงานกำหนดให้ใช้หนังสือมอบอำนาจในการแลกสายรัดข้อมือ ผู้ขายจะส่งเฉพาะเอกสารมอบอำนาจที่เข้ารหัสอย่างปลอดภัยผ่านระบบเท่านั้น' }
      ]
    }
  },
  ticketVerification: {
    id: {
      title: 'Standar Verifikasi Tiket Konser & Event | Tikum',
      description: 'Pelajari standar verifikasi tiket di Tikum: validasi barcode digital, penukaran wristband gelang RFID fisik, surat kuasa resmi, dan pendampingan Event PIC di lokasi.',
      h1: 'Standar & Protokol Verifikasi Tiket',
      subtitle: 'Pemeriksaan berlapis untuk memastikan setiap tiket sah dan diterima di pintu gerbang venue.',
      breadcrumb: 'Verifikasi Tiket',
      cards: [
        { color: '#38bdf8', icon: 'fa-fingerprint', title: 'Protokol Barcode & E-Ticket Digital', body: 'Sistem mencatat identitas unik file e-voucher (PDF / gambar QR) dan memverifikasi kesesuaian kategori tiket, nomor kursi, dan tanggal event dengan database canonical Tikum.' },
        { color: '#a855f7', icon: 'fa-id-card', title: 'Penukaran Wristband & Surat Kuasa Fisik', body: 'Untuk konser yang mewajibkan penukaran gelang fisik RFID (seperti di GBK atau JIExpo), Tikum memfasilitasi kelengkapan template surat kuasa resmi bermeterai dan fotokopi KTP terenkripsi.' },
        { color: '#10b981', icon: 'fa-users-viewfinder', title: 'Verifikasi Lapangan Bersama Event PIC', body: 'Event PIC Tikum bersiaga di titik kumpul sekitar gate venue untuk mendampingi pembeli dalam proses scanning turnstile resmi.' }
      ],
      faqs: [
        { q: 'Bagaimana jika nama di tiket berbeda dengan nama pembeli baru?', a: 'Tikum memastikan jenis tiket mendukung transfer pihak ketiga atau dilengkapi surat kuasa resmi bermeterai sesuai ketentuan promotor.' }
      ]
    },
    en: {
      title: 'Ticket Verification Standards & Protocols | Tikum',
      description: 'Learn Tikum ticket verification standards: digital barcode validation, physical RFID wristband redemption, power of attorney templates, and on-site Event PIC assistance.',
      h1: 'Ticket Verification Standards & Gate Protocols',
      subtitle: 'Multi-layer verification ensuring ticket validity and authorized gate admission.',
      breadcrumb: 'Ticket Verification',
      cards: [
        { color: '#38bdf8', icon: 'fa-fingerprint', title: 'Digital Barcode & E-Ticket Protocol', body: 'The platform registers unique identifier hashes of e-voucher files (PDF / QR code) and validates ticket category, seat number, and event dates against canonical event records.' },
        { color: '#a855f7', icon: 'fa-id-card', title: 'Physical Wristband Redemption & Power of Attorney', body: 'For events requiring physical RFID wristband exchanges (e.g. GBK or JIExpo), Tikum provides standardized stamped power-of-attorney documents and encrypted ID documentation.' },
        { color: '#10b981', icon: 'fa-users-viewfinder', title: 'On-Site Ground Verification with Event PIC', body: 'Tikum Event PICs stand by at designated meeting points near venue gates to assist buyers during official turnstile admission.' }
      ],
      faqs: [
        { q: 'What if the original ticket name differs from the new buyer?', a: 'Tikum verifies whether ticket terms allow third-party entry or provides compliant authorization letters conforming to organizer rules.' }
      ]
    },
    ms: {
      title: 'Piawaian & Protokol Pengesahan Tiket | Tikum',
      description: 'Ketahui piawaian pengesahan tiket Tikum: pengesahan kod bar digital, penebusan gelang tangan RFID fizikal, surat kuasa rasmi dan bantuan Event PIC di lokasi.',
      h1: 'Piawaian & Protokol Pengesahan Tiket',
      subtitle: 'Pemeriksaan berbilang lapisan bagi memastikan kesahihan tiket dan kemasukan pintu acara yang teratur.',
      breadcrumb: 'Pengesahan Tiket',
      cards: [
        { color: '#38bdf8', icon: 'fa-fingerprint', title: 'Protokol Kod Bar & E-Tiket Digital', body: 'Sistem merekodkan cincangan identiti unik fail e-baucar (PDF / QR) dan mengesahkan kategori tiket, nombor tempat duduk serta tarikh acara.' },
        { color: '#a855f7', icon: 'fa-id-card', title: 'Penukaran Gelang Tangan & Surat Kuasa Fizikal', body: 'Bagi acara yang memerlukan pertukaran gelang RFID fizikal, Tikum menyediakan templat surat kuasa rasmi dan dokumen identiti disulitkan.' },
        { color: '#10b981', icon: 'fa-users-viewfinder', title: 'Pengesahan Lapangan Bersama Event PIC', body: 'Event PIC Tikum bersedia di titik pertemuan berhampiran pintu lokasi bagi membantu pembeli semasa imbasan pintu masuk rasmi.' }
      ],
      faqs: [
        { q: 'Bagaimana jika nama pada tiket berbeza dengan nama pembeli baharu?', a: 'Tikum mengesahkan sama ada terma tiket membenarkan kemasukan pihak ketiga atau menyediakan surat kuasa patuh peraturan penganjur.' }
      ]
    },
    tl: {
      title: 'Mga Pamantayan sa Beripikasyon ng Tiket | Tikum',
      description: 'Alamin ang pamantayan ng Tikum sa beripikasyon ng tiket: digital barcode validation, pisikal na RFID wristband pickup, authorization letter, at tulong ng Event PIC.',
      h1: 'Mga Pamantayan at Protokol sa Beripikasyon ng Tiket',
      subtitle: 'Maraming antas ng pagsusuri upang matiyak ang bisa ng tiket sa gate ng venue.',
      breadcrumb: 'Beripikasyon ng Tiket',
      cards: [
        { color: '#38bdf8', icon: 'fa-fingerprint', title: 'Digital Barcode at E-Ticket Protocol', body: 'Itinatala ng sistema ang natatanging hash ng mga e-voucher file at bini-beripika ang kategorya, upuan, at petsa ng kaganapan.' },
        { color: '#a855f7', icon: 'fa-id-card', title: 'Pagkuha ng Wristband at Power of Attorney', body: 'Para sa mga kaganapang nangangailangan ng pisikal na RFID wristband, nagbibigay ang Tikum ng pamantayang authorization letter at naka-encrypt na dokumentasyon.' },
        { color: '#10b981', icon: 'fa-users-viewfinder', title: 'Beripikasyon sa Venue kasama ang Event PIC', body: 'Nakaantabay ang mga Event PIC ng Tikum sa mga meeting point malapit sa gate upang tulungan ang mga mamimili sa pag-scan sa turnstile.' }
      ],
      faqs: [
        { q: 'Paano kung iba ang pangalan sa tiket kumpara sa bagong mamimili?', a: 'Bini-beripika ng Tikum kung pinapayagan ng tiket ang third-party entry o nagbibigay ng wastong authorization letter alinsunod sa patakaran ng organizer.' }
      ]
    },
    th: {
      title: 'มาตรฐานและขั้นตอนการตรวจสอบบัตร | Tikum',
      description: 'ศึกษามาตรฐานการตรวจสอบบัตรของ Tikum: การตรวจบาร์โค้ดดิจิทัล การแลกสายรัดข้อมือ RFID จริง หนังสือมอบอำนาจ และบริการ Event PIC หน้างาน',
      h1: 'มาตรฐานและขั้นตอนการตรวจสอบบัตร',
      subtitle: 'การตรวจสอบหลายขั้นตอนเพื่อความถูกต้องของบัตรและการผ่านประตูสถานที่จัดงานอย่างราบรื่น',
      breadcrumb: 'การตรวจสอบบัตร',
      cards: [
        { color: '#38bdf8', icon: 'fa-fingerprint', title: 'โปรโตคอลตรวจสอบบาร์โค้ดและ E-Ticket ดิจิทัล', body: 'ระบบบันทึกรหัสแฮชเฉพาะของไฟล์ e-voucher (PDF / QR) และตรวจสอบประเภทบัตร เลขที่นั่ง รวมถึงวันจัดงานให้ตรงกับฐานข้อมูลทางการ' },
        { color: '#a855f7', icon: 'fa-id-card', title: 'การแลกสายรัดข้อมือและหนังสือมอบอำนาจ', body: 'สำหรับงานที่ต้องแลกสายรัดข้อมือ RFID จริง Tikum จัดเตรียมแบบฟอร์มหนังสือมอบอำนาจมาตรฐานและระบบจัดเก็บสำเนาเอกสารที่เข้ารหัสปลอดภัย' },
        { color: '#10b981', icon: 'fa-users-viewfinder', title: 'การตรวจสอบหน้างานร่วมกับเจ้าหน้าที่ Event PIC', body: 'เจ้าหน้าที่ Event PIC ของ Tikum ประจำจุดนัดพบใกล้ประตูทางเข้าเพื่อช่วยเหลือผู้ซื้อระหว่างขั้นตอนการสแกนบัตรเข้างาน' }
      ],
      faqs: [
        { q: 'หากชื่อบนบัตรไม่ตรงกับชื่อผู้ซื้อรายใหม่ต้องทำอย่างไร?', a: 'Tikum ตรวจสอบเงื่อนไขของผู้จัดงานว่าอนุญาตให้โอนสิทธิ์หรือไม่ หรือจัดเตรียมหนังสือมอบอำนาจตามระเบียบของผู้จัดงาน' }
      ]
    }
  },
  escrow: {
    id: {
      title: 'Perlindungan Transaksi Mitra Pembayaran Berizin BI | Tikum',
      description: 'Pelajari tata kelola perlindungan transaksi TIKUM melalui mitra pembayaran berizin BI dan verifikasi di loket penukaran sampai wristband di tangan.',
      h1: 'Perlindungan Transaksi & Verifikasi Loket Penukaran',
      subtitle: 'Dana terlindungi melalui mitra pembayaran berizin BI sampai proses verifikasi di loket penukaran selesai. Keputusan resmi masuk venue tetap berada di tangan promotor/penyelenggara.',
      breadcrumb: 'Perlindungan Transaksi',
      cards: [
        { color: '#38bdf8', icon: 'fa-vault', title: 'Perlindungan Transaksi Melalui Mitra Pembayaran Berizin BI', body: 'TIKUM bukan lembaga perbankan atau penyedia jasa escrow berizin tersendiri. Pembayaran pembeli wajib berstatus PAYMENT_CONFIRMED di sistem mitra pembayaran berizin BI sebelum serah terima dimulai (0% COD). Dana tidak langsung diteruskan ke penjual sebelum verifikasi serah terima selesai.' },
        { color: '#10b981', icon: 'fa-lock', title: 'Verifikasi di Loket Penukaran (Redemption-Window Lock)', body: 'Untuk event Kuning-Loket di Jabodetabek & Bandung, PIC TIKUM mendampingi penjual & pembeli langsung di loket penukaran resmi (H-2/H-1/pagi hari H) sampai wristband fisik diterima pembeli. Scan KTP penjual tidak dibagikan ke pembeli (UU PDP), dan screenshot QR tidak pernah diterima sebagai bukti valid.' }
      ],
      faqs: [
        { q: 'Apakah Tikum merupakan lembaga perbankan atau escrow berizin?', a: 'Bukan. Tikum (CV Surya Cipta Mandiri) adalah platform marketplace teknologi. Perlindungan transaksi diproses melalui mitra pembayaran berizin BI.' },
        { q: 'Apakah penjual bisa meminta transfer langsung atau COD di luar platform?', a: 'Tidak. Pembayaran wajib terkonfirmasi di sistem mitra pembayaran berizin BI sebelum serah terima di loket dimulai.' }
      ]
    },
    en: {
      title: 'Tikum Platform-Held Governance — Transparent Fund Holding | Tikum',
      description: 'Understand Tikum platform-held safeguards: transactions remain protected until ticket admission terms are verified.',
      h1: 'Platform-Held Custody: Secure Governance',
      subtitle: 'A platform-held protection model ensuring your transactions stay protected through ticket delivery.',
      breadcrumb: 'Platform Holding',
      cards: [
        { color: '#38bdf8', icon: 'fa-vault', title: 'Platform-Held Transaction Governance', body: 'Tikum enforces a platform-held transaction structure. When a buyer pays, disbursement to the seller is held administratively until ticket verification conditions are met. Tikum is not a banking institution or independent licensed escrow agent.' },
        { color: '#10b981', icon: 'fa-lock', title: 'Fraud Deterrence by Design', body: 'This mechanism removes malicious resale incentives: sellers cannot receive payouts on invalid or duplicate tickets, protecting buyers through structured dispute evidence protocols.' }
      ],
      faqs: [
        { q: 'Is Tikum a licensed banking or escrow company?', a: 'No. Tikum is a technology marketplace platform. Protection mechanisms operate under administrative platform-held transaction governance.' },
        { q: 'Can sellers demand direct off-platform transfers?', a: 'No. All purchases must proceed through authorized platform checkouts to maintain dispute protection.' }
      ]
    },
    ms: {
      title: 'Tadbir Urus Pegangan Platform Tikum — Kawalan Dana Telus | Tikum',
      description: 'Fahami perlindungan pegangan platform Tikum: transaksi kekal dilindungi sehingga syarat kemasukan tiket disahkan.',
      h1: 'Tadbir Urus Pegangan Platform: Perlindungan Transaksi',
      subtitle: 'Model perlindungan pegangan platform untuk memastikan transaksi anda kekal selamat sepanjang proses serahan tiket.',
      breadcrumb: 'Pegangan Dana',
      cards: [
        { color: '#38bdf8', icon: 'fa-vault', title: 'Tadbir Urus Transaksi Pegangan Platform', body: 'Tikum melaksanakan struktur transaksi pegangan platform. Apabila pembeli membayar, pelepasan dana kepada penjual ditahan secara pentadbiran sehingga syarat pengesahan tiket dipenuhi. Tikum bukan institusi perbankan.' },
        { color: '#10b981', icon: 'fa-lock', title: 'Pencegahan Penipuan Berstruktur', body: 'Mekanisme ini menghapuskan insentif jualan tiket palsu kerana penjual tidak boleh menerima bayaran bagi tiket yang tidak sah atau pendua.' }
      ],
      faqs: [
        { q: 'Adakah Tikum syarikat perbankan atau escrow berlesen?', a: 'Tidak. Tikum ialah platform pasaran teknologi dengan mekanisme perlindungan transaksi di bawah kawalan pentadbiran dalaman platform.' },
        { q: 'Bolehkah penjual meminta pindahan terus di luar platform?', a: 'Tidak. Semua pembelian mesti melalui aliran rasmi platform agar hak perlindungan pertikaian kekal sah.' }
      ]
    },
    tl: {
      title: 'Pamamahala ng Platform-Held Holding ng Tikum | Tikum',
      description: 'Unawain ang proteksyon ng Tikum: nananatiling protektado ang transaksyon hanggang sa beripikasyon ng pagpasok ng tiket.',
      h1: 'Platform-Held Custody: Ligtas na Pamamahala',
      subtitle: 'Modelong proteksyon na nakatago sa platform upang mapanatiling ligtas ang transaksyon hanggang maihatid ang tiket.',
      breadcrumb: 'Platform Holding',
      cards: [
        { color: '#38bdf8', icon: 'fa-vault', title: 'Pamamahala ng Transaksyon na Hawak ng Platform', body: 'Ipinatutupad ng Tikum ang platform-held transaction structure. Kapag nagbayad ang mamimili, ang payout sa nagbebenta ay administratibong pinipigil hanggang matupad ang beripikasyon. Ang Tikum ay hindi isang bangko.' },
        { color: '#10b981', icon: 'fa-lock', title: 'Pagpigil sa Panloloko sa Disenyo', body: 'Inaalis ng mekanismong ito ang insentibo sa mga pekeng tiket dahil hindi makakatanggap ng bayad ang nagbebenta para sa hindi wastong tiket.' }
      ],
      faqs: [
        { q: 'Ang Tikum ba ay isang lisensyadong bangko?', a: 'Hindi. Ang Tikum ay isang technology marketplace platform na may administratibong platform-held protection controls.' },
        { q: 'Maaari bang humiling ang nagbebenta ng direktang bayad sa labas ng platform?', a: 'Hindi. Lahat ng pagbili ay dapat dumaan sa opisyal na checkout upang mapanatili ang proteksyon sa alitan.' }
      ]
    },
    th: {
      title: 'การกำกับดูแลระบบพักเงินของแพลตฟอร์ม Tikum | Tikum',
      description: 'ทำความเข้าใจระบบพักเงินคุ้มครองธุรกรรมของ Tikum: เงินชำระจะได้รับการปกป้องจนกว่าการตรวจสอบบัตรจะเสร็จสมบูรณ์',
      h1: 'ระบบพักเงินภายใต้การดูแลของแพลตฟอร์ม',
      subtitle: 'รูปแบบการกำกับดูแลธุรกรรมที่ช่วยคุ้มครองเงินชำระตลอดขั้นตอนการส่งมอบและตรวจสอบบัตร',
      breadcrumb: 'ระบบพักเงินแพลตฟอร์ม',
      cards: [
        { color: '#38bdf8', icon: 'fa-vault', title: 'การกำกับดูแลธุรกรรมแบบ Platform-Held', body: 'Tikum ใช้โครงสร้างการพักเงินภายใต้การดูแลของแพลตฟอร์ม เมื่อผู้ซื้อชำระเงิน เงินส่วนของผู้ขายจะถูกพักไว้ในระบบบัญชีภายในจนกว่าเงื่อนไขการตรวจสอบบัตรจะครบถ้วน ทั้งนี้ Tikum ไม่ใช่สถาบันธนาคาร' },
        { color: '#10b981', icon: 'fa-lock', title: 'การป้องกันการทุจริตเชิงระบบ', body: 'กลไกนี้ช่วยตัดช่องว่างของการขายบัตรปลอม เนื่องจากผู้ขายไม่สามารถรับเงินจากบัตรที่ซ้ำหรือไม่ถูกต้องได้' }
      ],
      faqs: [
        { q: 'Tikum เป็นธนาคารหรือผู้ให้บริการเอสโครว์ที่มีใบอนุญาตธนาคารหรือไม่?', a: 'ไม่ใช่ Tikum เป็นแพลตฟอร์มตลาดซื้อขายออนไลน์ที่ใช้ระบบบัญชีควบคุมการพักเงินภายในแพลตฟอร์ม' },
        { q: 'ผู้ขายสามารถขอให้โอนเงินนอกแพลตฟอร์มโดยตรงได้หรือไม่?', a: 'ไม่ได้ ธุรกรรมทั้งหมดต้องดำเนินการผ่านหน้าชำระเงินทางการของแพลตฟอร์มเพื่อรักษาสิทธิ์การคุ้มครองข้อพิพาท' }
      ]
    }
  },
  disputes: {
    id: {
      title: 'Pusat Resolusi Sengketa (Dispute Resolution) & Bukti Tiket | Tikum',
      description: 'Prosedur pengajuan dispute dan investigasi tiket bermasalah di Tikum: bukti verifikasi turnstile, penahanan dana platform-held, dan garansi pengembalian dana.',
      h1: 'Prosedur Resolusi Sengketa (Dispute)',
      subtitle: 'Mekanisme netral berbasis bukti untuk menyelesaikan kendala tiket dan mengembalikan dana pembeli.',
      breadcrumb: 'Resolusi Sengketa',
      cards: [
        { color: '#ef4444', border: '#ef4444', icon: 'fa-triangle-exclamation', title: 'Kapan Dispute Dapat Diajukan?', body: 'Dispute dapat dibuka jika:<br>&bull; Barcode tiket ditolak turnstile dengan notifikasi "already used" / duplikat.<br>&bull; Kategori tiket tidak sesuai dengan apa yang dibeli.<br>&bull; Penjual tidak menyerahkan dokumen tiket sesuai batas waktu kesepakatan.' },
        { color: '#38bdf8', icon: 'fa-camera', title: 'Bukti yang Diperlukan (Evidence Bundle)', body: 'Pembeli wajib melampirkan foto/video layar scanner turnstile, slip penolakan gatekeeper, atau laporan berita acara bersama Event PIC Tikum di lokasi.' },
        { color: '#10b981', icon: 'fa-scale-balanced', title: 'Pembekuan Dana, Investigasi & Keputusan', body: 'Begitu laporan dibuka, status menjadi DISPUTED dan pencairan otomatis dibekukan melewati 3×24 jam hari kerja. Pengumpulan bukti maksimal 5×24 jam kerja, dilanjutkan investigasi & keputusan manusia Maker-Checker (bukan mesin; PIC bertugas & penjual dilarang memutus sengketa miliknya) maksimal 7–14 hari kerja sejak bukti lengkap. Klaim sah menerima refund penuh/parsial melalui jalur resmi DOKU; klaim ditolak melepas dana maksimal 3×24 jam hari kerja.' }
      ],
      faqs: [
        { q: 'Berapa lama proses penyelesaian dispute berlangsung?', a: 'Pengumpulan bukti maksimal 5×24 jam kerja, diikuti investigasi manusia Maker-Checker maksimal 7–14 hari kerja sejak bukti lengkap. Selama status DISPUTED, pencairan dana dibekukan melewati batas normal 3×24 jam hari kerja.' }
      ]
    },
    en: {
      title: 'Dispute Resolution Center & Gate Evidence Standards | Tikum',
      description: 'Official dispute procedures and ticket investigation at Tikum: turnstile validation evidence, platform-held protection, and full refund protocol.',
      h1: 'Dispute Resolution Procedures',
      subtitle: 'An evidence-based neutral mechanism to resolve ticket access issues and refund buyer funds.',
      breadcrumb: 'Dispute Resolution',
      cards: [
        { color: '#ef4444', border: '#ef4444', icon: 'fa-triangle-exclamation', title: 'When Can a Dispute Be Opened?', body: 'A dispute can be initiated if:<br>&bull; The ticket barcode is rejected at the turnstile as "already scanned" or duplicate.<br>&bull; The ticket category differs from the purchased listing.<br>&bull; The seller fails to deliver required ticket credentials before the agreed deadline.' },
        { color: '#38bdf8', icon: 'fa-camera', title: 'Required Evidence Bundle', body: 'Buyers provide scanner error photos or videos, turnstile operator rejection slips, or an incident record with the on-site Tikum Event PIC.' },
        { color: '#10b981', icon: 'fa-scale-balanced', title: 'Payout Freeze, Investigation & Decision', body: 'Once opened, status becomes DISPUTED and payout is frozen past the normal 3×24 business-hour SLA. Evidence collection runs up to 5×24 business hours, followed by human Maker-Checker review (never automated; assigned PIC and seller cannot decide their own dispute) within 7–14 business days of complete evidence. Valid claims receive full/partial refund via official DOKU rails; rejected claims release payout within 3×24 business hours.' }
      ],
      faqs: [
        { q: 'How long does dispute investigation take?', a: 'Evidence collection takes up to 5×24 business hours, followed by human Maker-Checker investigation within 7–14 business days from complete evidence. Payout stays frozen while DISPUTED.' }
      ]
    },
    ms: {
      title: 'Pusat Penyelesaian Pertikaian & Piawaian Bukti | Tikum',
      description: 'Prosedur pertikaian rasmi dan siasatan tiket di Tikum: bukti pengimbas pintu masuk, pegangan platform dan bayaran balik penuh.',
      h1: 'Prosedur Penyelesaian Pertikaian',
      subtitle: 'Mekanisme neutral berasaskan bukti untuk menyelesaikan isu kemasukan tiket dan memulangkan dana pembeli.',
      breadcrumb: 'Penyelesaian Pertikaian',
      cards: [
        { color: '#ef4444', border: '#ef4444', icon: 'fa-triangle-exclamation', title: 'Bilakah Pertikaian Boleh Dibuka?', body: 'Pertikaian boleh dimulakan jika:<br>&bull; Kod bar tiket ditolak di pintu masuk sebagai pendua.<br>&bull; Kategori tiket berbeza daripada penyenaraian yang dibeli.<br>&bull; Penjual gagal menghantar dokumen tiket sebelum tarikh akhir.' },
        { color: '#38bdf8', icon: 'fa-camera', title: 'Himpunan Bukti Diperlukan', body: 'Pembeli melampirkan foto atau video ralat pengimbas, slip penolakan pintu masuk, atau laporan insiden bersama Event PIC Tikum.' },
        { color: '#10b981', icon: 'fa-scale-balanced', title: 'Pembekuan, Siasatan & Keputusan', body: 'Apabila dibuka, status menjadi DISPUTED dan pembayaran dibekukan melepasi 3×24 jam hari bekerja. Pengumpulan bukti maks. 5×24 jam bekerja diikuti siasatan manusia Maker-Checker 7–14 hari bekerja. Tuntutan sah dibayar balik melalui saluran rasmi DOKU; tuntutan ditolak melepaskan bayaran dalam 3×24 jam hari bekerja.' }
      ],
      faqs: [
        { q: 'Berapa lamakah siasatan pertikaian mengambil masa?', a: 'Pengumpulan bukti maks. 5×24 jam bekerja dan siasatan manusia Maker-Checker 7–14 hari bekerja selepas bukti lengkap.' }
      ]
    },
    tl: {
      title: 'Sentro ng Pagresolba ng Alitan at Pamantayan ng Ebidensya | Tikum',
      description: 'Mga opisyal na pamamaraan ng alitan at imbestigasyon sa tiket sa Tikum.',
      h1: 'Mga Pamamaraan sa Pagresolba ng Alitan',
      subtitle: 'Isang neutral na mekanismong nakabatay sa ebidensya upang lutasin ang mga isyu sa tiket at ibalik ang pondo ng mamimili.',
      breadcrumb: 'Pagresolba ng Alitan',
      cards: [
        { color: '#ef4444', border: '#ef4444', icon: 'fa-triangle-exclamation', title: 'Kailan Maaaring Magbukas ng Alitan?', body: 'Maaaring magbukas ng alitan kung:<br>&bull; Tinanggihan ang barcode sa turnstile bilang nagamit na o doble.<br>&bull; Iba ang kategorya ng tiket kumpara sa biniling listing.<br>&bull; Nabigo ang nagbebenta na ihatid ang tiket sa takdang oras.' },
        { color: '#38bdf8', icon: 'fa-camera', title: 'Kinakailangang Bundle ng Ebidensya', body: 'Magbibigay ang mamimili ng larawan o video ng error sa scanner, rejection slip, o ulat ng insidente kasama ang Event PIC.' },
        { color: '#10b981', icon: 'fa-scale-balanced', title: 'Pag-freeze, Imbestigasyon at Desisyon', body: 'Kapag nabuksan, nagiging DISPUTED ang status at naka-freeze ang payout lampas sa 3×24 oras ng trabaho. Hanggang 5×24 oras ng trabaho para sa ebidensya at 7–14 araw ng trabaho para sa human Maker-Checker review. Full/partial refund sa opisyal na DOKU rail kung balido, o release sa loob ng 3×24 oras ng trabaho kung tanggi.' }
      ],
      faqs: [
        { q: 'Gaano katagal ang imbestigasyon ng alitan?', a: 'Hanggang 5×24 oras ng trabaho para sa ebidensya at 7–14 araw ng trabaho para sa human Maker-Checker review.' }
      ]
    },
    th: {
      title: 'ศูนย์ระงับข้อพิพาทและมาตรฐานหลักฐาน | Tikum',
      description: 'ขั้นตอนการยื่นข้อพิพาทและการตรวจสอบปัญหาบัตรบน Tikum พร้อมระบบคุ้มครองการคืนเงิน',
      h1: 'ขั้นตอนการระงับข้อพิพาท (Dispute Resolution)',
      subtitle: 'กลไกที่เป็นกลางโดยอ้างอิงจากหลักฐานจริงเพื่อแก้ไขปัญหาการเข้างานและคืนเงินให้ผู้ซื้อ',
      breadcrumb: 'การระงับข้อพิพาท',
      cards: [
        { color: '#ef4444', border: '#ef4444', icon: 'fa-triangle-exclamation', title: 'สามารถเปิดข้อพิพาทได้เมื่อใด?', body: 'สามารถเปิดข้อพิพาทได้เมื่อ:<br>&bull; บาร์โค้ดบัตรถูกเครื่องสแกนที่ประตูปฏิเสธว่าถูกใช้งานแล้วหรือซ้ำ<br>&bull; ประเภทบัตรไม่ตรงกับรายการที่สั่งซื้อ<br>&bull; ผู้ขายไม่ส่งมอบเอกสารบัตรภายในเวลาที่ตกลงกัน' },
        { color: '#38bdf8', icon: 'fa-camera', title: 'ชุดหลักฐานที่ต้องใช้ (Evidence Bundle)', body: 'ผู้ซื้อแนบภาพถ่ายหรือวิดีโอหน้าจอเครื่องสแกน ใบยืนยันการปฏิเสธจากเจ้าหน้าที่ประตู หรือบันทึกเหตุการณ์ร่วมกับ Event PIC หน้างาน' },
        { color: '#10b981', icon: 'fa-scale-balanced', title: 'การระงับยอดจ่าย การตรวจสอบ และคำตัดสิน', body: 'เมื่อเปิดข้อพิพาท สถานะจะเปลี่ยนเป็น DISPUTED และระงับการจ่ายเงินเกินกำหนดปกติ 3×24 ชั่วโมงทำการ เก็บหลักฐานสูงสุด 5×24 ชั่วโมงทำการ ตามด้วยการตรวจสอบโดยเจ้าหน้าที่ Maker-Checker (ไม่ใช่ระบบอัตโนมัติ) ภายใน 7–14 วันทำการ หากอนุมัติจะคืนเงินผ่านช่องทาง DOKU อย่างเป็นทางการ หรือปล่อยยอดภายใน 3×24 ชั่วโมงทำการหากถูกปฏิเสธ' }
      ],
      faqs: [
        { q: 'การตรวจสอบข้อพิพาทใช้เวลานานเท่าใด?', a: 'เก็บหลักฐานสูงสุด 5×24 ชั่วโมงทำการ และตรวจสอบโดยเจ้าหน้าที่ Maker-Checker ภายใน 7–14 วันทำการหลังหลักฐานครบถ้วน' }
      ]
    }
  },
  about: {
    id: {
      title: 'Tentang TIKUM — Marketplace Tiket Sekunder | CV SURYA CIPTA MANDIRI',
      description: 'Pelajari tentang TIKUM, marketplace tiket sekunder terverifikasi yang dioperasikan oleh CV SURYA CIPTA MANDIRI di Indonesia.',
      h1: 'Tentang TIKUM & CV SURYA CIPTA MANDIRI',
      subtitle: 'Membangun ekosistem tiket sekunder terverifikasi di Indonesia dengan transparansi, perlindungan transaksi, dan pendampingan di venue.',
      breadcrumb: 'Tentang Kami',
      entityBadge: 'Identitas Badan Usaha Resmi',
      operatedBy: 'TIKUM — Dioperasikan oleh CV SURYA CIPTA MANDIRI',
      heading: 'Tentang TIKUM & CV SURYA CIPTA MANDIRI',
      body: '<strong>TIKUM</strong> (tikum.app) adalah marketplace tiket sekunder terverifikasi di Indonesia yang dioperasikan di bawah naungan <strong>CV SURYA CIPTA MANDIRI</strong>. TIKUM hadir untuk mengatasi maraknya penipuan tiket konser dan festival di media sosial dengan menyediakan ekosistem jual-beli tiket yang aman, transparan, dan terlindungi.',
      addressLabel: 'Badan Hukum & Alamat Terdaftar:',
      contactLabel: 'Kontak Resmi & Jam Layanan:',
      hours: 'Jam Layanan: Senin – Minggu: 09:00 – 21:00 WIB',
      disclaimerTitle: 'Batasan Otoritas & Independensi Platform',
      disclaimerBody: 'TIKUM merupakan platform marketplace tiket sekunder pihak ketiga yang independen. Kecuali dinyatakan secara tertulis melalui kemitraan resmi, TIKUM <strong>bukan</strong> merupakan agen penjual tiket resmi primer (primary ticketing agent), promotor, atau penyelenggara acara. Kami memfasilitasi transaksi aman antar penggemar yang berhalangan hadir agar tiket dapat dimanfaatkan secara sah.',
      pillars: [
        { color: '#38bdf8', icon: 'fa-shield-check', title: 'Verifikasi Bukti Tiket', body: 'Setiap pendaftaran tiket wajib menyertakan bukti pembelian e-voucher sah dan barcode unik. Pendaftaran duplikat dicegah otomatis oleh sistem.' },
        { color: '#10b981', icon: 'fa-lock', title: 'Penahanan Dana Bersyarat', body: 'Dana pembayaran pembeli diamankan di rekening penampungan dan baru dicairkan ke penjual setelah tiket berhasil dipakai tanpa sengketa.' },
        { color: '#818cf8', icon: 'fa-people-arrows', title: 'Tim Event PIC di Venue', body: 'Untuk event besar terkonfirmasi, staf operasional Event PIC hadir di gerbang venue untuk membantu verifikasi fisik dan berita acara turnstile.' }
      ],
      faqs: [
        { q: 'Apa hubungan antara TIKUM dan CV SURYA CIPTA MANDIRI?', a: 'TIKUM adalah merek dagang dan platform marketplace konsumen yang dimiliki dan dioperasikan resmi oleh CV SURYA CIPTA MANDIRI.' },
        { q: 'Apakah TIKUM merupakan promotor atau ticketing resmi acara?', a: 'TIKUM beroperasi sebagai marketplace sekunder independen untuk memfasilitasi transaksi jual-beli antar penggemar secara aman, dan bukan merupakan promotor atau agen primer acara kecuali dicantumkan secara khusus.' }
      ]
    },
    en: {
      title: 'About TIKUM — Secondary Ticket Marketplace | CV SURYA CIPTA MANDIRI',
      description: 'Learn about TIKUM, the verified secondary ticket marketplace operated by CV SURYA CIPTA MANDIRI in Indonesia.',
      h1: 'About TIKUM & CV SURYA CIPTA MANDIRI',
      subtitle: 'Pioneering transparent secondary ticketing infrastructure with verified authenticity and on-site support.',
      breadcrumb: 'About Us',
      entityBadge: 'Official Business Identity',
      operatedBy: 'TIKUM — Operated by CV SURYA CIPTA MANDIRI',
      heading: 'About TIKUM & CV SURYA CIPTA MANDIRI',
      body: '<strong>TIKUM</strong> (tikum.app) is a verified secondary ticket marketplace designed and operated by <strong>CV SURYA CIPTA MANDIRI</strong>. We provide fan-to-fan ticket resale infrastructure across Indonesia with ticket verification, platform-held transaction protection, and dedicated on-site venue assistance.',
      addressLabel: 'Registered Legal Entity:',
      contactLabel: 'Official Contact & Support:',
      hours: 'Operating Hours: Monday – Sunday: 09:00 – 21:00 WIB',
      disclaimerTitle: 'Platform Role & Independence Disclaimer',
      disclaimerBody: 'TIKUM is an independent secondary ticket marketplace. Unless explicitly verified and documented otherwise, TIKUM is <strong>not</strong> the primary ticketing issuer, event organizer, or promoter. We provide a safe, mediated marketplace for ticket holders who can no longer attend an event to resell their genuine tickets to other fans.',
      pillars: [
        { color: '#38bdf8', icon: 'fa-shield-check', title: 'Ticket Verification', body: 'Every listing requires genuine proof of purchase and a unique barcode identifier. Duplicate ticket postings are systematically rejected.' },
        { color: '#10b981', icon: 'fa-lock', title: 'Platform-Held Protection', body: 'Buyer payments are securely held by the platform and only disbursed to the seller after the event entry is completed without dispute.' },
        { color: '#818cf8', icon: 'fa-people-arrows', title: 'Event PIC On-Site', body: 'For select major events, dedicated Event PIC staff are on-site at venue gates to facilitate wristband redemptions and dispute evidence logging.' }
      ],
      faqs: [
        { q: 'What is the relationship between TIKUM and CV SURYA CIPTA MANDIRI?', a: 'TIKUM is the official consumer-facing marketplace brand operated by CV SURYA CIPTA MANDIRI.' },
        { q: 'Is TIKUM an official ticketing partner of the events?', a: 'TIKUM operates as an independent secondary marketplace facilitating fan-to-fan resales. We are not the primary promoter unless explicitly designated.' }
      ]
    },
    ms: {
      title: 'Tentang TIKUM — Pasaran Tiket Sekunder | CV SURYA CIPTA MANDIRI',
      description: 'Ketahui tentang TIKUM, pasaran tiket sekunder terbukti yang dikendalikan oleh CV SURYA CIPTA MANDIRI di Indonesia.',
      h1: 'Tentang TIKUM & CV SURYA CIPTA MANDIRI',
      subtitle: 'Membina infrastruktur tiket sekunder yang telus dengan pengesahan keaslian dan sokongan di lokasi.',
      breadcrumb: 'Tentang Kami',
      entityBadge: 'Identiti Entiti Perniagaan Rasmi',
      operatedBy: 'TIKUM — Dikendalikan oleh CV SURYA CIPTA MANDIRI',
      heading: 'Tentang TIKUM & CV SURYA CIPTA MANDIRI',
      body: '<strong>TIKUM</strong> (tikum.app) ialah pasaran tiket sekunder terbukti yang dikendalikan oleh <strong>CV SURYA CIPTA MANDIRI</strong> bagi menyediakan transaksi jual-beli tiket antara peminat yang selamat, telus dan terlindung di Indonesia.',
      addressLabel: 'Entiti Undang-undang & Alamat Berdaftar:',
      contactLabel: 'Hubungan Rasmi & Sokongan:',
      hours: 'Waktu Operasi: Isnin – Ahad: 09:00 – 21:00 WIB',
      disclaimerTitle: 'Peranan Platform & Penafian Kebebasan',
      disclaimerBody: 'TIKUM ialah pasaran tiket sekunder pihak ketiga yang bebas dan <strong>bukan</strong> penerbit tiket utama atau penganjur acara melainkan dinyatakan sebaliknya melalui perkongsian rasmi.',
      pillars: [
        { color: '#38bdf8', icon: 'fa-shield-check', title: 'Pengesahan Tiket', body: 'Setiap penyenaraian memerlukan bukti pembelian asal dan pengecam kod bar unik bagi menghalang penduaan.' },
        { color: '#10b981', icon: 'fa-lock', title: 'Perlindungan Pegangan Platform', body: 'Pembayaran pembeli dipegang secara selamat oleh platform dan hanya dilepaskan selepas kemasukan acara selesai tanpa pertikaian.' },
        { color: '#818cf8', icon: 'fa-people-arrows', title: 'Event PIC di Lokasi', body: 'Untuk acara terpilih, petugas Event PIC hadir di pintu lokasi bagi membantu penebusan gelang dan catatan bukti.' }
      ],
      faqs: [
        { q: 'Apakah hubungan antara TIKUM dan CV SURYA CIPTA MANDIRI?', a: 'TIKUM ialah jenama pasaran pengguna rasmi yang dimiliki dan dikendalikan oleh CV SURYA CIPTA MANDIRI.' },
        { q: 'Adakah TIKUM rakan tiket rasmi acara?', a: 'TIKUM beroperasi sebagai pasaran sekunder bebas antara peminat, bukan penganjur utama melainkan ditetapkan secara khusus.' }
      ]
    },
    tl: {
      title: 'Tungkol sa TIKUM — Secondary Ticket Marketplace | CV SURYA CIPTA MANDIRI',
      description: 'Alamin ang tungkol sa TIKUM na pinamamahalaan ng CV SURYA CIPTA MANDIRI sa Indonesia.',
      h1: 'Tungkol sa TIKUM at CV SURYA CIPTA MANDIRI',
      subtitle: 'Nagtatayo ng malinaw na imprastraktura ng pangalawang tiket na may beripikasyon at suporta sa venue.',
      breadcrumb: 'Tungkol sa Amin',
      entityBadge: 'Opisyal na Pagkakakilanlan ng Negosyo',
      operatedBy: 'TIKUM — Pinamamahalaan ng CV SURYA CIPTA MANDIRI',
      heading: 'Tungkol sa TIKUM at CV SURYA CIPTA MANDIRI',
      body: 'Ang <strong>TIKUM</strong> (tikum.app) ay isang beripikadong secondary ticket marketplace na pinamamahalaan ng <strong>CV SURYA CIPTA MANDIRI</strong> upang magbigay ng ligtas at malinaw na bentahan ng tiket sa pagitan ng mga tagahanga.',
      addressLabel: 'Nakarehistrong Legal na Entidad:',
      contactLabel: 'Opisyal na Suporta at Pakikipag-ugnayan:',
      hours: 'Oras ng Operasyon: Lunes – Linggo: 09:00 – 21:00 WIB',
      disclaimerTitle: 'Papel ng Platform at Pagtatanggi ng Kalayaan',
      disclaimerBody: 'Ang TIKUM ay isang independiyenteng secondary marketplace at <strong>hindi</strong> pangunahing tagapaglabas ng tiket o promoter ng kaganapan maliban kung hayagang nakasaad.',
      pillars: [
        { color: '#38bdf8', icon: 'fa-shield-check', title: 'Beripikasyon ng Tiket', body: 'Ang bawat listing ay nangangailangan ng tunay na patunay ng pagbili at natatanging barcode upang maiwasan ang duplikasyon.' },
        { color: '#10b981', icon: 'fa-lock', title: 'Proteksyong Hawak ng Platform', body: 'Ang bayad ng mamimili ay ligtas na itinatago ng platform hanggang matapos ang pagpasok nang walang alitan.' },
        { color: '#818cf8', icon: 'fa-people-arrows', title: 'Event PIC sa Venue', body: 'Para sa mga piling malalaking kaganapan, may mga tauhan ng Event PIC sa gate upang tumulong sa pagkuha ng wristband at pagdodokumento.' }
      ],
      faqs: [
        { q: 'Ano ang ugnayan ng TIKUM at CV SURYA CIPTA MANDIRI?', a: 'Ang TIKUM ang opisyal na brand ng marketplace na pinamamahalaan ng CV SURYA CIPTA MANDIRI.' },
        { q: 'Opisyal na ticketing partner ba ang TIKUM?', a: 'Gumagana ang TIKUM bilang independiyenteng secondary marketplace para sa mga tagahanga at hindi pangunahing promoter.' }
      ]
    },
    th: {
      title: 'เกี่ยวกับ TIKUM — ตลาดซื้อขายบัตรมือสอง | CV SURYA CIPTA MANDIRI',
      description: 'ทำความรู้จักกับ TIKUM ตลาดซื้อขายบัตรมือสองที่ผ่านการตรวจสอบ ดำเนินการโดย CV SURYA CIPTA MANDIRI ในอินโดนีเซีย',
      h1: 'เกี่ยวกับ TIKUM และ CV SURYA CIPTA MANDIRI',
      subtitle: 'สร้างโครงสร้างพื้นฐานตลาดบัตรมือสองที่โปร่งใส ตรวจสอบได้ พร้อมทีมสนับสนุนหน้างาน',
      breadcrumb: 'เกี่ยวกับเรา',
      entityBadge: 'ข้อมูลนิติบุคคลอย่างเป็นทางการ',
      operatedBy: 'TIKUM — ดำเนินการโดย CV SURYA CIPTA MANDIRI',
      heading: 'เกี่ยวกับ TIKUM และ CV SURYA CIPTA MANDIRI',
      body: '<strong>TIKUM</strong> (tikum.app) คือตลาดซื้อขายบัตรอีเวนต์มือสองที่ผ่านการตรวจสอบ ซึ่งออกแบบและดำเนินการโดย <strong>CV SURYA CIPTA MANDIRI</strong> เพื่อแก้ไขปัญหาการโกงบัตรบนโซเชียลมีเดียด้วยระบบธุรกรรมที่ปลอดภัยและโปร่งใส',
      addressLabel: 'นิติบุคคลและที่อยู่จดทะเบียน:',
      contactLabel: 'ช่องทางติดต่อและฝ่ายสนับสนุนอย่างเป็นทางการ:',
      hours: 'เวลาทำการ: วันจันทร์ – วันอาทิตย์: 09:00 – 21:00 WIB',
      disclaimerTitle: 'บทบาทและความเป็นอิสระของแพลตฟอร์ม',
      disclaimerBody: 'TIKUM เป็นตลาดกลางซื้อขายบัตรมือสองอิสระ และ<strong>ไม่ใช่</strong>ผู้จำหน่ายบัตรหลัก (Primary Ticketing) หรือผู้จัดงานอีเวนต์ เว้นแต่จะระบุไว้เป็นลายลักษณ์อักษรอย่างเป็นทางการ',
      pillars: [
        { color: '#38bdf8', icon: 'fa-shield-check', title: 'การตรวจสอบหลักฐานบัตร', body: 'ทุกรายการต้องแนบหลักฐานการซื้อจริงและรหัสบาร์โค้ดเฉพาะ ระบบป้องกันการลงขายซ้ำโดยอัตโนมัติ' },
        { color: '#10b981', icon: 'fa-lock', title: 'การพักเงินอย่างมีเงื่อนไข', body: 'เงินชำระของผู้ซื้อจะถูกดูแลอย่างปลอดภัยและโอนให้ผู้ขายหลังจากการเข้างานเสร็จสมบูรณ์โดยไม่มีข้อพิพาท' },
        { color: '#818cf8', icon: 'fa-people-arrows', title: 'ทีม Event PIC ณ สถานที่จัดงาน', body: 'สำหรับอีเวนต์สำคัญที่ร่วมรายการ เจ้าหน้าที่ Event PIC จะประจำการที่ประตูทางเข้าเพื่อช่วยตรวจสอบและบันทึกหลักฐาน' }
      ],
      faqs: [
        { q: 'TIKUM และ CV SURYA CIPTA MANDIRI มีความเกี่ยวข้องกันอย่างไร?', a: 'TIKUM เป็นแบรนด์และแพลตฟอร์มตลาดซื้อขายบัตรสำหรับผู้บริโภคที่อยู่ภายใต้การดำเนินงานอย่างเป็นทางการของ CV SURYA CIPTA MANDIRI' },
        { q: 'TIKUM เป็นผู้จัดงานหรือตัวแทนจำหน่ายบัตรหลักหรือไม่?', a: 'ไม่ใช่ TIKUM ดำเนินงานในฐานะตลาดกลางซื้อขายบัตรมือสองอิสระระหว่างแฟนงานอีเวนต์' }
      ]
    }
  },
  fees: {
    id: {
      title: 'Struktur Biaya Hybrid V3 & Skema Harga Resmi | Tikum',
      description: 'Rincian lengkap biaya platform TIKUM Hybrid V3: Transfer Mandiri 3,5% per sisi (min. Rp20.000, maks. Rp150.000) dan PIC Loket 3% per sisi + Rp50.000/sisi tetap.',
      h1: 'Struktur Harga & Biaya Layanan Hybrid V3',
      subtitle: 'Transparan sejak awal, tanpa biaya tersembunyi, dan ramah untuk tiket konser bernilai tinggi.',
      breadcrumb: 'Struktur Biaya',
      heading: 'Rincian Struktur Biaya Platform Hybrid V3',
      lead: 'TIKUM menerapkan skema biaya Hybrid V3 yang dihitung deterministik per tiket di server dan dikunci melalui quote pesanan sebelum pembeli menyelesaikan checkout.',
      cols: ['Komponen / Tier Layanan', 'Tarif / Ketentuan', 'Keterangan Operasional'],
      rows: [
        ['Biaya Pasang Listing Penjual', 'Rp 0 (Gratis)', 'Penjual dapat mendaftarkan tiket tanpa biaya awal di muka.'],
        ['Level 1: Transfer Mandiri (SELLER_MANAGED)', '3,5% Pembeli + 3,5% Penjual = Total 7% (Min. Rp20.000/sisi, Maks. Rp150.000/sisi)', 'Untuk event Hijau & below-market deals. Penjual mentransfer e-tiket melalui kanal resmi promotor; transaksi dilindungi melalui mitra pembayaran berizin BI.'],
        ['Level 2: PIC Loket Penukaran (TIKUM_VENUE_PIC)', 'Platform 3% Pembeli + 3% Penjual (Maks. Rp150.000/sisi) + Biaya PIC Tetap Rp50.000/sisi (Rp100.000/tiket)', 'Untuk event Kuning-Loket di Jabodetabek & Bandung. Termasuk pendampingan Redemption-Window Lock di loket penukaran resmi (H-2/H-1/hari H) sampai wristband fisik diterima pembeli.'],
        ['Batas Markup Maksimum', 'Maksimal +30% dari Face Value', 'Mencegah lonjakan harga calo dan menjaga keadilan harga tiket bagi sesama penggemar.'],
        ['Simulasi Tiket Rp 1.500.000 / Rp 3.500.000', 'Level 1: Rp105.000 / Rp245.000 · Level 2: Rp190.000 / Rp310.000', 'Pada tiket Rp3.500.000 dengan PIC Loket, total biaya hanya 8,9% (turun jauh dari skema persentase murni 18% / Rp630.000).']
      ],
      flowHeading: 'Transparansi Alur Dana & Mitra Pembayaran Berizin BI',
      flowBodyHtml: 'Pelajari bagaimana pembayaran diproses melalui mitra pembayaran berizin BI, pemisahan status ledger internal, syarat pencairan penjual, dan jalur pengembalian dana: <a href="/payment-flow" style="color:#E36F45; font-weight:700; text-decoration:underline;">Lihat Alur Dana &amp; Perlindungan Transaksi (/payment-flow)</a>.',
      faqs: [
        { q: 'Apakah ada biaya administrasi tersembunyi saat checkout?', a: 'Tidak. Seluruh komponen biaya Hybrid V3 (3,5% Transfer Mandiri atau 3% platform + Rp50.000/sisi PIC Loket) tertera transparan pada rincian quote pesanan sebelum pembayaran.' },
        { q: 'Apakah biaya platform dikembalikan jika event dibatalkan?', a: 'Ya, apabila acara dibatalkan resmi oleh promotor atau terjadi kegagalan serah terima oleh penjual, dana dikembalikan sesuai Kebijakan Refund melalui jalur resmi mitra pembayaran berizin BI.' }
      ]
    },
    en: {
      title: 'Hybrid V3 Platform Fees & Transparent Pricing | Tikum',
      description: 'Comprehensive breakdown of TIKUM Hybrid V3 fees: Self-Transfer 3.5% per side (min Rp20k, max Rp150k) and Redemption PIC 3% per side + fixed Rp50k/side.',
      h1: 'Platform Fees & Pricing Transparency (Hybrid V3)',
      subtitle: 'Transparent, itemized pricing without hidden fees — built to stay fair on high-value concert tickets.',
      breadcrumb: 'Platform Fees',
      heading: 'Transparent Hybrid V3 Fee Structure (No Hidden Fees)',
      lead: 'TIKUM applies an open, itemized Hybrid V3 fee schedule calculated deterministically per ticket by our server-authoritative pricing engine and locked before checkout.',
      cols: ['Service Component / Tier', 'Rate / Rule', 'Operational Purpose'],
      rows: [
        ['Seller Listing Fee', 'IDR 0 (Free)', 'Sellers list tickets without upfront publication charges.'],
        ['Level 1: Self-Transfer (SELLER_MANAGED)', '3.5% Buyer + 3.5% Seller = 7% total (Min. IDR 20,000/side, Max. IDR 150,000/side)', 'For Green & below-market events. Seller transfers e-ticket via official primary channels; payment protected via Bank Indonesia–licensed payment partner.'],
        ['Level 2: Redemption PIC (TIKUM_VENUE_PIC)', '3% Buyer + 3% Seller Platform (Max. IDR 150,000/side) + Fixed PIC IDR 50,000/side (IDR 100,000/ticket)', 'For Yellow-Booth events in Jabodetabek & Bandung. Includes Redemption-Window Lock accompaniment at the official booth until physical wristband handover.'],
        ['Maximum Markup Cap', 'Max +30% of Face Value', 'Prevents predatory price gouging and ensures fair market rates.'],
        ['Example: IDR 1,500,000 / IDR 3,500,000 Ticket', 'Level 1: IDR 105k / 245k · Level 2: IDR 190k / 310k', 'On a Rp3.5M ticket with Redemption PIC, total fee is 8.9% instead of 18% (Rp630k).']
      ],
      flowHeading: 'Detailed Funds Flow & BI-Licensed Payment Partner',
      flowBodyHtml: 'Learn how buyer payments are processed through our BI-licensed payment partner and double-entry ledger controls: <a href="/payment-flow" style="color:#E36F45; font-weight:700; text-decoration:underline;">View Funds Flow &amp; Ledger Architecture (/payment-flow)</a>.',
      faqs: [
        { q: 'Are there any hidden administrative fees at checkout?', a: 'No. All applicable Hybrid V3 fees are atomically locked in an itemized quote before order confirmation.' },
        { q: 'Does TIKUM refund fees if the event is cancelled?', a: 'In the event of official cancellation or verified seller default, refunds are processed under our refund policy.' }
      ]
    },
    ms: {
      title: 'Struktur Yuran Platform & Harga Telus | Tikum',
      description: 'Pecahan lengkap yuran platform TIKUM Dual-Tier V2: 6% Pindahan Penjual, 9% PIC Lokasi, penyenaraian percuma, dan had tokokan +30%.',
      h1: 'Yuran Platform & Ketelusan Harga',
      subtitle: 'Harga terperinci dan telus tanpa caj tersembunyi.',
      breadcrumb: 'Struktur Yuran',
      heading: 'Struktur Yuran Dual-Tier V2 Telus',
      lead: 'TIKUM melaksanakan jadual yuran V2 Dual-Tier yang dikira secara deterministik di pelayan dan dikunci dalam sebut harga sebelum pembayaran.',
      cols: ['Komponen / Peringkat', 'Kadar / Peraturan', 'Tujuan Operasi'],
      rows: [
        ['Yuran Penyenaraian Penjual', 'IDR 0 (Percuma)', 'Penjual menyenaraikan tiket tanpa caj penerbitan awal.'],
        ['Pilihan B: Pindahan Penjual (SELLER_MANAGED)', '6% Pembeli + 6% Penjual (Min. IDR 35,000, Maks. IDR 300,000/tiket)', 'Penjual memindahkan e-tiket terus; pegangan platform dan pengesahan terpakai sehingga selesai.'],
        ['Pilihan A: Dibantu PIC Lokasi (TIKUM_VENUE_PIC)', '9% Pembeli + 9% Penjual (Min. IDR 35,000, Maks. IDR 450,000/tiket)', 'Penyelaras Event PIC di lokasi, bantuan penukaran gelang dan sokongan pintu masuk.'],
        ['Had Tokokan Maksimum', 'Maks. +30% daripada Harga Muka', 'Mengelakkan harga melampau dan memastikan kadar pasaran adil.'],
        ['Harga Tiket Minimum', 'IDR 500,000 / tiket', 'Ambang minimum untuk memastikan kualiti kurasi tiket acara.']
      ],
      flowHeading: 'Aliran Dana Terperinci & DOKU Hold & Release',
      flowBodyHtml: 'Ketahui cara pembayaran pembeli diurus dalam lejar perakaunan berganda kami: <a href="/payment-flow" style="color:#E36F45; font-weight:700; text-decoration:underline;">Lihat Aliran Dana (/payment-flow)</a>.',
      faqs: [
        { q: 'Adakah terdapat yuran pentadbiran tersembunyi semasa checkout?', a: 'Tidak. Semua yuran Dual-Tier V2 dikunci dalam sebut harga terperinci sebelum pengesahan pesanan.' },
        { q: 'Adakah yuran dipulangkan jika acara dibatalkan?', a: 'Ya, sekiranya acara dibatalkan secara rasmi oleh penganjur, bayaran balik penuh terpakai di bawah Dasar Bayaran Balik kami.' }
      ]
    },
    tl: {
      title: 'Istruktura ng Bayarin sa Platform at Malinaw na Presyo | Tikum',
      description: 'Kumpletong detalye ng mga bayarin sa TIKUM Dual-Tier V2: 6% Seller-Managed, 9% Venue PIC, libreng pag-list, at +30% markup cap.',
      h1: 'Mga Bayarin sa Platform at Kalinawan ng Presyo',
      subtitle: 'Malinaw at detalyadong pagpepresyo nang walang nakatagong singil.',
      breadcrumb: 'Mga Bayarin',
      heading: 'Malinaw na Istruktura ng Bayarin Dual-Tier V2',
      lead: 'Nagpapatupad ang TIKUM ng deterministikong Dual-Tier V2 na nakatali sa quote bago ang pagbabayad.',
      cols: ['Bahagi / Tier', 'Singil / Panuntunan', 'Layuning Operasyonal'],
      rows: [
        ['Bayarin sa Pag-list ng Nagbebenta', 'IDR 0 (Libre)', 'Walang paunang singil sa paglilista ng tiket.'],
        ['Opsyon B: Seller-Managed (SELLER_MANAGED)', '6% Mamimili + 6% Nagbebenta (Min. IDR 35,000, Max. IDR 300,000/tiket)', 'Direktang ililipat ng nagbebenta ang e-ticket; hawak ng platform ang pondo hanggang matapos ang beripikasyon.'],
        ['Opsyon A: May Tulong ng Venue PIC (TIKUM_VENUE_PIC)', '9% Mamimili + 9% Nagbebenta (Min. IDR 35,000, Max. IDR 450,000/tiket)', 'May Event PIC sa venue para sa tulong sa wristband at beripikasyon sa gate.'],
        ['Pinakamataas na Markup Cap', 'Max +30% ng Face Value', 'Pinipigilan ang sobrang pagtaas ng presyo para sa patas na merkado.'],
        ['Pinakamababang Presyo ng Tiket', 'IDR 500,000 / tiket', 'Pamantayan upang mapanatili ang kalidad ng imbentaryo.']
      ],
      flowHeading: 'Detalyadong Daloy ng Pondo at DOKU Hold & Release',
      flowBodyHtml: 'Alamin kung paano pinamamahalaan ang pondo sa aming double-entry ledger: <a href="/payment-flow" style="color:#E36F45; font-weight:700; text-decoration:underline;">Tingnan ang Daloy ng Pondo (/payment-flow)</a>.',
      faqs: [
        { q: 'May mga nakatagong bayarin ba sa checkout?', a: 'Wala. Lahat ng naaangkop na bayarin ay nakalista nang malinaw sa quote bago magbayad.' },
        { q: 'Ibinabalik ba ang bayad kung makansela ang kaganapan?', a: 'Oo, sa opisyal na pagkansela ng organizer, saklaw ito ng aming Patakaran sa Refund.' }
      ]
    },
    th: {
      title: 'อัตราค่าธรรมเนียมแพลตฟอร์มและความโปร่งใสของราคา | Tikum',
      description: 'รายละเอียดอัตราค่าบริการ TIKUM Dual-Tier V2: 6% ผู้ขายโอนเอง, 9% เจ้าหน้าที่ PIC หน้างาน, ลงรายการฟรี และเพดานบวกราคา +30%',
      h1: 'โครงสร้างราคาและค่าธรรมเนียมอย่างเป็นทางการ',
      subtitle: 'แสดงค่าใช้จ่ายครบทุกรายการอย่างโปร่งใส ไม่มีค่าธรรมเนียมแอบแฝง',
      breadcrumb: 'โครงสร้างค่าธรรมเนียม',
      heading: 'รายละเอียดโครงสร้างค่าบริการ Dual-Tier V2',
      lead: 'TIKUM ใช้การคำนวณค่าบริการ Dual-Tier V2 อย่างแม่นยำจากเซิร์ฟเวอร์และล็อกยอดในใบเสนอราคาก่อนผู้ซื้อชำระเงิน',
      cols: ['องค์ประกอบ / ระดับบริการ', 'อัตราค่าบริการ / เงื่อนไข', 'วัตถุประสงค์การดำเนินงาน'],
      rows: [
        ['ค่าลงรายการขาย (ผู้ขาย)', 'IDR 0 (ฟรี)', 'ผู้ขายลงประกาศขายบัตรได้โดยไม่มีค่าธรรมเนียมล่วงหน้า'],
        ['ตัวเลือก B: ผู้ขายโอนเอง (SELLER_MANAGED)', 'ผู้ซื้อ 6% + ผู้ขาย 6% (ขั้นต่ำ IDR 35,000, สูงสุด IDR 300,000/ใบ)', 'ผู้ขายโอน e-ticket โดยตรง พร้อมระบบพักเงินและตรวจสอบของแพลตฟอร์มจนเสร็จสมบูรณ์'],
        ['ตัวเลือก A: มีเจ้าหน้าที่ PIC หน้างาน (TIKUM_VENUE_PIC)', 'ผู้ซื้อ 9% + ผู้ขาย 9% (ขั้นต่ำ IDR 35,000, สูงสุด IDR 450,000/ใบ)', 'รวมทีม Event PIC หน้างาน ช่วยแลกสายรัดข้อมือและสนับสนุนการตรวจที่ประตูทางเข้า'],
        ['เพดานการบวกราคาสูงสุด', 'สูงสุด +30% จากราคาหน้าบัตร', 'ป้องกันการโก่งราคาเกินควรและรักษาราคาที่เป็นธรรม'],
        ['ราคาบัตรขั้นต่ำ', 'IDR 500,000 / ใบ', 'เกณฑ์ขั้นต่ำเพื่อรักษามาตรฐานการคัดกรองบัตรคอนเสิร์ตและเทศกาล']
      ],
      flowHeading: 'รายละเอียดเส้นทางเงินและระบบ DOKU Hold & Release',
      flowBodyHtml: 'ดูวิธีการบริหารจัดการยอดชำระในระบบบัญชีคู่ของ TIKUM ได้ที่: <a href="/payment-flow" style="color:#E36F45; font-weight:700; text-decoration:underline;">ดูสถาปัตยกรรมเส้นทางเงิน (/payment-flow)</a>',
      faqs: [
        { q: 'มีค่าธรรมเนียมแอบแฝงในหน้าชำระเงินหรือไม่?', a: 'ไม่มี ค่าธรรมเนียม Dual-Tier V2 ทั้งหมดแสดงอยู่ในใบเสนอราคาอย่างชัดเจนก่อนยืนยันคำสั่งซื้อ' },
        { q: 'หากงานอีเวนต์ถูกยกเลิก จะได้รับคืนค่าธรรมเนียมหรือไม่?', a: 'หากผู้จัดงานยกเลิกงานอย่างเป็นทางการ ผู้ซื้อจะได้รับเงินคืนเต็มจำนวนตามนโยบายการคืนเงิน' }
      ]
    }
  },
  sellerTerms: {
    id: {
      title: 'Ketentuan & Kewajiban Penjual (Seller Terms) | Tikum',
      description: 'Aturan pendaftaran tiket, kewajiban keaslian, jadwal pencairan dana, dan sanksi penjual di Tikum.',
      h1: 'Ketentuan Penjual (Seller Terms & Obligations)',
      subtitle: 'Standar operasional, jaminan keaslian tiket, dan ketentuan pencairan dana bagi penjual.',
      breadcrumb: 'Ketentuan Penjual',
      heading: 'Kewajiban & Standar Pendaftaran Tiket Penjual',
      items: [
        { color: '#38bdf8', title: '1. Jaminan Keaslian & Hak Milik Tiket', body: 'Penjual menjamin bahwa tiket yang didaftarkan adalah tiket asli dari promotor resmi, sah untuk akses masuk ke venue, dimiliki langsung oleh penjual, dan tidak sedang didaftarkan atau dijual di tempat lain.' },
        { color: '#f59e0b', title: '2. Bukti Kepemilikan Wajib', body: 'Sebelum listing diaktifkan, penjual wajib mengunggah bukti e-voucher resmi, bukti invoice pembelian, dan nomor barcode/booking reference yang jelas untuk verifikasi tim operasional.' },
        { color: '#10b981', title: '3. Jadwal Pencairan Dana Bersyarat (3×24 Jam Hari Kerja)', body: 'Dana hasil penjualan ditahan dalam sistem penahanan transaksi platform dan dicairkan maksimal 3×24 jam hari kerja setelah Opsi A (konfirmasi masuk gerbang oleh PIC tanpa insiden) atau Opsi B (jendela pelaporan pasca-acara 48 jam berakhir tanpa sengketa terbuka). Bila berstatus DISPUTED, pencairan dibekukan hingga investigasi selesai.' },
        { color: '#f87171', border: '#ef4444', title: '4. Konsekuensi Pembatalan & Tiket Tidak Valid', body: 'Apabila penjual gagal menyerahkan tiket atau tiket terbukti tidak valid di gerbang acara, pembeli berhak menerima pengembalian dana penuh sesuai Kebijakan Refund, pencairan dana ke penjual dibatalkan (nol rupiah), akun penjual dapat diblokir permanen, dan penjual dapat dimintakan pertanggungjawaban ganti rugi sesuai ketentuan peraturan perundang-undangan yang berlaku (menunggu peninjauan legal).' }
      ],
      faqs: [
        { q: 'Kapan dana hasil penjualan ditransfer ke rekening penjual?', a: 'Pencairan normal diproses maksimal 3×24 jam hari kerja setelah syarat Opsi A atau Opsi B (48 jam pasca-acara tanpa sengketa terbuka) terpenuhi. Jika berstatus DISPUTED, dana ditahan selama pengumpulan bukti (maks. 5×24 jam kerja) dan investigasi manusia Maker-Checker (7–14 hari kerja).' }
      ]
    },
    en: {
      title: 'Seller Obligations & Listing Terms | Tikum',
      description: 'Rules, obligations, and payout terms for ticket sellers on Tikum secondary ticket marketplace.',
      h1: 'Seller Obligations & Listing Terms',
      subtitle: 'Operational standards, authenticity warranties, and payout policies for ticket sellers.',
      breadcrumb: 'Seller Terms',
      heading: 'Seller Obligations & Listing Standards',
      items: [
        { color: '#38bdf8', title: '1. Ticket Authenticity Warranty', body: 'Sellers explicitly warrant that each ticket listed is genuine, valid for event entry, owned by the seller, and unencumbered by prior redemptions or duplicate listings.' },
        { color: '#f59e0b', title: '2. Mandatory Ownership Evidence', body: 'Prior to approval, sellers must provide verifiable evidence: original ticketing confirmation, unredacted barcode identifiers, and seat assignment details.' },
        { color: '#10b981', title: '3. Conditional Payout Schedule (3×24 Business Hours)', body: 'Sales proceeds are held by the platform and disbursed within a maximum of 3×24 business hours after Option A (PIC gate-entry confirmation with zero incidents) or Option B (48-hour post-event reporting window closes with no open dispute). DISPUTED orders remain frozen until investigation completes.' },
        { color: '#f87171', border: '#ef4444', title: '4. Default & Invalid Ticket Consequences', body: 'If a seller fails to transfer a ticket or the ticket is proven invalid at the venue turnstile, the buyer is refunded in full under our Refund Policy, seller payout is cancelled (zero payout), the seller account may be permanently blocked, and the seller may be liable for damages under applicable law (pending legal review).' }
      ],
      faqs: [
        { q: 'When do sellers receive payout after selling a ticket?', a: 'Normal payouts process within a maximum of 3×24 business hours after Option A or Option B (48 hours post-event, no open dispute) completes. DISPUTED orders freeze during evidence collection (up to 5×24 business hours) and human Maker-Checker review (7–14 business days).' }
      ]
    },
    ms: {
      title: 'Kewajipan Penjual & Terma Penyenaraian | Tikum',
      description: 'Peraturan, kewajipan dan terma pembayaran untuk penjual tiket di pasaran Tikum.',
      h1: 'Kewajipan Penjual & Terma Penyenaraian',
      subtitle: 'Piawaian operasi, jaminan keaslian dan dasar pembayaran untuk penjual tiket.',
      breadcrumb: 'Terma Penjual',
      heading: 'Kewajipan & Piawaian Penyenaraian Penjual',
      items: [
        { color: '#38bdf8', title: '1. Jaminan Keaslian Tiket', body: 'Penjual menjamin setiap tiket yang disenaraikan adalah tulen, sah untuk kemasukan acara, dimiliki sendiri dan tidak disenaraikan di tempat lain.' },
        { color: '#f59e0b', title: '2. Bukti Pemilikan Wajib', body: 'Sebelum kelulusan, penjual mesti menyediakan pengesahan pembelian asal, pengecam kod bar yang sah dan maklumat tempat duduk.' },
        { color: '#10b981', title: '3. Jadual Pembayaran Bersyarat', body: 'Hasil jualan dipegang oleh platform dan dilepaskan selepas acara tamat dan tetingkap semakan 24 jam berakhir tanpa pertikaian pintu masuk.' },
        { color: '#f87171', border: '#ef4444', title: '4. Akibat Kegagalan & Tiket Tidak Sah', body: 'Jika penjual gagal menyerahkan tiket atau tiket tidak sah di pintu masuk, pembeli menerima bayaran balik penuh, bayaran penjual dibatalkan dan akaun penjual boleh digantung kekal.' }
      ],
      faqs: [
        { q: 'Bilakah penjual menerima bayaran selepas tiket terjual?', a: 'Pembayaran diluluskan selepas kemasukan berjaya dan tempoh semakan 24 jam tamat tanpa pertikaian.' }
      ]
    },
    tl: {
      title: 'Mga Obligasyon ng Nagbebenta at Tuntunin ng Listing | Tikum',
      description: 'Mga panuntunan, obligasyon, at tuntunin sa payout para sa mga nagbebenta ng tiket sa Tikum.',
      h1: 'Mga Obligasyon ng Nagbebenta at Tuntunin ng Listing',
      subtitle: 'Mga pamantayan sa operasyon, garantiya ng pagiging tunay, at patakaran sa payout para sa mga nagbebenta.',
      breadcrumb: 'Tuntunin ng Nagbebenta',
      heading: 'Mga Obligasyon ng Nagbebenta at Pamantayan',
      items: [
        { color: '#38bdf8', title: '1. Garantiya ng Pagiging Tunay ng Tiket', body: 'Tinitiyak ng nagbebenta na ang bawat tiket ay tunay, wasto para sa pagpasok, pagmamay-ari ng nagbebenta, at walang dobleng listing.' },
        { color: '#f59e0b', title: '2. Kinakailangang Patunay ng Pagmamay-ari', body: 'Bago maaprubahan, dapat magbigay ang nagbebenta ng opisyal na patunay ng pagbili, barcode identifier, at detalye ng upuan.' },
        { color: '#10b981', title: '3. Kondisyonal na Iskedyul ng Payout', body: 'Ang kita ay itinatago ng platform at ilalabas lamang matapos ang kaganapan at 24-oras na review window nang walang alitan.' },
        { color: '#f87171', border: '#ef4444', title: '4. Kahihinatnan ng Hindi Paghahatid o Pekeng Tiket', body: 'Kung nabigong maglipat o napatunayang hindi wasto ang tiket sa turnstile, ibabalik nang buo ang bayad ng mamimili, kakanselahin ang payout ng nagbebenta, at maaaring permanenteng i-block ang account.' }
      ],
      faqs: [
        { q: 'Kailan natatanggap ng nagbebenta ang payout?', a: 'Inaaprubahan at inilalabas ang payout matapos ang matagumpay na pagpasok at 24-oras na dispute review window.' }
      ]
    },
    th: {
      title: 'ข้อกำหนดและหน้าที่ของผู้ขายบัตร | Tikum',
      description: 'กฎระเบียบ หน้าที่ความรับผิดชอบ และเงื่อนไขการจ่ายเงินสำหรับผู้ขายบัตรบนตลาด Tikum',
      h1: 'ข้อกำหนดและหน้าที่ของผู้ขาย (Seller Terms)',
      subtitle: 'มาตรฐานการดำเนินงาน การรับรองความถูกต้องของบัตร และเงื่อนไขการจ่ายเงินสำหรับผู้ขาย',
      breadcrumb: 'ข้อกำหนดผู้ขาย',
      heading: 'หน้าที่และมาตรฐานการลงรายการขายของผู้ขาย',
      items: [
        { color: '#38bdf8', title: '1. การรับรองความแท้จริงและกรรมสิทธิ์บัตร', body: 'ผู้ขายรับรองว่าบัตรทุกรายการเป็นบัตรแท้จากผู้จัดงาน ใช้เข้างานได้จริง เป็นกรรมสิทธิ์ของผู้ขาย และไม่ได้ลงขายซ้ำในช่องทางอื่น' },
        { color: '#f59e0b', title: '2. หลักฐานการเป็นเจ้าของที่ต้องยื่น', body: 'ก่อนอนุมัติรายการ ผู้ขายต้องอัปโหลดหลักฐาน e-voucher ทางการ ใบยืนยันการสั่งซื้อ และข้อมูลบาร์โค้ดที่ตรวจสอบได้' },
        { color: '#10b981', title: '3. กำหนดการโอนเงินแบบมีเงื่อนไข', body: 'รายได้จากการขายจะถูกพักไว้ในระบบและโอนเข้าบัญชีผู้ขายหลังจบงานและพ้นระยะตรวจสอบ 24 ชั่วโมงโดยไม่มีข้อพิพาทหน้าประตูงาน' },
        { color: '#f87171', border: '#ef4444', title: '4. ผลกรณีผิดนัดส่งมอบหรือบัตรไม่ถูกต้อง', body: 'หากผู้ขายไม่ส่งมอบบัตรหรือบัตรถูกปฏิเสธที่ประตูทางเข้า ผู้ซื้อจะได้รับเงินคืนเต็มจำนวน ยกเลิกยอดจ่ายผู้ขาย และบัญชีผู้ขายอาจถูกระงับถาวร' }
      ],
      faqs: [
        { q: 'ผู้ขายจะได้รับเงินเมื่อใดหลังขายบัตรสำเร็จ?', a: 'การจ่ายเงินจะได้รับอนุมัติและโอนออกหลังจบงานและพ้นช่วงตรวจสอบข้อพิพาท 24 ชั่วโมงเรียบร้อยแล้ว' }
      ]
    }
  },
  resalePolicy: {
    id: {
      title: 'Kebijakan Penjualan Kembali Tiket (Resale Policy) | Tikum',
      description: 'Kebijakan resmi penjualan kembali tiket sekunder di Tikum: batas markup maksimal 30%, ketentuan promotor, metode transfer, dan larangan listing.',
      h1: 'Kebijakan Penjualan Kembali Tiket (Resale Policy)',
      subtitle: 'Panduan transaksi adil, batas markup harga, metode serah terima tiket, dan kepatuhan aturan promotor.',
      breadcrumb: 'Kebijakan Resale',
      roleTitle: 'Peran Platform: Fasilitator Informasi & Pembayaran',
      roleBody: 'TIKUM (dioperasikan oleh CV SURYA CIPTA MANDIRI) adalah platform teknologi penyedia informasi dan fasilitasi pembayaran untuk transaksi tiket sekunder antar-pengguna secara independen. TIKUM bukan penerbit tiket resmi, loket penjualan tiket primer, promotor, maupun panitia penyelenggara acara. TIKUM tidak memiliki, mencetak, atau menerbitkan ulang tiket acara.',
      capTitle: 'Batas Markup Maksimum: Maksimal +30%',
      capLead: 'Guna mencegah praktik percaloan liar dan spekulasi harga yang merugikan penikmat acara, TIKUM memberlakukan batas atas harga jual tiket yang divalidasi langsung oleh sistem:',
      capBullets: [
        '<strong>Batas Markup Maksimal:</strong> Maksimal +30% di atas harga nominal resmi (Face Value) yang ditetapkan promotor (<code style="color:#f59e0b;">MAX_MARKUP_PCT: 30</code>). Pendaftaran tiket dengan harga melebihi batas ini ditolak otomatis oleh sistem.',
        '<strong>Batas Harga Minimum Listing:</strong> Rp 500.000 per tiket (<code style="color:#38bdf8;">MIN_LISTING_PRICE_IDR: 500.000</code>).',
        '<strong>Transparansi Penuh:</strong> Tanpa mark-up tersembunyi; seluruh komponen biaya diinformasikan sebelum konfirmasi pembayaran.'
      ],
      restrictTitle: 'Batasan Pemindahtanganan dari Promotor & Peringatan Pembeli',
      restrictBody: 'Sebagian promotor atau penyelenggara acara mencantumkan ketentuan khusus dalam syarat pembelian tiket resmi yang membatasi, melarang, atau menyatakan tidak berlakunya tiket yang dipindahtangankan kepada pihak lain.',
      restrictNoticeTitle: 'Pemberitahuan & Persetujuan Wajib Pembeli Sebelum Pembayaran:',
      restrictNoticeBody: 'Sebelum menyelesaikan pemesanan di halaman <a href="/pay" style="color:#38bdf8;">/pay</a>, pembeli diwajibkan membaca dan mencentang kotak persetujuan eksplisit bahwa pembeli memahami adanya risiko batasan pemindahtanganan dari promotor. Apabila tiket terbukti ditolak di turnstile gerbang venue atau dibatalkan sepihak oleh promotor, pembeli tetap dilindungi oleh prosedur sengketa dan pengembalian dana penuh sesuai Kebijakan Refund.',
      methodsTitle: 'Metode Pemindahtanganan yang Didukung',
      methods: [
        '<strong>Transfer E-Ticket / PDF Resmi:</strong> Pengunggahan berkas e-voucher resmi yang memuat barcode/QR code sah dari kanal tiket primer.',
        '<strong>Pengalihan Akun / Booking Resmi:</strong> Mekanisme transfer resmi melalui platform tiket primer apabila fitur transfer akun didukung oleh promotor.',
        '<strong>Serah Terima Fisik / Wristband di Lokasi Acara:</strong> Penyerahan gelang fisik di lokasi venue yang dikoordinasikan bersama Event PIC TIKUM pada event terpilih selama jam buka gerbang.'
      ],
      prohibitedTitle: 'Daftar Listing yang Dilarang (Prohibited Listings)',
      prohibited: [
        'Tiket palsu, hasil manipulasi dokumen digital, atau duplikasi barcode (dicegah melalui verifikasi hash SHA-256).',
        'Tiket undangan / complimentary pass bertanda \'Not for Sale\' atau \'Tidak untuk Dijual\'.',
        'Tiket yang diperoleh dari tindak kejahatan siber, carding, penipuan, atau peretasan akun.',
        'Listing dengan harga melebihi batas markup maksimum 30% dari Face Value.',
        'Tiket untuk acara yang telah selesai, kedaluwarsa, atau telah resmi dibatalkan promotor.'
      ],
      faqs: [
        { q: 'Apakah TIKUM menjual tiket resmi dari promotor?', a: 'Bukan. TIKUM adalah marketplace perantara tiket sekunder independen yang memfasilitasi transaksi aman antar-penggemar.' },
        { q: 'Berapa batas markup harga tiket yang diperbolehkan di TIKUM?', a: 'Harga tiket dibatasi maksimal +30% di atas harga resmi (Face Value) promotor untuk mencegah percaloan liar.' },
        { q: 'Bagaimana jika promotor melarang pemindahtanganan tiket?', a: 'Pembeli diberi peringatan eksplisit sebelum membayar. Jika tiket terbukti ditolak di turnstile gerbang acara dengan bukti sah, dana dilindungi sesuai Kebijakan Refund.' }
      ]
    },
    en: {
      title: 'Secondary Ticket Resale Policy | Tikum',
      description: 'Official resale policy: markup caps (+30%), organizer transfer restrictions, supported delivery methods, and prohibited listings on Tikum.',
      h1: 'Secondary Ticket Resale Policy',
      subtitle: 'Fair market guidelines, markup limits, supported handover protocols, and organizer restrictions.',
      breadcrumb: 'Resale Policy',
      roleTitle: 'Platform Role: Information & Payment Intermediary',
      roleBody: 'TIKUM (operated by CV SURYA CIPTA MANDIRI) is a technology platform providing information and payment facilitation for secondary ticket transactions between independent consumers. TIKUM is not a primary ticket issuer, box office, organizer, or promoter. We do not own, create, or re-issue event tickets.',
      capTitle: 'Maximum Markup Cap: Max +30%',
      capLead: 'To deter predatory scalping and keep live event access fair for fans, TIKUM enforces a strict server-validated markup ceiling:',
      capBullets: [
        '<strong>Maximum Markup Cap:</strong> Maximum +30% above the official promoter face value (<code style="color:#f59e0b;">MAX_MARKUP_PCT: 30</code>). Submissions exceeding this threshold are automatically rejected by our pricing engine.',
        '<strong>Minimum Listing Floor:</strong> IDR 500,000 per ticket (<code style="color:#38bdf8;">MIN_LISTING_PRICE_IDR: 500,000</code>).',
        '<strong>Transparent Pricing:</strong> Zero hidden checkout markups; all fees are disclosed before order placement.'
      ],
      restrictTitle: 'Organizer Transfer Restrictions & Disclaimers',
      restrictBody: 'Some event organizers and promoters incorporate terms in their primary ticketing conditions that restrict, prohibit, or invalidate tickets resold or transferred outside their proprietary channels.',
      restrictNoticeTitle: 'Buyer Notice & Pre-Payment Acknowledgment:',
      restrictNoticeBody: 'Before completing any order on TIKUM, buyers are explicitly presented with a dedicated warning and must check an acknowledgment box confirming they understand organizer resale restrictions. If an organizer revokes a ticket category or entry is denied with evidence, the buyer remains protected under TIKUM official Refund Policy.',
      methodsTitle: 'Supported Transfer Methods',
      methods: [
        '<strong>Official E-Ticket / PDF Transfer:</strong> Secure upload of authentic promoter e-voucher with unique barcode or QR code.',
        '<strong>Primary Account Transfer / Delegation:</strong> Transfer through official primary ticketing portal mechanisms where supported by the primary ticketing provider.',
        '<strong>On-Site Physical / Wristband Handover:</strong> Handover coordinated with Event PIC on-site assistance at selected events during designated gate hours.'
      ],
      prohibitedTitle: 'Prohibited Listings',
      prohibited: [
        'Counterfeit, altered, or duplicate barcode tickets (cryptographically blocked by SHA-256 hash check).',
        'Complimentary, guest, or media passes marked \'Not for Sale\' / \'Not for Resale\'.',
        'Tickets acquired via fraudulent means, identity theft, or unauthorized card transactions.',
        'Listings priced in excess of the +30% maximum markup cap.',
        'Tickets for events that have concluded, expired, or been officially cancelled.'
      ],
      faqs: [
        { q: 'Is TIKUM an official primary ticket box office?', a: 'No. TIKUM is an independent secondary ticket marketplace intermediary facilitating safe peer-to-peer ticket transactions.' },
        { q: 'What is the maximum markup allowed on ticket listings?', a: 'Listings cannot exceed +30% above the promoter official face value. Our system automatically blocks listings that exceed this cap.' },
        { q: 'What if an organizer prohibits ticket transfer?', a: 'Buyers are notified of organizer restrictions before payment and must explicitly acknowledge them. If entry is denied at the turnstile with evidence, the buyer is protected under our Refund Policy.' }
      ]
    },
    ms: {
      title: 'Dasar Jualan Semula Tiket Sekunder | Tikum',
      description: 'Dasar jualan semula rasmi: had tokokan (+30%), sekatan penganjur, kaedah serahan yang disokong dan penyenaraian dilarang.',
      h1: 'Dasar Jualan Semula Tiket Sekunder',
      subtitle: 'Garis panduan pasaran adil, had tokokan harga, protokol serahan dan pematuhan peraturan penganjur.',
      breadcrumb: 'Dasar Jualan Semula',
      roleTitle: 'Peranan Platform: Perantara Maklumat & Pembayaran',
      roleBody: 'TIKUM (dikendalikan oleh CV SURYA CIPTA MANDIRI) ialah platform teknologi yang memudahkan maklumat dan pembayaran bagi transaksi tiket sekunder antara pengguna bebas dan bukan penerbit tiket utama.',
      capTitle: 'Had Tokokan Maksimum: Maks. +30%',
      capLead: 'Bagi mengelakkan aktiviti ulat tiket, TIKUM menguatkuasakan had harga jualan berikut secara automatik:',
      capBullets: [
        '<strong>Had Tokokan Maksimum:</strong> Maksimum +30% melebihi harga muka rasmi penganjur (<code style="color:#f59e0b;">MAX_MARKUP_PCT: 30</code>).',
        '<strong>Harga Minimum Penyenaraian:</strong> IDR 500,000 setiap tiket.',
        '<strong>Ketelusan Penuh:</strong> Tiada caj tersembunyi semasa checkout.'
      ],
      restrictTitle: 'Sekatan Pemindahan Penganjur & Penafian',
      restrictBody: 'Sesetengah penganjur acara menetapkan syarat yang menyekat pemindahan tiket di luar saluran rasmi mereka.',
      restrictNoticeTitle: 'Makluman & Pengakuan Wajib Pembeli:',
      restrictNoticeBody: 'Sebelum menyelesaikan pesanan di <a href="/pay" style="color:#38bdf8;">/pay</a>, pembeli wajib membaca amaran dan mengakui sekatan penganjur. Jika kemasukan ditolak di pintu masuk dengan bukti sah, pembeli tetap dilindungi di bawah Dasar Bayaran Balik.',
      methodsTitle: 'Kaedah Pemindahan yang Disokong',
      methods: [
        '<strong>Pindahan E-Tiket / PDF Rasmi:</strong> Muat naik e-baucar asal penganjur dengan kod bar/QR unik.',
        '<strong>Pindahan Akaun Primer Rasmi:</strong> Pindahan melalui mekanisme portal rasmi jika disokong oleh penganjur.',
        '<strong>Serahan Fizikal / Gelang di Lokasi:</strong> Diselaraskan bersama Event PIC pada acara terpilih semasa waktu operasi pintu.'
      ],
      prohibitedTitle: 'Penyenaraian Dilarang',
      prohibited: [
        'Tiket palsu, diubah suai atau kod bar pendua (disekat oleh semakan cincangan SHA-256).',
        'Pas jemputan atau media bertanda \'Not for Sale\'.',
        'Tiket yang diperoleh melalui penipuan atau akses tidak sah.',
        'Penyenaraian melebihi had tokokan maksimum +30% daripada harga muka.',
        'Tiket bagi acara yang telah tamat atau dibatalkan secara rasmi.'
      ],
      faqs: [
        { q: 'Adakah TIKUM kaunter tiket utama penganjur?', a: 'Tidak. TIKUM ialah pasaran perantara tiket sekunder bebas antara peminat.' },
        { q: 'Berapakah had tokokan maksimum yang dibenarkan?', a: 'Harga tiket dihadkan maksimum +30% daripada harga muka rasmi penganjur.' },
        { q: 'Bagaimana jika penganjur melarang pemindahan tiket?', a: 'Pembeli dimaklumkan sebelum membayar. Jika ditolak di pintu masuk dengan bukti sah, dana dilindungi di bawah Dasar Bayaran Balik.' }
      ]
    },
    tl: {
      title: 'Patakaran sa Pangalawang Pagbebenta ng Tiket | Tikum',
      description: 'Opisyal na patakaran sa muling pagbebenta: +30% markup cap, mga paghihigpit ng organizer, at ipinagbabawal na listing.',
      h1: 'Patakaran sa Pangalawang Pagbebenta ng Tiket',
      subtitle: 'Mga alituntunin sa patas na merkado, limitasyon sa markup, at mga sinusuportahang paraan ng paglipat.',
      breadcrumb: 'Patakaran sa Resale',
      roleTitle: 'Papel ng Platform: Tagapamagitan ng Impormasyon at Pagbabayad',
      roleBody: 'Ang TIKUM (pinamamahalaan ng CV SURYA CIPTA MANDIRI) ay isang platform ng teknolohiya para sa impormasyon at pagpapadali ng bayad para sa pangalawang transaksyon ng tiket at hindi pangunahing tagapaglabas ng tiket.',
      capTitle: 'Pinakamataas na Markup Cap: Max +30%',
      capLead: 'Upang maiwasan ang scalping, nagpapatupad ang TIKUM ng mahigpit na limitasyon sa presyo:',
      capBullets: [
        '<strong>Pinakamataas na Markup Cap:</strong> Maximum na +30% higit sa opisyal na face value (<code style="color:#f59e0b;">MAX_MARKUP_PCT: 30</code>).',
        '<strong>Pinakamababang Presyo ng Listing:</strong> IDR 500,000 bawat tiket.',
        '<strong>Buong Kalinawan:</strong> Walang nakatagong bayarin sa checkout.'
      ],
      restrictTitle: 'Mga Paghihigpit ng Organizer sa Paglipat ng Tiket',
      restrictBody: 'May ilang organizer na naglilimita o nagbabawal ng paglipat ng tiket sa labas ng kanilang opisyal na channel.',
      restrictNoticeTitle: 'Paunawa at Pagkilala ng Mamimili Bago Magbayad:',
      restrictNoticeBody: 'Bago kumpletuhin ang order sa <a href="/pay" style="color:#38bdf8;">/pay</a>, kinakailangang kilalanin ng mamimili ang mga paghihigpit ng organizer. Kung tinanggihan sa gate na may ebidensya, protektado ka pa rin ng Patakaran sa Refund.',
      methodsTitle: 'Mga Sinusuportahang Paraan ng Paglipat',
      methods: [
        '<strong>Opisyal na E-Ticket / PDF Transfer:</strong> Pag-upload ng tunay na e-voucher na may natatanging barcode/QR.',
        '<strong>Primary Account Transfer:</strong> Opisyal na paglipat sa portal ng pangunahing ticketing provider kung sinusuportahan.',
        '<strong>Pisikal / Wristband Handover sa Venue:</strong> Paglipat kasama ang Event PIC sa mga piling kaganapan.'
      ],
      prohibitedTitle: 'Mga Ipinagbabawal na Listing',
      prohibited: [
        'Mga peke, binago, o dobleng barcode na tiket (hinaharangan ng SHA-256 hash check).',
        'Mga complimentary o media pass na may markang \'Not for Sale\'.',
        'Mga tiket na nakuha sa pamamagitan ng panloloko o hindi awtorisadong transaksyon.',
        'Mga listing na lumalampas sa +30% markup cap.',
        'Mga tiket para sa mga natapos o nakanselang kaganapan.'
      ],
      faqs: [
        { q: 'Opisyal na ticket box office ba ang TIKUM?', a: 'Hindi. Ang TIKUM ay isang independiyenteng secondary ticket marketplace.' },
        { q: 'Ano ang pinakamataas na markup na pinapayagan?', a: 'Hindi maaaring lumampas sa +30% higit sa opisyal na face value ng promoter.' },
        { q: 'Paano kung ipinagbabawal ng organizer ang paglipat?', a: 'Pinapaalalahanan ang mamimili bago magbayad. Kung tinanggihan sa gate na may ebidensya, saklaw ito ng Patakaran sa Refund.' }
      ]
    },
    th: {
      title: 'นโยบายการซื้อขายบัตรมือสอง | Tikum',
      description: 'นโยบายทางการสำหรับการซื้อขายบัตรมือสองบน Tikum: เพดานบวกราคา +30%, ข้อจำกัดของผู้จัดงาน และรายการต้องห้าม',
      h1: 'นโยบายการซื้อขายบัตรมือสอง (Resale Policy)',
      subtitle: 'แนวทางการซื้อขายที่เป็นธรรม เพดานการบวกราคา วิธีการส่งมอบ และข้อกำหนดของผู้จัดงาน',
      breadcrumb: 'นโยบายการขายต่อ',
      roleTitle: 'บทบาทของแพลตฟอร์ม: ตัวกลางข้อมูลและการชำระเงิน',
      roleBody: 'TIKUM (ดำเนินการโดย CV SURYA CIPTA MANDIRI) เป็นแพลตฟอร์มเทคโนโลยีตัวกลางสำหรับข้อมูลและอำนวยความสะดวกในการชำระเงินระหว่างผู้บริโภค ไม่ใช่ผู้จำหน่ายบัตรหลักหรือผู้จัดงาน และไม่ได้ออกหรือพิมพ์บัตรใหม่',
      capTitle: 'เพดานการบวกราคาสูงสุด: ไม่เกิน +30%',
      capLead: 'เพื่อป้องกันการเก็งกำไรเกินควร TIKUM บังคับใช้เพดานราคาที่ตรวจสอบโดยระบบโดยอัตโนมัติ:',
      capBullets: [
        '<strong>เพดานการบวกราคาสูงสุด:</strong> ไม่เกิน +30% จากราคาหน้าบัตรทางการของผู้จัดงาน (<code style="color:#f59e0b;">MAX_MARKUP_PCT: 30</code>)',
        '<strong>ราคาลงขายขั้นต่ำ:</strong> IDR 500,000 ต่อบัตร 1 ใบ',
        '<strong>ความโปร่งใสเต็มรูปแบบ:</strong> ไม่มีค่าธรรมเนียมซ่อนเร้นในหน้าชำระเงิน'
      ],
      restrictTitle: 'ข้อจำกัดการโอนบัตรของผู้จัดงานและคำชี้แจง',
      restrictBody: 'ผู้จัดงานบางรายอาจมีเงื่อนไขจำกัดหรือห้ามการโอนกรรมสิทธิ์บัตรนอกช่องทางจำหน่ายหลักของผู้จัดงาน',
      restrictNoticeTitle: 'คำเตือนและการรับทราบของผู้ซื้อก่อนชำระเงิน:',
      restrictNoticeBody: 'ก่อนทำรายการชำระเงินที่ <a href="/pay" style="color:#38bdf8;">/pay</a> ผู้ซื้อจะต้องอ่านคำเตือนและกดรับทราบเงื่อนไขข้อจำกัดของผู้จัดงาน หากบัตรถูกปฏิเสธที่ประตูทางเข้าและมีหลักฐานชัดเจน ผู้ซื้อยังคงได้รับการคุ้มครองตามนโยบายการคืนเงิน',
      methodsTitle: 'วิธีการส่งมอบบัตรที่รองรับ',
      methods: [
        '<strong>การโอน E-Ticket / PDF ทางการ:</strong> อัปโหลด e-voucher แท้ที่มีบาร์โค้ด/QR เฉพาะ',
        '<strong>การโอนผ่านบัญชีผู้จำหน่ายหลัก:</strong> การโอนสิทธิ์ผ่านระบบของตัวแทนจำหน่ายหลักหากผู้จัดงานรองรับ',
        '<strong>การนัดรับบัตรจริง / สายรัดข้อมือหน้างาน:</strong> ประสานงานร่วมกับ Event PIC ที่ประตูทางเข้าในงานที่ร่วมรายการ'
      ],
      prohibitedTitle: 'รายการต้องห้ามลงขาย',
      prohibited: [
        'บัตรปลอม บัตรดัดแปลง หรือบาร์โค้ดซ้ำ (บล็อกอัตโนมัติด้วย SHA-256)',
        'บัตรอภินันทนาการหรือบัตรสื่อมวลชนที่ระบุว่าห้ามจำหน่าย (Not for Sale)',
        'บัตรที่ได้มาจากการทุจริตหรือการเข้าถึงบัญชีโดยไม่ได้รับอนุญาต',
        'รายการที่ตั้งราคาเกินเพดาน +30% จากราคาหน้าบัตร',
        'บัตรของงานที่สิ้นสุดแล้วหรือถูกยกเลิกอย่างเป็นทางการ'
      ],
      faqs: [
        { q: 'TIKUM เป็นตัวแทนจำหน่ายบัตรหลักหรือไม่?', a: 'ไม่ใช่ TIKUM เป็นแพลตฟอร์มตลาดซื้อขายบัตรมือสองอิสระระหว่างแฟนงานอีเวนต์' },
        { q: 'อนุญาตให้บวกราคาได้สูงสุดเท่าใด?', a: 'ไม่เกิน +30% จากราคาหน้าบัตรทางการ ระบบจะปฏิเสธรายการที่เกินเพดานโดยอัตโนมัติ' },
        { q: 'หากผู้จัดงานห้ามโอนบัตรจะทำอย่างไร?', a: 'ผู้ซื้อจะได้รับแจ้งคำเตือนก่อนชำระเงิน และหากถูกปฏิเสธที่ประตูเข้างานพร้อมหลักฐาน จะได้รับการคุ้มครองตามนโยบายการคืนเงิน' }
      ]
    }
  },
  paymentFlow: {
    id: {
      title: 'Alur Dana & Proses Penyelesaian Transaksi Platform | Tikum',
      description: 'Dokumentasi transparan alur dana buku besar berpasangan TIKUM: penampungan dana penjual, syarat pencairan, alur refund, dan SLA sengketa.',
      h1: 'Alur Dana & Tata Kelola Pembukuan Platform',
      subtitle: 'Tata kelola pergerakan dana transparan yang dicatat dalam sistem buku besar berpasangan tanpa klaim escrow perbankan.',
      breadcrumb: 'Alur Dana',
      badge: 'Sistem Pembukuan Akuntansi Berpasangan',
      archTitle: 'Transparansi Alur Dana & Tata Kelola Transaksi',
      archBody: 'TIKUM mengelola alur dana transaksi tiket menggunakan sistem buku besar akuntansi berpasangan internal (<code style="color:#38bdf8;">FinancialLedger</code>). Ketika pembeli membayar, dana masuk ke saldo kliring payment gateway resmi dan dicatat secara administratif di bawah kontrol sistem platform.',
      nonBankTitle: 'Klarifikasi Pengelolaan Dana Bukan Rekening Escrow Perbankan:',
      nonBankBody: 'Penahanan dana dalam sistem TIKUM adalah tata kelola administrasi transaksi internal platform dan <strong>BUKAN merupakan rekening escrow pada lembaga perbankan</strong>. TIKUM bukan lembaga perbankan. Seluruh perlindungan transaksi beroperasi melalui sistem akuntansi tertutup, syarat pencairan dana penjual pasca-acara selesai, dan validasi matematis yang ketat.',
      ledgerTitle: 'Akun Jurnal Buku Besar (Double-Entry Ledger)',
      ledgerLead: 'Setiap pergerakan transaksi dicatat dengan prinsip keseimbangan: <code style="color:#10b981;">Total Debit === Total Kredit</code>.',
      ledgerCols: ['Kode Akun Buku Besar', 'Klasifikasi Akun', 'Peran dalam Alur Transaksi'],
      ledgerRows: [
        ['PAYMENT_GATEWAY_CLEARING', '#38bdf8', 'Aset / Piutang Kliring', 'Didebit sebesar total pembayaran pembeli saat webhook payment gateway mengonfirmasi pembayaran berhasil.'],
        ['SELLER_PAYABLE_PENDING', '#f59e0b', 'Kewajiban / Hak Penjual', 'Dikredit sebesar hasil bersih hak penjual; dikunci dan ditahan hingga acara selesai tanpa sengketa.'],
        ['PLATFORM_FEE_REVENUE', '#F3EBDD', 'Pendapatan Layanan', 'Dikredit sebesar tarif layanan platform Dual-Tier V2 (6% Transfer Mandiri maks. Rp300rb/tiket atau 9% PIC Venue maks. Rp450rb/tiket; min. Rp35.000).'],
        ['PROVIDER_FEE_EXPENSE', '#cbd5e1', 'Beban / Kliring Gateway', 'Dikredit sebesar biaya pemrosesan gateway pembayaran resmi (Rp 5.000 per transaksi).'],
        ['SETTLEMENT_CLEARING', '#a855f7', 'Kliring Pengeluaran Bank', 'Dikredit saat pencairan dana ditransfer ke rekening bank penjual pasca-acara selesai.']
      ],
      releaseTitle: 'Syarat & Jadwal Pencairan Dana ke Penjual',
      releaseItems: [
        '<strong>Syarat Pelepasan:</strong> <strong>Opsi A</strong> (PIC mengonfirmasi pembeli masuk gerbang tanpa laporan insiden) atau <strong>Opsi B</strong> (jendela pelaporan pasca-acara 48 jam berakhir tanpa sengketa terbuka).',
        '<strong>SLA Pencairan Normal:</strong> <strong>Maksimal 3×24 jam hari kerja</strong> setelah kondisi penyelesaian terpenuhi. Jika status berubah menjadi <code>DISPUTED</code>, pencairan otomatis dibekukan melewati batas 3×24 jam kerja.'
      ],
      refundTitle: 'Alur Pengembalian Dana & SLA Sengketa',
      refundLead: 'Jika pesanan dibatalkan atau klaim sengketa sah disetujui melalui Maker-Checker manusia, fungsi <code style="color:#f43f5e;">FinancialLedger.recordRefund()</code> membalikkan pencatatan kewajiban penjual dan memproses refund penuh/parsial melalui jalur resmi DOKU.',
      refundItems: [
        '<strong>Fase Pengumpulan Bukti:</strong> Maksimal <strong>5×24 jam kerja</strong> sejak status <code>DISPUTED</code> dibuka (bukti beli awal, log transfer resmi, foto/video ber-timestamp di gerbang venue, laporan PIC bila Opsi A, serta klarifikasi penjual).',
        '<strong>Fase Investigasi &amp; Keputusan (Maker-Checker Manusia):</strong> Maksimal <strong>7–14 hari kerja</strong> sejak bukti lengkap (bukan mesin otomatis; PIC bertugas &amp; penjual dilarang memutus sengketa miliknya).',
        '<strong>Eksekusi Akhir:</strong> Refund penuh/parsial via jalur resmi DOKU bila klaim sah, atau pelepasan dana maksimal <strong>3×24 jam hari kerja</strong> bila klaim ditolak.'
      ],
      regTitle: 'Catatan Kepatuhan & Regulasi',
      regBody: 'Proses pemeriksaan transaksi dan penyelesaian pembayaran oleh TIKUM dijalankan secara ketat melalui pencatatan buku besar administratif internal hingga verifikasi tiket selesai. Penerimaan pembayaran difasilitasi melalui mitra payment gateway resmi berizin Bank Indonesia sesuai regulasi yang berlaku.',
      faqs: [
        { q: 'Apakah dana saya disimpan di rekening escrow bank?', a: 'Bukan. Dana dikelola dalam sistem pembukuan berpasangan internal platform (FinancialLedger) dan baru dicairkan ke penjual maksimal 3×24 jam hari kerja setelah syarat penyelesaian terpenuhi tanpa sengketa.' },
        { q: 'Berapa lama proses investigasi dan penyelesaian sengketa?', a: 'Selama status DISPUTED, pencairan dibekukan. Pengumpulan bukti maksimal 5×24 jam kerja, diikuti investigasi manusia Maker-Checker 7–14 hari kerja sejak bukti lengkap; refund diproses lewat jalur resmi DOKU atau dana dilepas maksimal 3×24 jam hari kerja bila klaim ditolak.' }
      ]
    },
    en: {
      title: 'Funds Flow & Platform-Held Ledger Architecture | Tikum',
      description: 'Comprehensive documentation of TIKUM double-entry ledger funds flow: payment capture, seller payable holding, disbursal release, and refund SLA.',
      h1: 'Funds Flow & Ledger Governance',
      subtitle: 'Transparent fund movement governed by double-entry ledger controls without third-party bank escrow claims.',
      breadcrumb: 'Funds Flow',
      badge: 'Platform-Held Accounting Controls',
      archTitle: 'Honest Funds Flow Architecture',
      archBody: 'TIKUM enforces an internal <strong>platform-held double-entry accounting ledger</strong> (<code style="color:#38bdf8;">FinancialLedger</code>). When a buyer completes payment, funds are received into our payment gateway clearing balance and accounted for administratively.',
      nonBankTitle: 'Non-Banking Custody Clarification:',
      nonBankBody: 'Funds held under platform transaction controls are <strong>NOT stored in a third-party bank escrow account</strong>. TIKUM is not a licensed banking institution. All payment protection operates through strict internal ledger controls, conditional post-event seller disbursal rules, and fail-closed financial invariant checks.',
      ledgerTitle: 'Double-Entry Journal Accounts',
      ledgerLead: 'Every transaction strictly satisfies the mathematical double-entry balance invariant: <code style="color:#10b981;">sum(Debits) === sum(Credits)</code>.',
      ledgerCols: ['Account Code', 'Classification', 'Role in Funds Flow'],
      ledgerRows: [
        ['PAYMENT_GATEWAY_CLEARING', '#38bdf8', 'Asset / Receivable', 'Debited with gross buyer inflow upon payment gateway webhook confirmation.'],
        ['SELLER_PAYABLE_PENDING', '#f59e0b', 'Liability / Pending Payout', 'Credited with net seller proceeds; locked until event completion and dispute window expiration.'],
        ['PLATFORM_FEE_REVENUE', '#F3EBDD', 'Revenue', 'Credited with Dual-Tier V2 platform fee (6% Seller-Managed max IDR 300k/ticket or 9% Venue PIC max IDR 450k/ticket; min IDR 35,000).'],
        ['PROVIDER_FEE_EXPENSE', '#cbd5e1', 'Expense / Clearing', 'Credited with pass-through payment gateway processing fee (IDR 5,000).'],
        ['SETTLEMENT_CLEARING', '#a855f7', 'Clearing / Disbursal', 'Credited when seller payout is executed post-event, clearing the SELLER_PAYABLE liability.']
      ],
      releaseTitle: 'Release Conditions & Timeline',
      releaseItems: [
        '<strong>Release Trigger:</strong> <strong>Option A</strong> (Event PIC confirms gate entry with zero incidents) or <strong>Option B</strong> (48-hour post-event reporting window closes with no open dispute).',
        '<strong>Normal Payout SLA:</strong> <strong>Maximum 3×24 business hours</strong> after completion criteria are met. When <code>DISPUTED</code>, payout freezes automatically beyond the 3×24 business-hour SLA.'
      ],
      refundTitle: 'Refund Path & Dispute SLA',
      refundLead: 'If an order is cancelled or a buyer dispute is upheld via human Maker-Checker review, <code style="color:#f43f5e;">FinancialLedger.recordRefund()</code> reverses the seller payable liability and initiates a full or partial refund through official DOKU rails.',
      refundItems: [
        '<strong>Evidence Collection Phase:</strong> Up to <strong>5×24 business hours</strong> after <code>DISPUTED</code> opens (purchase proof, official transfer logs, timestamped gate photos/videos, PIC report for Option A, and seller response).',
        '<strong>Investigation &amp; Decision (Human Maker-Checker):</strong> Up to <strong>7–14 business days</strong> from complete evidence (not automated; assigned PICs and sellers cannot decide their own disputes).',
        '<strong>Final Execution:</strong> Full/partial refund via official DOKU rails if upheld, or seller payout release within <strong>3×24 business hours</strong> if rejected.'
      ],
      regTitle: 'Regulatory & Compliance Notice',
      regBody: 'Transaction verification and settlement processing by TIKUM operate strictly under internal double-entry administrative controls until ticket admission verification concludes. Fund collection and payment processing are facilitated through licensed payment gateway partners in compliance with Bank Indonesia regulations.',
      faqs: [
        { q: 'Is my money held in a bank escrow account?', a: 'No. Funds are managed under internal platform-held accounting ledger controls (FinancialLedger) and disbursed within a maximum of 3×24 business hours after completion criteria are satisfied without dispute.' },
        { q: 'How long does dispute investigation take?', a: 'While DISPUTED, payout stays frozen. Evidence collection runs up to 5×24 business hours, followed by 7–14 business days for human Maker-Checker investigation from complete evidence.' }
      ]
    },
    ms: {
      title: 'Aliran Dana & Seni Bina Lejar Pegangan Platform | Tikum',
      description: 'Dokumentasi aliran dana lejar berganda TIKUM: kutipan pembayaran, pegangan bayaran penjual, pelepasan dan SLA bayaran balik.',
      h1: 'Aliran Dana & Tadbir Urus Lejar',
      subtitle: 'Pergerakan dana telus yang ditadbir oleh kawalan lejar berganda tanpa dakwaan akaun escrow bank pihak ketiga.',
      breadcrumb: 'Aliran Dana',
      badge: 'Kawalan Perakaunan Pegangan Platform',
      archTitle: 'Seni Bina Aliran Dana Telus',
      archBody: 'TIKUM menguatkuasakan <strong>lejar perakaunan berganda pegangan platform</strong> dalaman (<code style="color:#38bdf8;">FinancialLedger</code>). Apabila pembeli membayar, dana diterima ke baki penjelasan gerbang pembayaran dan direkodkan secara pentadbiran.',
      nonBankTitle: 'Penjelasan Penjagaan Bukan Perbankan:',
      nonBankBody: 'Dana yang dipegang di bawah kawalan transaksi platform <strong>TIDAK disimpan dalam akaun escrow bank pihak ketiga</strong>. TIKUM bukan institusi perbankan berlesen.',
      ledgerTitle: 'Akaun Jurnal Lejar Berganda',
      ledgerLead: 'Setiap transaksi memenuhi keseimbangan matematik: <code style="color:#10b981;">Jumlah Debit === Jumlah Kredit</code>.',
      ledgerCols: ['Kod Akaun', 'Klasifikasi', 'Peranan dalam Aliran Dana'],
      ledgerRows: [
        ['PAYMENT_GATEWAY_CLEARING', '#38bdf8', 'Aset / Belum Terima', 'Didebitkan dengan jumlah pembayaran pembeli apabila webhook gerbang mengesahkan bayaran.'],
        ['SELLER_PAYABLE_PENDING', '#f59e0b', 'Liabiliti / Bayaran Tertunda', 'Dikreditkan dengan hasil bersih penjual sehingga acara selesai tanpa pertikaian.'],
        ['PLATFORM_FEE_REVENUE', '#F3EBDD', 'Hasil', 'Dikreditkan dengan yuran Dual-Tier V2 (6% maks IDR 300k/tiket atau 9% maks IDR 450k/tiket; min IDR 35,000).'],
        ['PROVIDER_FEE_EXPENSE', '#cbd5e1', 'Perbelanjaan / Penjelasan', 'Dikreditkan dengan yuran pemprosesan gerbang pembayaran rasmi (IDR 5,000).'],
        ['SETTLEMENT_CLEARING', '#a855f7', 'Penjelasan / Pelepasan', 'Dikreditkan apabila bayaran penjual dilaksanakan selepas acara tamat.']
      ],
      releaseTitle: 'Syarat & Garis Masa Pelepasan',
      releaseItems: [
        '<strong>Syarat Pelepasan:</strong> Pilihan A (pengesahan masuk oleh PIC tanpa insiden) atau Pilihan B (48 jam pasca-acara tanpa pertikaian terbuka).',
        '<strong>SLA Pelepasan Biasa:</strong> Maksimum 3×24 jam hari bekerja. Jika <code>DISPUTED</code>, pelepasan dibekukan secara automatik.'
      ],
      refundTitle: 'Laluan Bayaran Balik & SLA Pertikaian',
      refundLead: 'Jika pesanan dibatalkan atau pertikaian disahkan melalui Maker-Checker manusia, <code style="color:#f43f5e;">FinancialLedger.recordRefund()</code> membalikkan liabiliti dan memproses bayaran balik melalui saluran rasmi DOKU.',
      refundItems: [
        '<strong>Pengumpulan Bukti:</strong> Maksimum 5×24 jam bekerja sejak <code>DISPUTED</code>.',
        '<strong>Siasatan &amp; Keputusan (Maker-Checker Manusia):</strong> Maksimum 7–14 hari bekerja selepas bukti lengkap.',
        '<strong>Pelaksanaan Akhir:</strong> Bayaran balik penuh/separa melalui saluran rasmi DOKU, atau pelepasan dalam 3×24 jam hari bekerja jika ditolak.'
      ],
      regTitle: 'Notis Pematuhan & Kawal Selia',
      regBody: 'Pemprosesan pembayaran difasilitasi melalui rakan gerbang pembayaran berlesen mengikut peraturan Bank Indonesia.',
      faqs: [
        { q: 'Adakah wang saya disimpan di akaun escrow bank?', a: 'Tidak. Dana diurus dalam kawalan lejar perakaunan dalaman platform dan dilepaskan maksimum 3×24 jam hari bekerja selepas selesai tanpa pertikaian.' },
        { q: 'Berapa lamakah proses siasatan pertikaian?', a: 'Pengumpulan bukti maks. 5×24 jam bekerja dan siasatan manusia Maker-Checker 7–14 hari bekerja selepas bukti lengkap.' }
      ]
    },
    tl: {
      title: 'Daloy ng Pondo at Arkitektura ng Platform Ledger | Tikum',
      description: 'Dokumentasyon ng daloy ng pondo sa double-entry ledger ng TIKUM.',
      h1: 'Daloy ng Pondo at Pamamahala ng Ledger',
      subtitle: 'Malinaw na paggalaw ng pondo na pinamamahalaan ng double-entry ledger controls.',
      breadcrumb: 'Daloy ng Pondo',
      badge: 'Mga Kontrol sa Accounting ng Platform',
      archTitle: 'Malinaw na Arkitektura ng Daloy ng Pondo',
      archBody: 'Gumagamit ang TIKUM ng panloob na <strong>double-entry accounting ledger</strong> (<code style="color:#38bdf8;">FinancialLedger</code>) upang maitala nang malinaw ang bawat bayad ng mamimili.',
      nonBankTitle: 'Paglilinaw na Hindi Bangko ang Pangangalaga:',
      nonBankBody: 'Ang pondong hawak sa ilalim ng kontrol ng platform ay <strong>HINDI nakaimbak sa third-party bank escrow account</strong>. Ang TIKUM ay hindi isang bangko.',
      ledgerTitle: 'Mga Account sa Double-Entry Journal',
      ledgerLead: 'Ang bawat transaksyon ay sumusunod sa balanse: <code style="color:#10b981;">Kabuuang Debit === Kabuuang Credit</code>.',
      ledgerCols: ['Code ng Account', 'Klasipikasyon', 'Papel sa Daloy ng Pondo'],
      ledgerRows: [
        ['PAYMENT_GATEWAY_CLEARING', '#38bdf8', 'Asset / Receivable', 'Dine-debit ng kabuuang bayad ng mamimili kapag nakumpirma ng payment gateway webhook.'],
        ['SELLER_PAYABLE_PENDING', '#f59e0b', 'Liability / Pending Payout', 'Kine-credit ng netong kita ng nagbebenta hanggang matapos ang kaganapan nang walang alitan.'],
        ['PLATFORM_FEE_REVENUE', '#F3EBDD', 'Kita', 'Kine-credit ng Dual-Tier V2 fee (6% max IDR 300k/tiket o 9% max IDR 450k/tiket; min IDR 35,000).'],
        ['PROVIDER_FEE_EXPENSE', '#cbd5e1', 'Gastos / Clearing', 'Kine-credit ng bayarin sa pagproseso ng payment gateway (IDR 5,000).'],
        ['SETTLEMENT_CLEARING', '#a855f7', 'Clearing / Disbursal', 'Kine-credit kapag ipinadala na ang payout sa bank account ng nagbebenta.']
      ],
      releaseTitle: 'Mga Kundisyon at Takdang Panahon ng Paglabas',
      releaseItems: [
        '<strong>Paglabas ng Pondo:</strong> Option A (kumpirmasyon ng PIC nang walang insidente) o Option B (48 oras pagkatapos ng event nang walang alitan).',
        '<strong>Normal Payout SLA:</strong> Hanggang 3×24 oras ng trabaho. Kapag <code>DISPUTED</code>, awtomatikong naka-freeze ang payout.'
      ],
      refundTitle: 'Daloy ng Refund at Dispute SLA',
      refundLead: 'Kapag nakansela ang order o naaprubahan ang alitan sa human Maker-Checker review, ibinabalik ng <code style="color:#f43f5e;">FinancialLedger.recordRefund()</code> ang pondo sa opisyal na DOKU rail.',
      refundItems: [
        '<strong>Pagkuha ng Ebidensya:</strong> Hanggang 5×24 oras ng trabaho.',
        '<strong>Imbestigasyon (Maker-Checker):</strong> Hanggang 7–14 araw ng trabaho mula sa kumpletong ebidensya.',
        '<strong>Pinal na Aksyon:</strong> Full/partial refund sa opisyal na DOKU rail o payout release sa loob ng 3×24 oras ng trabaho.'
      ],
      regTitle: 'Paunawa sa Pagsunod sa Regulasyon',
      regBody: 'Ang pagproseso ng bayad ay pinapadali sa pamamagitan ng mga lisensyadong payment gateway partner alinsunod sa mga regulasyon ng Bank Indonesia.',
      faqs: [
        { q: 'Nakatago ba ang pera ko sa bank escrow account?', a: 'Hindi. Pinamamahalaan ang pondo sa panloob na accounting ledger ng platform (payout SLA hanggang 3×24 oras ng trabaho).' },
        { q: 'Gaano katagal ang imbestigasyon ng alitan?', a: 'Hanggang 5×24 oras ng trabaho para sa ebidensya at 7–14 araw ng trabaho para sa human Maker-Checker review.' }
      ]
    },
    th: {
      title: 'เส้นทางเงินและสถาปัตยกรรมบัญชีของแพลตฟอร์ม | Tikum',
      description: 'เอกสารแสดงเส้นทางเงินในระบบบัญชีคู่ของ TIKUM: การรับชำระเงิน การพักยอด การโอนให้ผู้ขาย และระยะเวลาการคืนเงิน',
      h1: 'เส้นทางเงินและการกำกับดูแลบัญชีแพลตฟอร์ม',
      subtitle: 'การเคลื่อนย้ายเงินที่โปร่งใสภายใต้ระบบควบคุมบัญชีคู่โดยไม่อ้างสิทธิ์บัญชีเอสโครว์ธนาคาร',
      breadcrumb: 'เส้นทางเงิน',
      badge: 'การควบคุมทางบัญชีของแพลตฟอร์ม',
      archTitle: 'สถาปัตยกรรมเส้นทางเงินที่โปร่งใส',
      archBody: 'TIKUM ใช้ระบบ<strong>บัญชีคู่ภายในแพลตฟอร์ม</strong> (<code style="color:#38bdf8;">FinancialLedger</code>) เมื่อผู้ซื้อชำระเงิน ยอดจะเข้าสู่ยอดหักบัญชีเกตเวย์และบันทึกในระบบควบคุมของแพลตฟอร์ม',
      nonBankTitle: 'คำชี้แจงเรื่องการเก็บรักษาเงินที่ไม่ใช่บัญชีธนาคาร:',
      nonBankBody: 'เงินที่พักไว้ภายใต้ระบบควบคุมของแพลตฟอร์ม<strong>ไม่ได้เก็บรักษาในบัญชีเอสโครว์ของธนาคารบุคคลที่สาม</strong> TIKUM ไม่ใช่สถาบันธนาคาร การคุ้มครองทั้งหมดดำเนินการผ่านระบบบัญชีปิดที่ตรวจสอบสมดุลอย่างเข้มงวด',
      ledgerTitle: 'ผังบัญชีคู่ (Double-Entry Journal Accounts)',
      ledgerLead: 'ทุกธุรกรรมต้องเป็นไปตามสมการสมดุลทางบัญชี: <code style="color:#10b981;">ยอดเดบิต === ยอดเครดิต</code>',
      ledgerCols: ['รหัสบัญชี', 'หมวดหมู่บัญชี', 'บทบาทในเส้นทางเงิน'],
      ledgerRows: [
        ['PAYMENT_GATEWAY_CLEARING', '#38bdf8', 'สินทรัพย์ / ลูกหนี้หักบัญชี', 'บันทึกเดบิตตามยอดชำระรวมเมื่อเกตเวย์ยืนยันการชำระเงินผ่าน Webhook'],
        ['SELLER_PAYABLE_PENDING', '#f59e0b', 'หนี้สิน / ยอดรอจ่ายผู้ขาย', 'บันทึกเครดิตยอดรับสุทธิของผู้ขาย และล็อกไว้จนจบงานโดยไม่มีข้อพิพาท'],
        ['PLATFORM_FEE_REVENUE', '#F3EBDD', 'รายได้ค่าบริการ', 'บันทึกเครดิตค่าบริการ Dual-Tier V2 (6% สูงสุด IDR 300k/ใบ หรือ 9% สูงสุด IDR 450k/ใบ; ขั้นต่ำ IDR 35,000)'],
        ['PROVIDER_FEE_EXPENSE', '#cbd5e1', 'ค่าใช้จ่ายเกตเวย์', 'บันทึกเครดิตค่าธรรมเนียมเกตเวย์ชำระเงิน (IDR 5,000 ต่อธุรกรรม)'],
        ['SETTLEMENT_CLEARING', '#a855f7', 'บัญชีหักล้างการโอนจ่าย', 'บันทึกเครดิตเมื่อโอนเงินเข้าบัญชีธนาคารของผู้ขายหลังจบงาน']
      ],
      releaseTitle: 'เงื่อนไขและกำหนดเวลาการโอนเงินให้ผู้ขาย',
      releaseItems: [
        '<strong>เงื่อนไขการโอนออก:</strong> ตัวเลือก A (Event PIC ยืนยันการเข้างานโดยไม่มีเหตุขัดข้อง) หรือตัวเลือก B (ครบ 48 ชั่วโมงหลังจบงานโดยไม่มีข้อพิพาท)',
        '<strong>ระยะเวลาโอนเงินปกติ:</strong> ไม่เกิน 3×24 ชั่วโมงทำการ หากมีสถานะ <code>DISPUTED</code> จะระงับการจ่ายเงินอัตโนมัติ'
      ],
      refundTitle: 'เส้นทางการคืนเงินและระยะเวลาดำเนินการ (SLA)',
      refundLead: 'หากคำสั่งซื้อถูกยกเลิกหรือข้อพิพาทได้รับการอนุมัติโดยเจ้าหน้าที่ Maker-Checker ฟังก์ชัน <code style="color:#f43f5e;">FinancialLedger.recordRefund()</code> จะคืนเงินผ่านช่องทาง DOKU อย่างเป็นทางการ',
      refundItems: [
        '<strong>การเก็บหลักฐาน:</strong> สูงสุด 5×24 ชั่วโมงทำการนับจากเปิดข้อพิพาท',
        '<strong>การตรวจสอบและตัดสิน (Maker-Checker):</strong> สูงสุด 7–14 วันทำการนับจากหลักฐานครบถ้วน (ไม่ใช่ระบบอัตโนมัติ)',
        '<strong>การดำเนินการขั้นสุดท้าย:</strong> คืนเงินเต็มจำนวนหรือบางส่วนผ่านช่องทาง DOKU หรือโอนจ่ายผู้ขายภายใน 3×24 ชั่วโมงทำการหากข้อพิพาทถูกปฏิเสธ'
      ],
      regTitle: 'หมายเหตุการปฏิบัติตามกฎระเบียบ',
      regBody: 'การรับชำระเงินดำเนินการผ่านพันธมิตร Payment Gateway ที่ได้รับอนุญาตตามกฎระเบียบของธนาคารกลางอินโดนีเซีย (Bank Indonesia)',
      faqs: [
        { q: 'เงินของฉันถูกเก็บไว้ในบัญชีเอสโครว์ของธนาคารหรือไม่?', a: 'ไม่ใช่ เงินถูกบันทึกในระบบบัญชีคู่ภายในแพลตฟอร์ม และโอนให้ผู้ขายภายในไม่เกิน 3×24 ชั่วโมงทำการเมื่อเสร็จสิ้นโดยไม่มีข้อพิพาท' },
        { q: 'การตรวจสอบข้อพิพาทใช้เวลานานเท่าใด?', a: 'เก็บหลักฐานสูงสุด 5×24 ชั่วโมงทำการ และตรวจสอบโดยเจ้าหน้าที่ Maker-Checker ภายใน 7–14 วันทำการหลังหลักฐานครบถ้วน' }
      ]
    }
  }
};

function getTrustCopy(section, lang) {
  return pickLocale(TRUST_PAGES_CONTENT[section], lang);
}

const SINGLE_PATH_DISPUTE_MATRIX = {
  id: {
    heading: 'Kalau ada kendala, ini jalurnya',
    subtitle: 'Pencairan normal maks. 3×24 jam hari kerja (Opsi A konfirmasi PIC / Opsi B 48 jam pasca-acara tanpa sengketa). Saat DISPUTED, pencairan dibekukan melewati 3×24 jam kerja: bukti maks. 5×24 jam kerja, investigasi manusia Maker-Checker 7–14 hari kerja.',
    prelaunchNotice: 'Mode pra-peluncuran: pendaftaran tiket sudah dibuka, sementara transaksi pembayaran dan penahanan dana baru aktif setelah persetujuan mitra pembayaran berizin BI.',
    colScenario: 'Situasi / Kendala',
    colPath: 'Jalur Penanganan Tunggal',
    colOutcome: 'Keputusan Dana',
    picHighlightBadge: 'Pendampingan Event PIC: Jabodetabek & Bandung — kota lain segera menyusul',
    suratKuasaCta: 'Buat Surat Kuasa →',
    rows: [
      {
        code: 'SELLER_TRANSFER_FAILURE',
        scenario: 'Penjual tidak menyerahkan tiket',
        path: 'Pesanan dibatalkan dan pengembalian dana diproses penuh ke pembeli setelah pembayaran live aktif.',
        outcome: 'Pengembalian penuh ke pembeli setelah pembayaran live aktif.'
      },
      {
        code: 'GATE_REJECTED_PIC',
        scenario: 'Tiket ditolak di pintu masuk',
        path: 'Untuk acara berlayanan PIC di Jabodetabek dan Bandung, tim kami di Titik Kumpul membantu mendokumentasikan kejadian di lokasi sebagai bukti tinjauan. Untuk kota lain atau transfer mandiri, ajukan laporan dengan foto bukti penolakan dan waktu kejadian agar segera ditinjau tim kami. (Keputusan resmi masuk atau tidaknya penonton tetap berada di tangan promotor dan venue.)',
        outcome: 'Ditinjau berbasis bukti lokasi; pengembalian penuh jika penolakan terverifikasi.',
        highlight: true
      },
      {
        code: 'CATEGORY_MISMATCH',
        scenario: 'Kategori tiket lebih rendah dari listing',
        path: 'Jika tiket tetap digunakan dan selisih kategorinya terbukti, pengembalian dihitung dari selisih harga sesuai bukti pesanan.',
        outcome: 'Pengembalian selisih harga sesuai bukti pesanan.'
      },
      {
        code: 'PROMOTER_CANCELLED',
        scenario: 'Acara dibatalkan promotor',
        path: 'Pembeli mendapat pengembalian dana sesuai kebijakan acara yang berlaku, tanpa penalti bagi penjual.',
        outcome: 'Refund sesuai kebijakan acara; tanpa penalti bagi penjual.'
      },
      {
        code: 'EVENT_POSTPONED',
        scenario: 'Tanggal acara diundur',
        path: 'Tiket tetap mengikuti jadwal baru yang diumumkan promotor. Jika jadwal baru tidak memungkinkan, ikuti opsi penyelesaian pada halaman pesanan.',
        outcome: 'Mengikuti jadwal baru atau opsi pada halaman pesanan.'
      },
      {
        code: 'BUYER_NO_SHOW',
        scenario: 'Pembeli berhalangan hadir',
        path: 'Tiket yang valid tidak dapat dikembalikan karena perubahan rencana pribadi. Kamu bisa mendaftarkannya kembali sebelum jendela penjualan ditutup.',
        outcome: 'Tidak dapat dikembalikan; dapat didaftarkan kembali sebelum batas waktu.'
      }
    ]
  },
  en: {
    heading: 'If something goes wrong, here is the path',
    subtitle: 'Normal payout SLA is max 3×24 business hours (Option A PIC confirmation / Option B 48h post-event with no open dispute). When DISPUTED, payout freezes past 3×24 business hours: max 5×24 business hours evidence collection, 7–14 business days human Maker-Checker investigation.',
    prelaunchNotice: 'Pre-launch mode: ticket listing is open, while online payments and fund holding activate only after approval by our Bank Indonesia–licensed payment partner.',
    colScenario: 'Scenario',
    colPath: 'Single Resolution Path',
    colOutcome: 'Fund Outcome',
    picHighlightBadge: 'Event PIC Assistance: Jabodetabek & Bandung — other cities coming soon',
    suratKuasaCta: 'Create Surat Kuasa →',
    rows: [
      {
        code: 'SELLER_TRANSFER_FAILURE',
        scenario: 'Seller does not hand over the ticket',
        path: 'Order is cancelled and a full refund is processed to the buyer once live payments are active.',
        outcome: 'Full buyer refund once live payments are active.'
      },
      {
        code: 'GATE_REJECTED_PIC',
        scenario: 'Ticket rejected at the entrance',
        path: 'For PIC-covered events in Jabodetabek and Bandung, our Meeting Point team helps document the incident on site for review. For other cities or self-transfer, submit a report with rejection photos and timestamp for prompt review. (Final admission decisions always rest with the promoter and venue.)',
        outcome: 'Evidence-based review; full refund if rejection is verified.',
        highlight: true
      },
      {
        code: 'CATEGORY_MISMATCH',
        scenario: 'Ticket category is lower than listed',
        path: 'If the ticket is still used and the category gap is proven, the refund equals the price difference based on order proof.',
        outcome: 'Refund of verified price difference.'
      },
      {
        code: 'PROMOTER_CANCELLED',
        scenario: 'Event cancelled by promoter',
        path: 'Buyers receive a refund according to applicable event policy, with zero penalty to the seller.',
        outcome: 'Refund per event policy; no seller penalty.'
      },
      {
        code: 'EVENT_POSTPONED',
        scenario: 'Event date postponed',
        path: 'Tickets stay valid for the new schedule announced by the promoter. If the new date does not work, follow the resolution options on your order page.',
        outcome: 'Follows new date or order-page options.'
      },
      {
        code: 'BUYER_NO_SHOW',
        scenario: 'Buyer unable to attend',
        path: 'Valid tickets cannot be refunded for personal schedule changes. You may relist before the selling window closes.',
        outcome: 'Non-refundable; may be relisted before cutoff.'
      }
    ]
  },
  ms: {
    heading: 'Jika ada masalah, ini laluannya',
    subtitle: 'Setiap isu mempunyai aliran penyelesaian yang jelas berasaskan bukti transaksi, bukan sekadar disuruh menghubungi admin.',
    prelaunchNotice: 'Mod pra-pelancaran: pendaftaran tiket sudah dibuka, manakala pembayaran dan penahanan dana aktif selepas kelulusan rakan pembayaran berlesen BI.',
    colScenario: 'Situasi / Isu',
    colPath: 'Laluan Penyelesaian Tunggal',
    colOutcome: 'Keputusan Dana',
    picHighlightBadge: 'Bantuan Event PIC: Jabodetabek & Bandung — bandar lain akan menyusul',
    suratKuasaCta: 'Buat Surat Kuasa →',
    rows: [
      { code: 'SELLER_TRANSFER_FAILURE', scenario: 'Penjual tidak menyerahkan tiket', path: 'Pesanan dibatalkan dan bayaran balik penuh diproses selepas pembayaran live aktif.', outcome: 'Bayaran balik penuh selepas pembayaran live aktif.' },
      { code: 'GATE_REJECTED_PIC', scenario: 'Tiket ditolak di pintu masuk', path: 'Untuk acara berlayanan PIC di Jabodetabek dan Bandung, pasukan kami di Titik Pertemuan membantu dokumentasi di lokasi. Untuk bandar lain atau pindahan kendiri, hantar foto bukti penolakan dan masa kejadian. (Keputusan kemasukan rasmi kekal pada penganjur dan venue.)', outcome: 'Semakan bukti lokasi; bayaran balik penuh jika disahkan.', highlight: true },
      { code: 'CATEGORY_MISMATCH', scenario: 'Kategori tiket lebih rendah daripada listing', path: 'Jika tiket tetap digunakan dan perbezaan kategori terbukti, bayaran balik dikira daripada perbezaan harga.', outcome: 'Bayaran balik perbezaan harga mengikut bukti pesanan.' },
      { code: 'PROMOTER_CANCELLED', scenario: 'Acara dibatalkan penganjur', path: 'Pembeli menerima bayaran balik mengikut polisi acara tanpa penalti kepada penjual.', outcome: 'Bayaran balik ikut polisi acara; tiada penalti penjual.' },
      { code: 'EVENT_POSTPONED', scenario: 'Tarikh acara ditunda', path: 'Tiket kekal mengikut jadual baharu penganjur. Jika tidak sesuai, ikuti pilihan penyelesaian di halaman pesanan.', outcome: 'Mengikut jadual baharu atau pilihan halaman pesanan.' },
      { code: 'BUYER_NO_SHOW', scenario: 'Pembeli tidak dapat hadir', path: 'Tiket sah tidak boleh dipulangkan kerana perubahan rancangan peribadi. Anda boleh menyenaraikannya semula sebelum tetingkap ditutup.', outcome: 'Tidak boleh dipulangkan; boleh disenaraikan semula.' }
    ]
  },
  tl: {
    heading: 'Kung may aberya, ito ang malinaw na proseso',
    subtitle: 'Bawat problema ay may malinaw na hakbang batay sa ebidensya ng transaksyon, hindi lang basta ituturo sa admin.',
    prelaunchNotice: 'Pre-launch mode: bukas ang paglilista ng tiket, habang ang online payment at fund holding ay magiging aktibo matapos aprubahan ng payment partner na lisensyado ng BI.',
    colScenario: 'Sitwasyon',
    colPath: 'Nag-iisang Proseso ng Solusyon',
    colOutcome: 'Desisyon sa Pondo',
    picHighlightBadge: 'Tulong ng Event PIC: Jabodetabek at Bandung — susunod ang ibang lungsod',
    suratKuasaCta: 'Gumawa ng Surat Kuasa →',
    rows: [
      { code: 'SELLER_TRANSFER_FAILURE', scenario: 'Hindi ibinigay ng nagbebenta ang tiket', path: 'Kakanselahin ang order at ipoproseso ang buong refund kapag aktibo na ang live payment.', outcome: 'Buong refund sa mamimili kapag live na ang bayad.' },
      { code: 'GATE_REJECTED_PIC', scenario: 'Tinanggihan ang tiket sa gate', path: 'Para sa mga event na may PIC sa Jabodetabek at Bandung, tumutulong ang team sa Meeting Point sa pagdokumento. Para sa ibang lungsod, magpadala ng larawan at oras ng pagtanggi. (Ang pinal na desisyon sa pagpasok ay nasa promoter at venue.)', outcome: 'Susuriin batay sa ebidensya; buong refund kung napatunayan.', highlight: true },
      { code: 'CATEGORY_MISMATCH', scenario: 'Mas mababa ang kategorya ng tiket', path: 'Kung ginamit pa rin ang tiket at napatunayan ang agwat sa kategorya, ang refund ay katumbas ng diperensya sa presyo.', outcome: 'Refund ng diperensya sa presyo.' },
      { code: 'PROMOTER_CANCELLED', scenario: 'Kinansela ng promoter ang event', path: 'Matatanggap ng mamimili ang refund ayon sa patakaran ng event, nang walang parusa sa nagbebenta.', outcome: 'Refund ayon sa polisiya; walang parusa sa nagbebenta.' },
      { code: 'EVENT_POSTPONED', scenario: 'Na-reschedule ang petsa ng event', path: 'Nananatiling balido ang tiket sa bagong iskedyul. Kung hindi puwede, sundin ang opsyon sa page ng order.', outcome: 'Susunod sa bagong iskedyul o opsyon sa order page.' },
      { code: 'BUYER_NO_SHOW', scenario: 'Hindi makakadalo ang mamimili', path: 'Hindi refundable ang balidong tiket dahil sa personal na pagbabago. Maaari mo itong ilista muli bago magsara ang selling window.', outcome: 'Hindi refundable; puwedeng ilista muli.' }
    ]
  },
  th: {
    heading: 'หากมีปัญหา นี่คือขั้นตอนที่ชัดเจน',
    subtitle: 'ทุกปัญหามีแนวทางจัดการที่ชัดเจนตามหลักฐานธุรกรรม ไม่ใช่แค่บอกให้ติดต่อแอดมิน',
    prelaunchNotice: 'โหมดก่อนเปิดใช้งานจริง: เปิดให้ลงทะเบียนบัตรแล้ว ส่วนการชำระเงินและพักเงินจะเปิดใช้งานหลังได้รับการอนุมัติจากพันธมิตรชำระเงินที่ได้รับใบอนุญาตจาก BI',
    colScenario: 'สถานการณ์ / ปัญหา',
    colPath: 'ขั้นตอนการจัดการแบบตรงจุด',
    colOutcome: 'ผลลัพธ์ด้านการเงิน',
    picHighlightBadge: 'บริการช่วยดูแลโดย Event PIC: Jabodetabek และ Bandung — เมืองอื่นเร็ว ๆ นี้',
    suratKuasaCta: 'สร้าง Surat Kuasa →',
    rows: [
      { code: 'SELLER_TRANSFER_FAILURE', scenario: 'ผู้ขายไม่ส่งมอบบัตร', path: 'ยกเลิกคำสั่งซื้อและคืนเงินเต็มจำนวนให้ผู้ซื้อเมื่อระบบชำระเงินจริงเปิดใช้งาน', outcome: 'คืนเงินเต็มจำนวนเมื่อระบบชำระเงินพร้อม' },
      { code: 'GATE_REJECTED_PIC', scenario: 'บัตรถูกปฏิเสธที่ประตูเข้างาน', path: 'สำหรับงานที่มี PIC ใน Jabodetabek และ Bandung ทีมที่จุดนัดพบจะช่วยเก็บหลักฐานหน้างาน ส่วนเมืองอื่นหรือการส่งมอบเองให้ส่งรูปหลักฐานและเวลาเพื่อตรวจสอบ (การตัดสินสิทธิ์เข้างานขั้นสุดท้ายเป็นของผู้จัดและสถานที่จัดงาน)', outcome: 'ตรวจสอบจากหลักฐานจริง คืนเงินเต็มจำนวนหากยืนยันได้', highlight: true },
      { code: 'CATEGORY_MISMATCH', scenario: 'ประเภทบัตรต่ำกว่าที่ระบุไว้', path: 'หากยังใช้บัตรเข้างานและพิสูจน์ส่วนต่างได้ จะคืนเงินตามส่วนต่างราคาที่ปรากฏในหลักฐานคำสั่งซื้อ', outcome: 'คืนเงินตามส่วนต่างราคา' },
      { code: 'PROMOTER_CANCELLED', scenario: 'ผู้จัดงานยกเลิกงาน', path: 'ผู้ซื้อได้รับเงินคืนตามนโยบายของงาน โดยไม่มีค่าปรับสำหรับผู้ขาย', outcome: 'คืนเงินตามนโยบายงาน ไม่มีค่าปรับผู้ขาย' },
      { code: 'EVENT_POSTPONED', scenario: 'เลื่อนวันจัดงาน', path: 'บัตรยังคงใช้ได้ตามกำหนดการใหม่ หากไม่สะดวกให้ทำตามตัวเลือกแก้ไขในหน้าคำสั่งซื้อ', outcome: 'ตามกำหนดการใหม่หรือตัวเลือกในหน้าคำสั่งซื้อ' },
      { code: 'BUYER_NO_SHOW', scenario: 'ผู้ซื้อไม่สามารถไปร่วมงานได้', path: 'บัตรที่ถูกต้องไม่สามารถคืนเงินได้จากการเปลี่ยนแผนส่วนตัว สามารถนำมาลงขายใหม่ก่อนปิดรับได้', outcome: 'ไม่คืนเงิน สามารถลงขายใหม่ได้' }
    ]
  },
  vi: {
    heading: 'Khi có sự cố, đây là quy trình rõ ràng',
    subtitle: 'Mỗi vấn đề đều có hướng xử lý cụ thể dựa trên bằng chứng giao dịch, không chỉ là hướng dẫn chung chung liên hệ admin.',
    prelaunchNotice: 'Chế độ tiền ra mắt: đã mở đăng vé; thanh toán trực tuyến và tạm giữ tiền chỉ hoạt động sau khi được đối tác thanh toán được BI cấp phép phê duyệt.',
    colScenario: 'Tình huống',
    colPath: 'Quy trình xử lý duy nhất',
    colOutcome: 'Kết quả dòng tiền',
    picHighlightBadge: 'Hỗ trợ Event PIC: Jabodetabek & Bandung — các thành phố khác sắp triển khai',
    suratKuasaCta: 'Tạo Surat Kuasa →',
    rows: [
      { code: 'SELLER_TRANSFER_FAILURE', scenario: 'Người bán không giao vé', path: 'Đơn hàng được hủy và hoàn tiền đầy đủ cho người mua khi thanh toán trực tuyến hoạt động.', outcome: 'Hoàn tiền đầy đủ khi thanh toán live hoạt động.' },
      { code: 'GATE_REJECTED_PIC', scenario: 'Vé bị từ chối tại cổng vào', path: 'Với sự kiện có PIC tại Jabodetabek và Bandung, đội ngũ tại điểm hẹn hỗ trợ ghi nhận hiện trường. Với thành phố khác hoặc tự chuyển vé, hãy gửi ảnh và thời điểm bị từ chối để xét duyệt. (Quyết định cuối cùng về quyền vào cổng thuộc về ban tổ chức và địa điểm.)', outcome: 'Xét duyệt dựa trên bằng chứng; hoàn tiền đủ nếu xác minh.', highlight: true },
      { code: 'CATEGORY_MISMATCH', scenario: 'Hạng vé thấp hơn tin đăng', path: 'Nếu vẫn sử dụng vé và chứng minh được chênh lệch hạng vé, hoàn tiền theo đúng chênh lệch giá trên đơn.', outcome: 'Hoàn phần chênh lệch giá theo bằng chứng.' },
      { code: 'PROMOTER_CANCELLED', scenario: 'Ban tổ chức hủy sự kiện', path: 'Người mua được hoàn tiền theo chính sách sự kiện áp dụng, không phạt người bán.', outcome: 'Hoàn tiền theo chính sách sự kiện; không phạt người bán.' },
      { code: 'EVENT_POSTPONED', scenario: 'Sự kiện bị dời ngày', path: 'Vé tiếp tục áp dụng theo lịch mới của ban tổ chức. Nếu không thể tham dự, làm theo tùy chọn trên trang đơn hàng.', outcome: 'Theo lịch mới hoặc tùy chọn trang đơn hàng.' },
      { code: 'BUYER_NO_SHOW', scenario: 'Người mua không thể tham dự', path: 'Vé hợp lệ không hoàn tiền do thay đổi kế hoạch cá nhân. Bạn có thể đăng bán lại trước khi đóng thời hạn.', outcome: 'Không hoàn tiền; có thể đăng bán lại.' }
    ]
  },
  zh: {
    heading: '遇到问题时，请按这条路径处理',
    subtitle: '每类异常都有基于交易凭证的明确处理流程，而不是只让你去联系客服。',
    prelaunchNotice: '预上线模式：已开放挂单登记；在线支付与资金暂存将在印尼央行（BI）持牌支付合作伙伴批准后正式启用。',
    colScenario: '异常场景',
    colPath: '单一处理路径',
    colOutcome: '资金处理结果',
    picHighlightBadge: 'Event PIC 现场协助：Jabodetabek 与 Bandung — 其他城市即将开放',
    suratKuasaCta: '创建 Surat Kuasa →',
    rows: [
      { code: 'SELLER_TRANSFER_FAILURE', scenario: '卖家未交付门票', path: '订单取消，并在实时支付启用后向买家全额退款。', outcome: '实时支付启用后全额退还买家。' },
      { code: 'GATE_REJECTED_PIC', scenario: '门票在入场口被拒', path: 'Jabodetabek 与 Bandung 覆盖场次由集合点团队现场协助记录凭证；其他城市或自行交接请提交拒入照片及时间以便核查。（最终是否放行由主办方与场馆决定。）', outcome: '基于现场证据核查；核实后全额退款。', highlight: true },
      { code: 'CATEGORY_MISMATCH', scenario: '门票等级低于挂单描述', path: '如仍使用门票且等级差异属实，按订单凭证退还对应差价。', outcome: '按订单凭证退还差价。' },
      { code: 'PROMOTER_CANCELLED', scenario: '主办方取消活动', path: '买家按适用活动政策获得退款，不对卖家处以罚金。', outcome: '按活动政策退款；卖家无罚金。' },
      { code: 'EVENT_POSTPONED', scenario: '活动日期延期', path: '门票顺延至主办方公布的新日期。如不便参加，请按订单页选项处理。', outcome: '顺延新日期或按订单页选项处理。' },
      { code: 'BUYER_NO_SHOW', scenario: '买家无法到场', path: '有效门票不因个人行程变化退款。你可在销售窗口关闭前重新挂售。', outcome: '不可退款；可在截止前重新挂售。' }
    ]
  }
};

function getSinglePathDisputeMatrix(lang) {
  return pickLocale(SINGLE_PATH_DISPUTE_MATRIX, lang);
}

module.exports = {
  TRUST_PAGES_CONTENT,
  SINGLE_PATH_DISPUTE_MATRIX,
  getTrustCopy,
  getSinglePathDisputeMatrix
};
