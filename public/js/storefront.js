(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const search = $('searchInput'), locationFilter = $('cityFilter'), time = $('dateFilter');
  const category = $('categoryFilter'), sort = $('sortFilter'), status = $('catalogStatus');
  const language = $('storeLanguage'), params = new URLSearchParams(location.search);
  const fallback = '/assets/storefront-fallback.svg';
  const countries = { ID:'IDR', SG:'SGD', MY:'MYR', TH:'THB', PH:'PHP', VN:'VND' };
  const copyKeys = ['how','login','sell','browse','account','faq','lightMode','title','subtitle','search','location','time','nextWeek','month','horizon','category','music','sports','demand','soon','cheapest','archive','spotlight','upcoming','loading','retry','closing','sellNow','deal','terms','privacy','placeholder','empty','error','from','details','prelaunch','live','high'];
  const translations = {
    id: 'Cara Kerja|Masuk|Jual Tiket|Jelajah Event|Tiket & Akun Saya|FAQ & Bantuan|Terang|Jual Beli Tiket Tanpa Khawatir.|Harga wajar, terverifikasi, aman sampai masuk venue.|Cari|Lokasi|Waktu|Minggu Depan|Bulan Ini|4 Bulan Ke Depan|Kategori|Konser|Olahraga|Paling Dicari|Tanggal Terdekat|Harga Termurah|Arsip|Sedang Dicari / Sold Out|Event Mendatang|Memuat event…|Coba lagi|Punya tiket yang batal dipakai?|Jual Tiket Sekarang|Amankan Deal Sosmed|Syarat & Ketentuan|Privasi|Cari konser, artis, venue, atau kota...|Tidak ada event yang cocok. Ubah pencarian atau filter.|Katalog tidak dapat dimuat.|Mulai|Lihat info tiket|Ajukan listing dengan harga wajar. Checkout dan pembayaran belum tersedia.|Pasang di TIKUM dengan harga wajar. Pembayaran aman lewat escrow.|High Demand',
    en: 'How It Works|Sign In|Sell Tickets|Explore Events|My Tickets and Account|FAQ and Help|Light Theme|Buy and Sell Tickets with Confidence.|Fair prices, verified tickets, and safer entry.|Search|Location|Time|Next Week|This Month|Next 4 Months|Category|Concert|Sports|Most Wanted|Soonest|Lowest Price|Archive|Most Wanted / Sold Out|Upcoming Events|Loading events…|Try again|Have a ticket you can\'t use?|Sell Tickets Now|Secure a Social Deal|Terms & Conditions|Privacy|Search concerts, artists, venues, or cities...|No matching events. Change your search or filters.|The catalog couldn\'t load.|From|See ticket info|Submit a listing at a fair price. Checkout and payments are not available yet.|List on TIKUM at a fair price. Secure payment with escrow.|High Demand',
    ms: 'Cara Kerja|Log Masuk|Jual Tiket|Jelajah Acara|Ejen Tiket dan Akaun Saya|Soalan Lazim dan Bantuan|Tema Terang|Jual Beli Tiket Tanpa Risau.|Harga berpatutan, disahkan, selamat hingga ke venue.|Cari|Lokasi|Masa|Minggu Depan|Bulan Ini|4 Bulan Akan Datang|Kategori|Konsert|Sukan|Paling Dicari|Tarikh Terdekat|Harga Terendah|Arkib|Paling Dicari / Habis Dijual|Acara Akan Datang|Memuatkan acara…|Cuba lagi|Ada tiket yang tidak digunakan?|Jual Tiket Sekarang|Lindungi Urusan Media Sosial|Terma dan Syarat|Privasi|Cari konsert, artis, venue atau bandar...|Tiada acara yang sepadan. Ubah carian atau penapis.|Katalog tidak dapat dimuatkan.|Dari|Lihat maklumat tiket|Hantar penyenaraian pada harga berpatutan. Pembayaran belum tersedia.|Senaraikan di TIKUM pada harga berpatutan. Bayaran dilindungi oleh escrow.|Permintaan Tinggi',
    tl: 'Paano Ito Gumagana|Mag-sign in|Magbenta ng Ticket|Mag-explorer ng mga Event|Aking Mga Ticket at Account|FAQ at Tulong|Matingkad na Tema|Bumili at Magbenta ng Ticket nang Panatag.|Patas na presyo, beripikadong ticket, mas ligtas na pagpasok.|Maghanap|Lokasyon|Oras|Susunod na Linggo|Ngayong Buwan|Susunod na 4 na Buwan|Kategorya|Konsiyerto|Palakasan|Pinakahinahanap|Pinakamalapit na Petsa|Pinakamababang Presyo|Arkibo|Pinakahinahanap / Ubos Na|Mga Paparating na Event|Naglo-load ng mga event…|Subukan muli|May ticket na hindi mo magagamit?|Ibenta ang Ticket Ngayon|Protektahan ang Social Deal|Mga Tuntunin|Privacy|Maghanap ng konsiyerto, artist, venue o lungsod...|Walang tumugmang event. Baguhin ang paghahanap o filter.|Hindi ma-load ang katalogo.|Mula|Tingnan ang impormasyon|Magsumite ng listing sa patas na presyo. Hindi pa available ang checkout at pagbabayad.|Maglista sa TIKUM sa patas na presyo. Ligtas ang bayad gamit ang escrow.|Mataas ang Demand',
    th: 'วิธีใช้งาน|เข้าสู่ระบบ|ขายบัตร|ค้นหางาน|ตั๋วและบัญชีของฉัน|คำถามที่พบบ่อย|ความช่วยเหลือ|ธีมสว่าง|ซื้อขายบัตรอย่างมั่นใจ|ราคายุติธรรม ตรวจสอบแล้ว เข้างานได้อย่างอุ่นใจ|ค้นหา|สถานที่|เวลา|สัปดาห์หน้า|เดือนนี้|4 เดือนข้างหน้า|หมวดหมู่|คอนเสิร์ต|กีฬา|ยอดนิยม|วันที่ใกล้ที่สุด|ราคาต่ำสุด|คลังงาน|งานที่กำลังจะมาถึง|กำลังโหลดงาน…|ลองอีกครั้ง|มีบัตรที่ไม่ได้ใช้ไหม?|ขายบัตรเลย|ปกป้องดีลโซเชียล|ข้อกำหนดและเงื่อนไข|ความเป็นส่วนตัว|ค้นหาคอนเสิร์ต ศิลปิน สถานที่ หรือเมือง...|ไม่พบงาน ลองเปลี่ยนคำค้นหาหรือตัวกรอง|โหลดแคตตาล็อกไม่ได้|เริ่มต้น|ดูข้อมูลบัตร|ส่งรายการขายในราคายุติธรรม ยังไม่เปิดชำระเงิน|ลงขายบน TIKUM ในราคายุติธรรม ชำระเงินปลอดภัยผ่านเอสโครว์|ความต้องการสูง'
  };
  let lang = params.get('lang') || params.get('locale');
  try { lang ||= localStorage.getItem('tikum_locale'); } catch (_) { /* storage unavailable */ }
  if (!Object.hasOwn(translations, lang)) lang = 'id';
  const copy = Object.fromEntries(copyKeys.map((key, index) => [key, translations[lang].split('|')[index]]));
  const locale = {id:'id-ID', en:'en-GB', ms:'ms-MY', tl:'fil-PH', th:'th-TH'}[lang];
  const dateFormat = new Intl.DateTimeFormat(locale, { day:'numeric', month:'short', year:'numeric', calendar:'gregory', timeZone:'UTC' });
  document.documentElement.lang = language.value = lang;
  for (const item of document.querySelectorAll('[data-copy]')) item.textContent = copy[item.dataset.copy];
  for (const [input, key] of [[search,'search'],[locationFilter,'location'],[time,'time'],[category,'category'],[sort,'demand']]) input.setAttribute('aria-label', copy[key]);
  search.placeholder = copy.placeholder;
  search.value = params.get('q') || '';

  function localLink(path) {
    const url = new URL(path, location.origin);
    if (lang !== 'id' || params.has('lang') || params.has('locale')) url.searchParams.set('lang', lang);
    return url.pathname + url.search + url.hash;
  }
  document.querySelectorAll('a[href^="/"]').forEach(a => { a.href = localLink(a.getAttribute('href')); });
  language.addEventListener('change', () => {
    try { localStorage.setItem('tikum_locale', language.value); } catch (_) { /* storage unavailable */ }
    document.cookie = `tikum_locale=${language.value};path=/;max-age=31536000;SameSite=Lax`;
    const url = new URL(location.href);
    url.searchParams.set('lang', language.value);
    location.assign(url);
  });

  let events = [], today, windowEnd, state = 'loading';
  const day = value => /^\d{4}-\d{2}-\d{2}$/.test(value || '') ? Date.parse(`${value}T00:00:00Z`) : NaN;
  const wibDate = value => Number.isFinite(Date.parse(value)) ? new Date(Date.parse(value) + 25200000).toISOString().slice(0, 10) : '';
  const text = value => String(value ?? '').toLocaleLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '');
  const sold = e => e.ticket_status === 'SOLD_OUT';
  const spotlight = e => e.routing_bucket === 'HERO_PAGE' || sold(e) || e.ticket_status === 'PARTIAL_SOLD_OUT_HIGH_DEMAND' || e.high_demand === true || e.metadata?.high_demand === true;
  const demand = e => Number(e.demand_count ?? e.demand_score ?? e.popularity_score) || 0;
  const dateSort = (a,b) => day(a.storeDate) - day(b.storeDate);
  const demandSort = (a,b) => demand(b) - demand(a) || dateSort(a,b);
  const priceRank = e => Number(e.storefront_reference_price?.sort_idr) || Infinity;
  const title = e => e.title || e.canonical_name || e.name || e.slug;
  function matchesCategory(e) {
    if (!category.value) return true;
    const kinds = [e.category, e.event_type, e.category_group].filter(Boolean).join(' ').toUpperCase();
    const patterns = { music:/\b(MUSIC|CONCERT|KONSER)\b/, festival:/FESTIVAL/, comedy:/COMEDY|STAND.?UP|KOMEDI/, sports:/SPORT|OLAHRAGA|FOOTBALL|BASKET|BADMINTON|SOCCER|FUTSAL/ };
    return patterns[category.value].test(kinds);
  }
  function matches(e) {
    const query = text(search.value).trim().split(/\s+/);
    const haystack = text([title(e),e.artist,e.artists,e.venue,e.venue_name,e.city,e.country].flat().join(' '));
    const place = locationFilter.value;
    if (!query.every(token => haystack.includes(token)) || !matchesCategory(e)) return false;
    if (place && (place.length === 2 ? e.country_code !== place : !text(`${e.city} ${e.region || ''} ${e.venue_province || ''}`).includes(text(place)) &&
      !(place === 'Bali' && /denpasar|badung|gianyar|ubud|nusa dua|kuta|tabanan|canggu|buleleng|sanur/i.test(e.city)))) return false;
    const days = (day(e.storeDate) - day(today)) / 86400000;
    if (time.value === 'week') {
      const nextMonday = 7 - ((new Date(day(today)).getUTCDay() + 6) % 7);
      return days >= nextMonday && days < nextMonday + 7;
    }
    if (time.value === 'month') return e.storeDate.slice(0,7) === today.slice(0,7);
    if (time.value === 'horizon') return e.storeDate <= windowEnd;
    return true;
  }
  function node(tag, cls, content) {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (content) el.textContent = content;
    return el;
  }
  function card(e) {
    const link = node('a','store-card');
    link.href = localLink(`/events/${encodeURIComponent(e.slug)}`);
    const poster = node('div','store-media');
    const img = node('img');
    img.width = 640; img.height = 360; img.loading = 'lazy'; img.decoding = 'async'; img.alt = '';
    img.referrerPolicy = 'no-referrer';
    const official = ['OFFICIAL_PROMOTER','PRIMARY_TICKETING','CLOUD_MIRROR'].includes(e.image_origin_type) && !e.is_fallback_image;
    const src = official && [e.poster_url, e.image_url, e.banner_url].find(url => /^https:\/\//i.test(url || ''));
    if (src) img.addEventListener('error', () => { img.src = fallback; }, { once:true });
    img.src = src || fallback;
    poster.append(img);
    if (spotlight(e)) poster.append(node('span', sold(e) ? 'store-badge sold' : 'store-badge', sold(e) ? 'SOLD OUT' : copy.high));
    const p = e.storefront_reference_price;
    const money = p && Object.values(countries).includes(p.currency) && Number(p.amount) > 0
      ? new Intl.NumberFormat(locale, { style:'currency', currency:p.currency, currencyDisplay:p.currency === 'IDR' ? 'symbol' : 'code', maximumFractionDigits:2, minimumFractionDigits:0 }).format(p.amount) : null;
    const date = dateFormat.format(day(e.storeDate));
    const body = node('div','store-card-body');
    body.append(node('h3',null,title(e)), node('p',null,[date,e.city].filter(Boolean).join(' · ')), node('p',null,money ? `${copy.from} ${money}` : copy.details));
    link.append(poster,body);
    return link;
  }
  function render() {
    const list = state === 'ready' ? events.filter(matches) : [];
    const featured = list.filter(spotlight).sort(demandSort).slice(0, 4);
    const shown = new Set(featured.map(e => e.slug));
    const rest = list.filter(e => !shown.has(e.slug)).sort(sort.value === 'price' ? (a,b) => (priceRank(a)-priceRank(b)) || dateSort(a,b) : sort.value === 'date' ? dateSort : demandSort);
    $('spotlight').hidden = !featured.length;
    $('spotlightGrid').replaceChildren(...featured.map(card));
    $('catalogGrid').replaceChildren(...rest.map(card));
    status.hidden = false;
    status.textContent = state === 'loading' ? copy.loading : state === 'error' ? copy.error : list.length ? `${list.length} · ${copy.upcoming}` : copy.empty;
    $('catalogRetry').hidden = state !== 'error';
  }
  function syncSearch() {
    const url = new URL(location.href);
    if (search.value.trim()) url.searchParams.set('q', search.value.trim()); else url.searchParams.delete('q');
    history.replaceState(null, '', url);
    render();
  }
  search.addEventListener('input', syncSearch);
  $('store-search').addEventListener('submit', event => {
    event.preventDefault(); syncSearch();
    const target = $( $('spotlight').hidden ? 'catalogTitle' : 'spotlightTitle' );
    target.tabIndex = -1; target.focus(); target.scrollIntoView({ block:'start' });
  });
  for (const filter of [locationFilter,time,category,sort]) filter.addEventListener('change', render);
  async function load() {
    state = 'loading'; render();
    try {
      const res = await fetch('/api/events/home-feed');
      if (!res.ok) throw new Error('feed unavailable');
      const data = await res.json();
      today = wibDate(data.generated_at);
      windowEnd = data.event_window?.through;
      if (!today || !Number.isFinite(day(windowEnd)) || !Array.isArray(data.events)) throw new Error('invalid feed');
      events = data.events.map(e => ({ ...e, storeDate:e.catalog_date_wib || wibDate(e.start_at) || e.start_date }))
        .filter(e => e.slug && Number.isFinite(day(e.storeDate)));
      state = 'ready';
    } catch (_) { state = 'error'; }
    render();
  }
  $('catalogRetry').addEventListener('click', load);
  $('closingCopy').textContent = copy.prelaunch;
  fetch('/api/v1/payments/active-config').then(res => res.ok ? res.json() : null).then(config => {
    if (config?.marketplace_mode === 'LIVE' && config.is_payment_gateway_frozen === false) $('closingCopy').textContent = copy.live;
  }).catch(() => {});
  load();
})();