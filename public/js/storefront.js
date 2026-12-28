(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const search = $('searchInput'), locationFilter = $('cityFilter'), time = $('dateFilter');
  const category = $('categoryFilter'), sort = $('sortFilter'), status = $('catalogStatus');
  const language = $('storeLanguage'), params = new URLSearchParams(location.search);
  const fallback = '/assets/storefront-fallback.svg';
  const categoryFallbacks = {
    sports: '/assets/fallback-sports.svg',
    festival: '/assets/fallback-festival.svg',
    comedy: '/assets/fallback-comedy.svg',
    concert: '/assets/fallback-concert.svg'
  };
  const verifiedOrigins = new Set(['OFFICIAL_PROMOTER','PRIMARY_TICKETING','CLOUD_MIRROR','WIKIMEDIA','OFFICIAL_JSONLD','OFFICIAL_OG','TICKETMASTER_API','MANUAL']);
  function categoryFallback(e) {
    const kinds = [e?.category, e?.event_type, e?.category_group].filter(Boolean).join(' ').toUpperCase();
    if (/SPORT|OLAHRAGA|FOOTBALL|BASKET|BADMINTON|SOCCER|FUTSAL|VOLLEY|MOTOGP|RUGBY|SVNS|GRAND PRIX|ULTRA|TRAIL/.test(kinds)) return categoryFallbacks.sports;
    if (/COMEDY|STAND.?UP|KOMEDI/.test(kinds)) return categoryFallbacks.comedy;
    if (/FESTIVAL/.test(kinds)) return categoryFallbacks.festival;
    return categoryFallbacks.concert || fallback;
  }
  function applyMediaFraming(poster, img, src) {
    if (!img.naturalWidth || !img.naturalHeight) return;
    const ratio = img.naturalWidth / img.naturalHeight;
    if (ratio < 1.2 && src) {
      poster.classList.add('is-contain');
      poster.style.setProperty('--poster-bg', `url("${src.replace(/["\\]/g, '')}")`);
    } else {
      poster.classList.remove('is-contain');
      poster.style.removeProperty('--poster-bg');
    }
  }
  const countries = { ID:'IDR', SG:'SGD', MY:'MYR', TH:'THB', PH:'PHP', VN:'VND' };
  const intlTags = { id:'id-ID', en:'en-GB', th:'th-TH', vi:'vi-VN', tl:'fil-PH', ms:'ms-MY', 'zh-Hans':'zh-Hans' };
  const bcp47Tags = { id:'id-ID', en:'en', th:'th-TH', vi:'vi-VN', tl:'fil-PH', ms:'ms-MY', 'zh-Hans':'zh-Hans' };

  // Minimal safe fallback only while the lazy locale JSON finishes loading.
  // Single source of truth lives in src/i18n/dictionaries/*.js -> /js/i18n/locales/*.json.
  const KEY_MAP = {
    how: ['footer.how', 'Cara Kerja', 'How It Works'],
    login: ['nav.login', 'Masuk', 'Sign In'],
    sell: ['landing.storeCtaSell', '+ Jual Tiket', '+ Sell Ticket'],
    browse: ['nav.events', 'Jelajah Event', 'Explore Events'],
    account: ['nav.account', 'Tiket & Akun Saya', 'My Tickets and Account'],
    faq: ['footer.faq', 'FAQ & Bantuan', 'FAQ and Help'],
    title: ['landing.storeHeroTitle', 'Jual beli tiket tanpa khawatir.', 'Buy and sell tickets without worry.'],
    subtitle: ['landing.storeHeroSubtitle', 'Harga wajar, penjual terverifikasi, dan opsi pendampingan langsung di lokasi acara.', 'Fair prices, verified sellers, and optional in-person assistance at the venue.'],
    search: ['common.search', 'Cari', 'Search'],
    location: ['regionFilter.all', 'Lokasi', 'Location'],
    time: ['common.date', 'Waktu', 'Time'],
    nextWeek: ['discovery.dateWeekend', 'Minggu Depan', 'Next Week'],
    month: ['discovery.dateNextMonth', 'Bulan Ini', 'This Month'],
    horizon: ['discovery.dateAll', '4 Bulan Ke Depan', 'Next 4 Months'],
    category: ['common.category', 'Kategori', 'Category'],
    catAll: [null, 'Semua', 'All'],
    catMusicFest: [null, 'Konser & Festival', 'Concerts & Festivals'],
    catComedy: [null, 'Stand-Up Comedy', 'Stand-Up Comedy'],
    catOther: [null, 'Lainnya', 'Other'],
    music: ['nav.concerts', 'Konser', 'Concert'],
    sports: ['nav.sports', 'Olahraga', 'Sports'],
    demand: ['events.sortHype', 'Paling Dicari', 'Most Wanted'],
    soon: ['events.sortDate', 'Tanggal Terdekat', 'Soonest'],
    cheapest: ['events.sortPriceAsc', 'Harga Termurah', 'Lowest Price'],
    archive: ['footer.pastEvents', 'Arsip', 'Archive'],
    spotlight: ['landing.storeSpotlightTitle', 'Paling banyak dicari', 'Most searched'],
    spotlightSub: ['landing.storeSpotlightSub', 'Tiket terbatas untuk acara yang sudah habis atau hampir penuh.', 'Limited tickets for sold-out or nearly full events.'],
    dealsTitle: [null, 'Di Bawah Harga Resmi', 'Below Official Face Value'],
    dealsSub: [null, 'Listing terverifikasi yang ditawarkan lebih murah dari harga resmi promotor.', 'Verified listings offered below the promoter’s official face value.'],
    badgeSoldOut: [null, 'Sold Out', 'Sold Out'],
    badgeHighDemand: [null, 'Permintaan Tinggi', 'High Demand'],
    badgePicVenue: [null, 'PIC Venue', 'Venue PIC'],
    upcoming: ['landing.storeCatalogTitle', 'Jadwal acara pilihan', 'Featured event schedule'],
    upcomingSub: ['landing.storeCatalogSub', 'Hanya menampilkan acara aktif dari sumber resmi di Indonesia & Asia Tenggara.', 'Showing only active events from official sources across Indonesia & Southeast Asia.'],
    loading: ['common.loading', 'Memuat event…', 'Loading events…'],
    retry: ['common.retry', 'Coba lagi', 'Try again'],
    prelaunchBanner: ['landing.storePrelaunchBanner', 'Saat ini tiket sudah bisa ditelusuri dan didaftarkan. Pembayaran online terproteksi akan aktif setelah proses tinjauan mitra pembayaran berizin BI selesai.', 'Tickets can now be browsed and listed. Protected online payments will launch after review by our Bank Indonesia–licensed payment partner is complete.'],
    pillar1Title: ['landing.storePillar1Title', 'Tiket diperiksa dulu', 'Tickets checked first'],
    pillar1Desc: ['landing.storePillar1Desc', 'Bukti pembelian dicek dan kode tiket dicatat agar tidak bisa dijual dua kali.', 'Purchase proof is reviewed and ticket codes are recorded to prevent duplicate listings.'],
    pillar2Title: ['landing.storePillar2Title', 'Harga tetap wajar', 'Prices stay fair'],
    pillar2Desc: ['landing.storePillar2Desc', 'Mengikuti aturan transfer promotor dan batas harga tiap acara.', 'Follows promoter transfer rules and each event’s price limits.'],
    pillar3Title: ['landing.storePillar3Title', 'Ada bantuan di venue', 'On-site venue support'],
    pillar3Desc: ['landing.storePillar3Desc', 'Tim TIKUM siap mendampingi serah terima di Titik Kumpul. Sementara tersedia di Jabodetabek dan Bandung — kota lain segera menyusul.', 'The TIKUM team assists handover at the Meeting Point. Currently available in Jabodetabek and Bandung — other cities coming soon.'],
    closing: ['landing.storeClosingTitle', 'Punya tiket yang tidak jadi dipakai?', 'Have a ticket you can’t use?'],
    closingSub: ['landing.storeClosingSub', 'Pasang dengan mudah, lihat estimasi dana bersih sejak awal, dan tentukan cara serah terima yang paling nyaman.', 'List easily, see your estimated net payout upfront, and pick the handover option that suits you best.'],
    sellNow: ['landing.storeClosingBtn', 'Pasang Tiket Sekarang', 'List Your Ticket Now'],
    howLink: ['landing.storeHowLink', 'Lihat cara kerja →', 'See how it works →'],
    footerSummary: ['landing.storeFooterSummary', 'TIKUM — Platform jual beli tiket sekunder dengan fokus keamanan dan harga wajar.', 'TIKUM — A secondary ticket marketplace focused on safety and fair prices.'],
    footerOperator: ['landing.storeFooterOperator', 'Dioperasikan oleh CV Surya Cipta Mandiri · Bandung', 'Operated by CV Surya Cipta Mandiri · Bandung'],
    badgePic: ['landing.storeBadgePic', 'Tersedia pendampingan PIC', 'PIC assistance available'],
    badgeBelowFace: ['landing.storeBadgeBelowFace', 'Harga di bawah nominal resmi', 'Below official face value'],
    badgeIdLock: ['landing.storeBadgeIdLock', 'Hanya info resmi — tidak bisa dijual ulang', 'Official info only — non-resaleable'],
    deal: ['nav.dealRoomLookup', 'Amankan Deal Sosmed', 'Secure a Social Deal'],
    terms: ['footer.terms', 'Syarat & Ketentuan', 'Terms & Conditions'],
    privacy: ['footer.privacyPolicy', 'Privasi', 'Privacy'],
    placeholder: ['landing.storeSearchPlaceholder', 'Cari konser, artis, atau kota…', 'Search concerts, artists, or cities…'],
    empty: ['common.noResults', 'Tidak ada event yang cocok. Ubah pencarian atau filter.', 'No matching events. Change your search or filters.'],
    error: ['errors.network', 'Katalog tidak dapat dimuat.', "The catalog couldn't load."],
    from: ['common.from', 'Mulai', 'From'],
    details: ['common.details', 'Lihat info tiket', 'See ticket info'],
    prelaunch: ['landing.storeClosingSub', 'Pasang dengan mudah, lihat estimasi dana bersih sejak awal, dan tentukan cara serah terima yang paling nyaman.', 'List easily, see your estimated net payout upfront, and pick the handover option that suits you best.'],
    live: ['landing.twoWayBuyerF1', 'Pasang di TIKUM dengan harga wajar. Pembayaran aman lewat mitra resmi.', 'List on TIKUM at a fair price. Protected settlement via authorized partner.'],
    high: [null, 'High Demand', 'High Demand']
  };

  function resolveLang() {
    if (window.TikumI18n && typeof window.TikumI18n.getLang === 'function') {
      return window.TikumI18n.getLang() || 'id';
    }
    const raw = params.get('lang') || params.get('locale') || (() => {
      try { return localStorage.getItem('tikum_locale') || localStorage.getItem('tikum_lang'); } catch (_) { return null; }
    })() || document.documentElement.getAttribute('data-default-locale') || 'id';
    const clean = String(raw || 'id').trim().toLowerCase().replace(/_/g, '-');
    if (clean === 'fil' || clean.startsWith('fil-') || clean.startsWith('tl-')) return 'tl';
    if (clean === 'zh' || clean === 'zh-cn' || clean === 'zh-sg' || clean.startsWith('zh-hans')) return 'zh-Hans';
    if (clean === 'in' || clean.startsWith('id-')) return 'id';
    return Object.hasOwn(intlTags, clean) ? clean : (Object.hasOwn(intlTags, clean.split('-')[0]) ? clean.split('-')[0] : 'id');
  }

  let lang = resolveLang();
  let dateFormat = new Intl.DateTimeFormat(intlTags[lang] || 'id-ID', { day:'numeric', month:'short', year:'numeric', calendar:'gregory', timeZone:'UTC' });

  function copyText(key) {
    const entry = KEY_MAP[key];
    if (!entry) return key;
    const [dictKey, idFallback, enFallback] = entry;
    const defaultFb = lang === 'id' ? idFallback : enFallback;
    if (dictKey && window.TikumI18n && typeof window.TikumI18n.t === 'function') {
      const val = window.TikumI18n.t(dictKey, defaultFb, lang);
      if (val && val !== dictKey) return val;
    }
    return defaultFb;
  }

  function localLink(path) {
    const url = new URL(path, location.origin);
    if (lang !== 'id' || params.has('lang') || params.has('locale')) url.searchParams.set('lang', bcp47Tags[lang] || lang);
    return url.pathname + url.search + url.hash;
  }

  let events = [], serverDeals = [], today, windowEnd, state = 'loading', isLiveMode = false;

  function applyLocaleUi(nextLang) {
    lang = Object.hasOwn(intlTags, nextLang) ? nextLang : 'id';
    dateFormat = new Intl.DateTimeFormat(intlTags[lang] || 'id-ID', { day:'numeric', month:'short', year:'numeric', calendar:'gregory', timeZone:'UTC' });
    document.documentElement.lang = bcp47Tags[lang] || lang;
    document.documentElement.setAttribute('data-locale', lang);
    if (language && language.value !== lang) language.value = lang;
    const drawerLang = $('tikum-drawer-lang');
    if (drawerLang && drawerLang.value !== lang) drawerLang.value = lang;

    for (const item of document.querySelectorAll('[data-copy]')) {
      item.textContent = copyText(item.dataset.copy);
    }
    for (const [input, key] of [[search,'search'],[locationFilter,'location'],[time,'time'],[category,'category'],[sort,'demand']]) {
      if (input) input.setAttribute('aria-label', copyText(key));
    }
    if (search) search.placeholder = copyText('placeholder');
    const closing = $('closingCopy');
    if (closing) closing.textContent = isLiveMode ? copyText('live') : copyText('prelaunch');
    const prelaunchBanner = $('prelaunchBanner');
    if (prelaunchBanner) prelaunchBanner.hidden = isLiveMode;
    document.querySelectorAll('a[href^="/"]').forEach(a => {
      const rawHref = a.getAttribute('data-base-href') || a.getAttribute('href');
      if (!a.getAttribute('data-base-href')) a.setAttribute('data-base-href', rawHref.split('?')[0]);
      a.href = localLink(a.getAttribute('data-base-href'));
    });
    render();
  }

  search.value = params.get('q') || '';

  // Switch live without full page reload when user selects any language in footer or drawer.
  function switchLocaleLive(nextCode) {
    if (window.TikumI18n && typeof window.TikumI18n.setLocale === 'function') {
      window.TikumI18n.setLocale(nextCode, { syncUrl: true });
    } else {
      try {
        localStorage.setItem('tikum_locale', nextCode);
        localStorage.setItem('tikum_lang', nextCode);
      } catch (_) { /* storage unavailable */ }
      document.cookie = `tikum_locale=${encodeURIComponent(nextCode)};path=/;max-age=31536000;SameSite=Lax`;
      document.cookie = `tikum_lang=${encodeURIComponent(nextCode)};path=/;max-age=31536000;SameSite=Lax`;
      const url = new URL(location.href);
      url.searchParams.set('lang', bcp47Tags[nextCode] || nextCode);
      history.replaceState(null, '', url.pathname + url.search + url.hash);
      applyLocaleUi(nextCode);
    }
  }

  if (language) {
    language.addEventListener('change', () => switchLocaleLive(language.value));
  }
  window.addEventListener('tikum:locale-change', event => {
    const next = event && event.detail && (event.detail.locale || event.detail.lang);
    if (next) applyLocaleUi(next);
  });

  const day = value => /^\d{4}-\d{2}-\d{2}$/.test(value || '') ? Date.parse(`${value}T00:00:00Z`) : NaN;
  const wibDate = value => Number.isFinite(Date.parse(value)) ? new Date(Date.parse(value) + 25200000).toISOString().slice(0, 10) : '';
  const text = value => String(value ?? '').toLocaleLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '');
  const sold = e => e.ticket_status === 'SOLD_OUT';
  const highDemand = e => e.ticket_status === 'PARTIAL_SOLD_OUT_HIGH_DEMAND' || e.high_demand === true || e.metadata?.high_demand === true;
  const transferPolicyOf = e => String(e.transfer_policy || e.metadata?.transfer_policy || '').toUpperCase();
  const isHeroEligible = e => transferPolicyOf(e) !== 'NON_TRANSFERABLE_ID_LOCK' && (e.routing_bucket === 'HERO_PAGE' || sold(e) || highDemand(e));
  const spotlight = e => isHeroEligible(e);
  const rankTier = e => {
    const pic = String(e.pic_coverage_status || e.metadata?.pic_coverage_status || '').toUpperCase() === 'ACTIVE_JAKARTA';
    if (sold(e) && pic) return 4000;
    if (highDemand(e) && pic) return 3000;
    if (sold(e)) return 2000;
    return 1000;
  };
  const demand = e => Number(e.demand_count ?? e.demand_score ?? e.popularity_score) || 0;
  const dateSort = (a,b) => day(a.storeDate) - day(b.storeDate);
  const heroSort = (a,b) => rankTier(b) - rankTier(a) || dateSort(a,b);
  const demandSort = (a,b) => demand(b) - demand(a) || dateSort(a,b);
  const priceRank = e => Number(e.storefront_reference_price?.sort_idr) || Infinity;
  // Prefer localized display title only when explicitly provided; fall back to canonical title.
  const title = e => (e.localized_fields && e.localized_fields.event_title) || e.title || e.canonical_name || e.name || e.slug;
  function matchesCategory(e) {
    if (!category.value) return true;
    const kinds = [e.category, e.event_type, e.category_group].filter(Boolean).join(' ').toUpperCase();
    const patterns = {
      music_festival: /\b(MUSIC|CONCERT|KONSER|KPOP|FESTIVAL)\b/,
      music: /\b(MUSIC|CONCERT|KONSER|KPOP)\b/,
      festival: /FESTIVAL/,
      comedy: /COMEDY|STAND.?UP|KOMEDI/,
      sports: /SPORT|OLAHRAGA|FOOTBALL|BASKET|BADMINTON|SOCCER|FUTSAL|VOLLEY|PROLIGA/
    };
    if (category.value === 'other') {
      return !patterns.music_festival.test(kinds) && !patterns.comedy.test(kinds) && !patterns.sports.test(kinds);
    }
    return patterns[category.value] ? patterns[category.value].test(kinds) : true;
  }
  function matches(e) {
    const query = text(search.value).trim().split(/\s+/);
    const haystack = text([title(e), e.title, e.artist, e.artists, e.venue, e.venue_name, e.city, e.country].flat().join(' '));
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
    const official = verifiedOrigins.has(e.image_origin_type) && !e.is_fallback_image;
    const src = official && [e.poster_url, e.image_url, e.banner_url].find(url => /^https:\/\//i.test(url || ''));
    const catFb = categoryFallback(e);
    if (src) {
      img.addEventListener('error', () => {
        poster.classList.remove('is-contain');
        poster.style.removeProperty('--poster-bg');
        img.src = catFb;
      }, { once:true });
      img.addEventListener('load', () => applyMediaFraming(poster, img, src), { once:true });
      if (e.image_credit) img.title = e.image_credit;
      if (e.image_width && e.image_height && (e.image_width / e.image_height) < 1.2) {
        poster.classList.add('is-contain');
        poster.style.setProperty('--poster-bg', `url("${src.replace(/["\\]/g, '')}")`);
      }
    }
    img.src = src || catFb;
    poster.append(img);
    if (spotlight(e)) poster.append(node('span', sold(e) ? 'store-badge sold' : 'store-badge', sold(e) ? copyText('badgeSoldOut') : copyText('badgeHighDemand')));
    const p = e.storefront_reference_price;
    const money = p && Object.values(countries).includes(p.currency) && Number(p.amount) > 0
      ? new Intl.NumberFormat(intlTags[lang] || 'id-ID', { style:'currency', currency:p.currency, currencyDisplay:p.currency === 'IDR' && lang === 'id' ? 'symbol' : 'code', maximumFractionDigits:p.currency === 'VND' ? 0 : 2, minimumFractionDigits:0 }).format(p.amount) : null;
    const date = dateFormat.format(day(e.storeDate));
    const displayCity = (e.localized_fields && e.localized_fields.city_display_name) || e.city;
    const body = node('div','store-card-body');
    body.append(node('h3',null,title(e)), node('p',null,[date,displayCity].filter(Boolean).join(' · ')), node('p',null,money ? `${copyText('from')} ${money}` : copyText('details')));
    const policy = transferPolicyOf(e);
    const picActive = String(e.pic_coverage_status || e.metadata?.pic_coverage_status || '').toUpperCase() === 'ACTIVE_JAKARTA';
    const pills = [];
    if (policy === 'NON_TRANSFERABLE_ID_LOCK') {
      pills.push(node('span', 'store-card-pill lock', copyText('badgeIdLock')));
    } else {
      if (policy === 'BELOW_FACE_VALUE_ONLY') {
        pills.push(node('span', 'store-card-pill cap', copyText('badgeBelowFace')));
      }
      if (picActive) {
        pills.push(node('span', 'store-card-pill pic', copyText('badgePicVenue')));
      }
    }
    if (pills.length) {
      const pillWrap = node('div', 'store-card-pills');
      pillWrap.append(...pills);
      body.append(pillWrap);
    }
    link.append(poster,body);
    return link;
  }
  function dealCard(d) {
    const link = node('a','store-card store-deal-card');
    link.href = localLink(`/events/${encodeURIComponent(d.slug)}`);
    const poster = node('div','store-media');
    const img = node('img');
    img.width = 640; img.height = 360; img.loading = 'lazy'; img.decoding = 'async'; img.alt = '';
    img.referrerPolicy = 'no-referrer';
    const official = verifiedOrigins.has(d.image_origin_type) && !d.is_fallback_image;
    const src = official && /^https:\/\//i.test(d.image_url || '') ? d.image_url : null;
    const catFb = categoryFallback(d);
    if (src) {
      img.addEventListener('error', () => { img.src = catFb; }, { once:true });
      img.addEventListener('load', () => applyMediaFraming(poster, img, src), { once:true });
    }
    img.src = src || catFb;
    poster.append(img);
    if (Number(d.discount_pct) > 0) poster.append(node('span', 'store-badge deal', `-${d.discount_pct}%`));
    const fmt = n => new Intl.NumberFormat(intlTags[lang] || 'id-ID', { style:'currency', currency:'IDR', maximumFractionDigits:0, minimumFractionDigits:0 }).format(n);
    const body = node('div','store-card-body');
    const priceLine = node('p', 'store-deal-price', `${fmt(d.resale_price)} `);
    const strike = node('s', null, fmt(d.official_face_value));
    priceLine.append(strike);
    body.append(node('h3',null,d.title), node('p',null,[dateFormat.format(day(d.catalog_date_wib || d.start_date)), d.city].filter(Boolean).join(' · ')), priceLine);
    link.append(poster, body);
    return link;
  }
  function syncCatPills() {
    document.querySelectorAll('[data-cat-pill]').forEach(btn => {
      const active = (btn.dataset.catPill || '') === category.value;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
  }
  function render() {
    syncCatPills();
    const list = state === 'ready' ? events.filter(matches) : [];
    const featured = list.filter(spotlight).sort(heroSort).slice(0, 6);
    const shown = new Set(featured.map(e => e.slug));
    const rest = list.filter(e => !shown.has(e.slug)).sort(sort.value === 'price' ? (a,b) => (priceRank(a)-priceRank(b)) || dateSort(a,b) : sort.value === 'date' ? dateSort : demandSort);
    $('spotlight').hidden = !featured.length;
    $('spotlightGrid').replaceChildren(...featured.map(card));
    const dealsSection = $('deals');
    const dealsGrid = $('dealsGrid');
    if (dealsSection && dealsGrid) {
      const activeSlugs = new Set(list.map(e => e.slug));
      const filteredDeals = state === 'ready'
        ? serverDeals.filter(d => activeSlugs.has(d.slug) && Number(d.resale_price) > 0 && Number(d.official_face_value) > Number(d.resale_price))
        : [];
      dealsSection.hidden = !filteredDeals.length;
      dealsGrid.replaceChildren(...filteredDeals.map(dealCard));
    }
    $('catalogGrid').replaceChildren(...rest.map(card));
    status.hidden = false;
    status.textContent = state === 'loading' ? copyText('loading') : state === 'error' ? copyText('error') : list.length ? `${list.length} · ${copyText('upcoming')}` : copyText('empty');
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
  document.querySelectorAll('[data-cat-pill]').forEach(btn => {
    btn.addEventListener('click', () => {
      category.value = btn.dataset.catPill || '';
      render();
    });
  });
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
      serverDeals = Array.isArray(data.sections?.below_market_deals) ? data.sections.below_market_deals : [];
      state = 'ready';
    } catch (_) { state = 'error'; }
    render();
  }
  $('catalogRetry').addEventListener('click', load);
  applyLocaleUi(lang);
  fetch('/api/v1/payments/active-config').then(res => res.ok ? res.json() : null).then(config => {
    isLiveMode = config?.marketplace_mode === 'LIVE' && config.is_payment_gateway_frozen === false;
    $('closingCopy').textContent = isLiveMode ? copyText('live') : copyText('prelaunch');
    const prelaunchBanner = $('prelaunchBanner');
    if (prelaunchBanner) prelaunchBanner.hidden = isLiveMode;
  }).catch(() => {});
  load();
})();
