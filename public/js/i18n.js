/**
 * Tikum — Client-Side Localization (i18n) & Dark-Mode Theme Compatibility Engine
 *
 * BRAND: Tikum — Verified Resale. Real Support. (by PT Shinerva Prajna Tejas)
 *
 * Phase 1 Canonical Regional Languages (7 Southeast Asian Live Event Markets):
 * - id      (id-ID)   : Bahasa Indonesia
 * - en      (en)      : English
 * - th      (th-TH)   : ไทย (Thai)
 * - vi      (vi-VN)   : Tiếng Việt (Vietnamese)
 * - tl      (fil-PH)  : Filipino (canonical tl.js adapter; accepts 'fil' / 'fil-PH' / 'tl' / 'tl-PH')
 * - ms      (ms-MY)   : Bahasa Melayu (Malay)
 * - zh-Hans (zh-Hans) : 简体中文 (Simplified Chinese)
 *
 * Reserved future locales (NOT launched in Phase 1): km-KH, my-MM, lo-LA
 *
 * Invariants:
 * - Brand name "Tikum" / "TIKUM" is never translated.
 * - Precedence: URL query (?lang= / ?locale=) -> localStorage -> cookie ->
 *   server default (Indonesia -> 'id', others -> 'en') -> safe default ('id').
 * - User manual choice always wins and persists across pages, refresh, and login.
 * - Lazy-loaded per locale in browsers (/js/i18n/locales/{code}.json) with
 *   deterministic fallback to 'en' (then 'id').
 * - Safe for Node / SSR testing (guards window, document, localStorage).
 */

(function () {
  const isNode = typeof window === 'undefined';
  const hasStorage = typeof localStorage !== 'undefined';
  const hasDoc = typeof document !== 'undefined';

  const CANONICAL_LOCALE_CODES = ['id', 'en', 'th', 'vi', 'tl', 'ms', 'zh-Hans'];
  const RESERVED_FUTURE_CODES = ['km-KH', 'my-MM', 'lo-LA'];

  const LANGUAGES = [
    { code: 'id', bcp47: 'id-ID', name: 'Indonesian', native: 'Bahasa Indonesia', dir: 'ltr', pill: 'ID', short: 'ID' },
    { code: 'en', bcp47: 'en', name: 'English', native: 'English', dir: 'ltr', pill: 'EN', short: 'EN' },
    { code: 'th', bcp47: 'th-TH', name: 'Thai', native: 'ไทย', dir: 'ltr', pill: 'TH', short: 'TH' },
    { code: 'vi', bcp47: 'vi-VN', name: 'Vietnamese', native: 'Tiếng Việt', dir: 'ltr', pill: 'VI', short: 'VI' },
    { code: 'tl', bcp47: 'fil-PH', name: 'Filipino', native: 'Filipino', dir: 'ltr', pill: 'FIL', short: 'FIL' },
    { code: 'ms', bcp47: 'ms-MY', name: 'Malay', native: 'Bahasa Melayu', dir: 'ltr', pill: 'MS', short: 'MS' },
    { code: 'zh-Hans', bcp47: 'zh-Hans', name: 'Simplified Chinese', native: '简体中文', dir: 'ltr', pill: '中文', short: '中文' }
  ];

  const TIER2_LOCALES = [
    { code: 'km-KH', name: 'Khmer', native: 'ភាសាខ្មែរ', status: 'RESERVED_FUTURE' },
    { code: 'my-MM', name: 'Burmese', native: 'မြန်မာ', status: 'RESERVED_FUTURE' },
    { code: 'lo-LA', name: 'Lao', native: 'ລາວ', status: 'RESERVED_FUTURE' }
  ];

  const SUPPORTED_CURRENCIES = ['IDR', 'USD', 'SGD', 'MYR', 'THB', 'PHP', 'VND'];
  const BASE_TRANSACTION_CURRENCY = 'IDR';

  // <I18N_DICTIONARIES_START>
  const I18N_BUNDLE_MANIFEST = {
  "locales": [
    "id",
    "en",
    "th",
    "vi",
    "tl",
    "ms",
    "zh-Hans"
  ],
  "keyCount": 2295,
  "bundleBaseUrl": "/js/i18n/locales",
  "filipinoAlias": {
    "publicTag": "fil-PH",
    "canonicalKey": "tl"
  },
  "reservedFutureLocales": [
    "km-KH",
    "my-MM",
    "lo-LA"
  ],
  "namespaces": [
    "common",
    "navigation",
    "homepage",
    "events",
    "event-details",
    "marketplace",
    "seller",
    "buyer",
    "checkout",
    "trust-and-safety",
    "venue",
    "authentication",
    "account",
    "notifications",
    "disputes",
    "faq",
    "legal",
    "footer"
  ]
};
  // <I18N_DICTIONARIES_END>

  const LOCALE_TAGS = {
    id: 'id-ID',
    en: 'en-US',
    th: 'th-TH',
    vi: 'vi-VN',
    tl: 'fil-PH',
    ms: 'ms-MY',
    'zh-Hans': 'zh-Hans'
  };

  function isDevOrTest() {
    if (isNode && typeof process !== 'undefined' && process.env) {
      return process.env.NODE_ENV !== 'production';
    }
    if (!isNode && typeof location !== 'undefined') {
      return location.hostname === 'localhost' || location.hostname === '127.0.0.1';
    }
    return false;
  }

  function normalizeLang(langCode) {
    if (!langCode || typeof langCode !== 'string') return null;
    const clean = langCode.trim().toLowerCase().replace(/_/g, '-');
    if (!clean) return null;
    // Reject reserved future locales in Phase 1
    if (clean === 'km' || clean.startsWith('km-') || clean === 'my' || clean.startsWith('my-') || clean === 'lo' || clean.startsWith('lo-')) {
      return null;
    }
    if (clean === 'id' || clean === 'in' || clean.startsWith('id-') || clean.startsWith('in-')) return 'id';
    if (clean === 'en' || clean.startsWith('en-')) return 'en';
    if (clean === 'th' || clean.startsWith('th-')) return 'th';
    if (clean === 'vi' || clean.startsWith('vi-')) return 'vi';
    if (clean === 'tl' || clean.startsWith('tl-') || clean === 'fil' || clean.startsWith('fil-')) return 'tl';
    if (clean === 'ms' || clean.startsWith('ms-')) return 'ms';
    if (clean === 'zh' || clean === 'zh-hans' || clean === 'zh-cn' || clean === 'zh-sg' || clean.startsWith('zh-hans-')) return 'zh-Hans';
    return null;
  }

  // Lazy per-locale dictionary store
  const _loadedDicts = Object.create(null);
  const _inFlight = Object.create(null);
  const _warnedMissing = new Set();

  function loadNodeDictSync(code) {
    if (!isNode) return null;
    if (_loadedDicts[code]) return _loadedDicts[code];
    try {
      const nodeFs = require('fs');
      const nodePath = require('path');
      const jsonPath = nodePath.join(__dirname, 'i18n', 'locales', `${code}.json`);
      if (nodeFs.existsSync(jsonPath)) {
        _loadedDicts[code] = JSON.parse(nodeFs.readFileSync(jsonPath, 'utf8'));
        return _loadedDicts[code];
      }
      // Fallback to source JS dict during test runs before sync
      const srcDict = require(nodePath.join(__dirname, '..', '..', 'src', 'i18n', 'dictionaries', `${code}.js`));
      _loadedDicts[code] = srcDict;
      return srcDict;
    } catch (_) {
      return null;
    }
  }

  const translations = new Proxy({}, {
    get(_target, prop) {
      if (typeof prop !== 'string' || !CANONICAL_LOCALE_CODES.includes(prop)) return undefined;
      if (_loadedDicts[prop]) return _loadedDicts[prop];
      if (isNode) return loadNodeDictSync(prop);
      return undefined;
    },
    has(_target, prop) {
      return typeof prop === 'string' && CANONICAL_LOCALE_CODES.includes(prop);
    },
    ownKeys() {
      return CANONICAL_LOCALE_CODES.slice();
    },
    getOwnPropertyDescriptor(_target, prop) {
      if (typeof prop === 'string' && CANONICAL_LOCALE_CODES.includes(prop)) {
        const val = _loadedDicts[prop] || (isNode ? loadNodeDictSync(prop) : undefined);
        return { enumerable: true, configurable: true, value: val };
      }
      return undefined;
    }
  });

  function loadLocale(langCode) {
    const code = normalizeLang(langCode) || 'en';
    if (_loadedDicts[code]) return Promise.resolve(_loadedDicts[code]);
    if (isNode) return Promise.resolve(loadNodeDictSync(code));
    if (typeof window !== 'undefined' && window.__TIKUM_I18N_INLINE__ && window.__TIKUM_I18N_INLINE__[code]) {
      _loadedDicts[code] = window.__TIKUM_I18N_INLINE__[code];
      return Promise.resolve(_loadedDicts[code]);
    }
    if (_inFlight[code]) return _inFlight[code];
    const base = (I18N_BUNDLE_MANIFEST && I18N_BUNDLE_MANIFEST.bundleBaseUrl) || '/js/i18n/locales';
    const url = `${base}/${encodeURIComponent(code)}.json`;
    const p = (typeof fetch === 'function' ? fetch(url, { credentials: 'same-origin' }) : Promise.reject(new Error('fetch unavailable')))
      .then(res => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      })
      .then(data => {
        _loadedDicts[code] = data;
        delete _inFlight[code];
        return data;
      })
      .catch(() => {
        delete _inFlight[code];
        // Deterministic fallback: attempt English bundle if requested locale failed
        if (code !== 'en') return loadLocale('en');
        return null;
      });
    _inFlight[code] = p;
    return p;
  }

  function resolveInitialLanguage(overrideSearch, overrideStorage, overrideDefault) {
    // 1. Explicit user selection via query string (?lang= or ?locale=)
    try {
      let searchStr = '';
      if (typeof overrideSearch === 'string') {
        searchStr = overrideSearch;
      } else if (!isNode && typeof window !== 'undefined' && window.location && window.location.search) {
        searchStr = window.location.search;
      }
      if (searchStr) {
        const query = searchStr.startsWith('?') ? searchStr.slice(1) : searchStr;
        const params = new URLSearchParams(query);
        const urlLang = params.get('lang') || params.get('locale');
        const norm = normalizeLang(urlLang);
        if (norm) return norm;
      }
    } catch (_) { }

    // 2. Stored user preference in localStorage (tikum_locale, then tikum_lang)
    try {
      let saved = null;
      if (overrideStorage !== undefined) {
        saved = overrideStorage;
      } else if (hasStorage) {
        saved = localStorage.getItem('tikum_locale') || localStorage.getItem('tikum_lang');
      }
      const normSaved = normalizeLang(saved);
      if (normSaved) return normSaved;
    } catch (_) { }

    // 3. Cookie preference (tikum_locale, then tikum_lang)
    if (hasDoc && typeof document !== 'undefined' && document.cookie) {
      try {
        const match = document.cookie.match(/(?:^|;\s*)(?:tikum_locale|tikum_lang)=([^;]+)/);
        if (match && match[1]) {
          const normCookie = normalizeLang(decodeURIComponent(match[1]));
          if (normCookie) return normCookie;
        }
      } catch (_) { }
    }

    // 4. Server-resolved regional default (data-default-locale or SSR <html lang="...">)
    const serverDefault = normalizeLang(
      overrideDefault !== undefined
        ? overrideDefault
        : (hasDoc && document.documentElement ? (document.documentElement.getAttribute('data-default-locale') || document.documentElement.getAttribute('lang')) : null)
    );
    if (serverDefault) return serverDefault;

    // 5. Strict safe default: Indonesian ('id') — zero unprompted navigator.language override
    return 'id';
  }

  let currentLang = resolveInitialLanguage();

  function getLocaleTag(lang) {
    const code = normalizeLang(lang) || currentLang;
    return LOCALE_TAGS[code] || 'id-ID';
  }

  function getNested(obj, pathStr) {
    if (!obj || !pathStr) return undefined;
    const parts = pathStr.split('.');
    let cur = obj;
    for (const p of parts) {
      if (cur === undefined || cur === null) return undefined;
      cur = cur[p];
    }
    return cur;
  }

  function warnMissing(locale, key) {
    if (!isDevOrTest()) return;
    const sig = `${locale}:${key}`;
    if (_warnedMissing.has(sig)) return;
    _warnedMissing.add(sig);
    if (typeof console !== 'undefined' && typeof console.warn === 'function') {
      console.warn(`[i18n missing key] locale="${locale}" key="${key}"`);
    }
  }

  function t(key, fallbackOrLang, maybeLang) {
    let targetLang = currentLang;
    let fallback = undefined;

    if (maybeLang && normalizeLang(maybeLang)) {
      targetLang = normalizeLang(maybeLang);
      fallback = fallbackOrLang;
    } else if (typeof fallbackOrLang === 'string' && normalizeLang(fallbackOrLang) && (CANONICAL_LOCALE_CODES.includes(fallbackOrLang) || fallbackOrLang === 'fil' || fallbackOrLang === 'fil-PH' || fallbackOrLang === 'zh-CN' || fallbackOrLang === 'id-ID' || fallbackOrLang === 'th-TH' || fallbackOrLang === 'vi-VN' || fallbackOrLang === 'ms-MY')) {
      targetLang = normalizeLang(fallbackOrLang);
    } else {
      fallback = fallbackOrLang;
    }

    const activeDict = _loadedDicts[targetLang] || (isNode ? loadNodeDictSync(targetLang) : null);
    if (activeDict) {
      const hit = getNested(activeDict, key);
      if (hit !== undefined) return hit;
      warnMissing(targetLang, key);
    }

    const enDict = _loadedDicts.en || (isNode ? loadNodeDictSync('en') : null);
    if (enDict) {
      const enHit = getNested(enDict, key);
      if (enHit !== undefined) return enHit;
    }

    const idDict = _loadedDicts.id || (isNode ? loadNodeDictSync('id') : null);
    if (idDict) {
      const idHit = getNested(idDict, key);
      if (idHit !== undefined) return idHit;
    }

    return fallback !== undefined ? fallback : key;
  }

  function formatDate(dateInput, options) {
    if (!dateInput) return '-';
    const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
    if (isNaN(d.getTime())) return String(dateInput);
    try {
      return new Intl.DateTimeFormat(getLocaleTag(currentLang), options || { day: 'numeric', month: 'short', year: 'numeric' }).format(d);
    } catch (_) {
      return d.toDateString();
    }
  }

  function formatNumber(num, options) {
    if (num === null || num === undefined || isNaN(Number(num))) return '0';
    try {
      return new Intl.NumberFormat(getLocaleTag(currentLang), options).format(Number(num));
    } catch (_) {
      return String(num);
    }
  }

  function formatCurrency(amount, currency = 'IDR') {
    if (amount === null || amount === undefined || isNaN(Number(amount))) return '0';
    const n = Number(amount);
    const curr = String(currency || 'IDR').toUpperCase();
    if (curr === 'IDR') {
      if (currentLang !== 'id') {
        return 'IDR ' + Math.round(n).toLocaleString('en-US');
      }
      return 'Rp ' + Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
    }
    try {
      return new Intl.NumberFormat(getLocaleTag(currentLang), {
        style: 'currency',
        currency: curr,
        maximumFractionDigits: curr === 'VND' ? 0 : 2,
        minimumFractionDigits: 0
      }).format(n).replace(/\u00a0/g, ' ');
    } catch (_) {
      return `${curr} ${n.toLocaleString()}`;
    }
  }

  function translateStatus(statusCode, lang) {
    if (!statusCode) return '-';
    return t(`status.${String(statusCode).trim()}`, String(statusCode).trim(), lang);
  }

  function translateError(errorCode, fallbackMsg, lang) {
    let fallback = fallbackMsg;
    let targetLang = lang;
    if (typeof fallbackMsg === 'string' && CANONICAL_LOCALE_CODES.includes(fallbackMsg) && !lang) {
      targetLang = fallbackMsg;
      fallback = undefined;
    }
    if (!errorCode) return fallback || t('errors.generic', targetLang) || 'Terjadi kesalahan sistem.';
    return t(`errors.${String(errorCode).trim()}`, fallback || String(errorCode).trim(), targetLang);
  }

  function persistPreferenceToServer(norm) {
    if (isNode || !hasDoc || typeof fetch !== 'function') return;
    if (document.body && document.body.dataset && document.body.dataset.auth === '1') {
      fetch('/api/auth/me/preferences/locale', {
        method: 'PUT',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ locale: norm })
      }).catch(() => {});
    }
  }

  function renderDomTranslations(norm) {
    if (!hasDoc) return;
    const meta = LANGUAGES.find(l => l.code === norm) || LANGUAGES[0];
    document.documentElement.lang = meta.bcp47;
    document.documentElement.setAttribute('data-locale', norm);
    document.documentElement.dir = meta.dir || 'ltr';
    document.body && document.body.classList.remove('rtl-mode');

    // Dedicated locale blocks fallback cleanly to .lang-only-en when unavailable
    const hasDedicated = document.querySelectorAll('.lang-only-' + norm + ', .lang-' + norm).length > 0;
    const activeSuffix = hasDedicated ? norm : (norm === 'id' ? 'id' : 'en');
    CANONICAL_LOCALE_CODES.forEach(code => {
      document.querySelectorAll('.lang-only-' + code + ', .lang-' + code).forEach(el => {
        el.style.display = activeSuffix === code ? '' : 'none';
      });
    });

    const localizedTitle = t('meta.title', 'TIKUM — Pasar Tiket Event Terverifikasi | by Shinerva');
    document.title = localizedTitle;

    const metaDesc = document.querySelector('meta[name="description"]');
    if (metaDesc && _loadedDicts[norm]) metaDesc.setAttribute('content', t('meta.description'));
    const ogTitle = document.querySelector('meta[property="og:title"]');
    if (ogTitle && _loadedDicts[norm]) ogTitle.setAttribute('content', localizedTitle);
    const ogDesc = document.querySelector('meta[property="og:description"]');
    if (ogDesc && _loadedDicts[norm]) ogDesc.setAttribute('content', t('meta.description'));

    document.querySelectorAll('[data-i18n]').forEach(el => {
      const key = el.getAttribute('data-i18n');
      const translated = t(key, '');
      if (!translated) return;
      if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') {
        el.placeholder = translated;
      } else if (el.tagName === 'SELECT') {
        // Never alter select values
      } else if (el.hasAttribute('data-i18n-html')) {
        el.innerHTML = translated;
      } else {
        const icon = el.querySelector('i, svg');
        if (icon && !el.hasAttribute('data-i18n-replace-all')) {
          const textNode = Array.from(el.childNodes).find(n => n.nodeType === 3 && n.textContent.trim().length > 0);
          if (textNode) {
            textNode.textContent = ' ' + translated.trim();
          } else {
            const span = el.querySelector('span:not(.badge):not(.pill):not(.nav-badge)');
            if (span) span.textContent = translated;
            else el.innerHTML = icon.outerHTML + ' <span>' + translated + '</span>';
          }
        } else {
          el.textContent = translated;
        }
      }
    });

    document.querySelectorAll('[data-i18n-placeholder]').forEach(el => {
      const translated = t(el.getAttribute('data-i18n-placeholder'), '');
      if (translated) el.placeholder = translated;
    });
    document.querySelectorAll('[data-i18n-title]').forEach(el => {
      const translated = t(el.getAttribute('data-i18n-title'), '');
      if (translated) { el.setAttribute('title', translated); el.setAttribute('aria-label', translated); }
    });
    document.querySelectorAll('[data-i18n-aria], [data-i18n-aria-label]').forEach(el => {
      const translated = t(el.getAttribute('data-i18n-aria-label') || el.getAttribute('data-i18n-aria'), '');
      if (translated) el.setAttribute('aria-label', translated);
    });
    document.querySelectorAll('[data-i18n-value]').forEach(el => {
      const translated = t(el.getAttribute('data-i18n-value'), '');
      if (translated && (el.tagName === 'BUTTON' || (el.tagName === 'INPUT' && (el.type === 'button' || el.type === 'submit')))) {
        el.value = translated;
      }
    });

    // Update unenhanced language buttons & select widgets
    document.querySelectorAll('#langToggle, #btnLangToggle, .lang-toggle-btn, .footer-lang-toggle, #footerLangToggle, .lang-switcher-pill, .btn-lang-toggle').forEach(langBtn => {
      if (langBtn.getAttribute('data-tikum-lang-enhanced') === '1') return;
      const badgeSpan = langBtn.querySelector('.tikum-lang-current');
      if (badgeSpan) {
        badgeSpan.textContent = meta.pill;
        langBtn.setAttribute('data-active-lang', meta.code);
        langBtn.setAttribute('title', meta.native);
      } else {
        langBtn.textContent = meta.native;
        langBtn.setAttribute('data-active-lang', meta.code);
        langBtn.setAttribute('title', meta.native);
        langBtn.setAttribute('aria-label', t('accessibility.langToggleAria', 'Language') + ' (' + meta.native + ')');
      }
    });
    document.querySelectorAll('select[data-tikum-lang-select], #storeLanguage, #accountLanguageSelect').forEach(sel => {
      if (sel.value !== norm) sel.value = norm;
    });
    if (window.TikumHeaderShared && typeof window.TikumHeaderShared.updateAllMenus === 'function') {
      window.TikumHeaderShared.updateAllMenus(norm);
    }
  }

  let _isDispatchingLocaleEvents = false;

  function dispatchLocaleEvents(norm) {
    if (!hasDoc || _isDispatchingLocaleEvents) return;
    _isDispatchingLocaleEvents = true;
    try {
      const meta = LANGUAGES.find(l => l.code === norm) || LANGUAGES[0];
      const eventDetail = { locale: norm, bcp47: meta.bcp47, lang: norm, language: norm };
      window.dispatchEvent(new CustomEvent('tikum:locale-change', { detail: eventDetail }));
      window.dispatchEvent(new CustomEvent('tikum:langchange', { detail: eventDetail }));
      window.dispatchEvent(new CustomEvent('languageChanged', { detail: eventDetail }));
      window.dispatchEvent(new CustomEvent('tikum:languageChanged', { detail: eventDetail }));
    } finally {
      _isDispatchingLocaleEvents = false;
    }
  }

  function applyLanguage(lang, options) {
    const norm = normalizeLang(lang) || 'id';
    const prevLang = currentLang;
    const isSilent = Boolean(options && options.silent);
    const shouldPersist = !(options && options.persist === false);
    currentLang = norm;

    if (shouldPersist && hasStorage) {
      try {
        localStorage.setItem('tikum_locale', norm);
        localStorage.setItem('tikum_lang', norm);
      } catch (_) { }
    }

    if (shouldPersist && hasDoc) {
      try {
        document.cookie = 'tikum_locale=' + encodeURIComponent(norm) + ';path=/;max-age=31536000;SameSite=Lax';
        document.cookie = 'tikum_lang=' + encodeURIComponent(norm) + ';path=/;max-age=31536000;SameSite=Lax';
      } catch (_) { }
      if (!(options && options.skipServerSync)) {
        persistPreferenceToServer(norm);
      }
      // Update URL ?lang= cleanly without reloading page when invoked interactively
      if (options && options.syncUrl && typeof history !== 'undefined' && typeof URL === 'function') {
        try {
          const url = new URL(window.location.href);
          url.searchParams.set('lang', (LANGUAGES.find(l => l.code === norm) || LANGUAGES[0]).bcp47);
          history.replaceState(null, '', url.pathname + url.search + url.hash);
        } catch (_) { }
      }
    }

    if (hasDoc) {
      if (_loadedDicts[norm]) {
        renderDomTranslations(norm);
        if (!isSilent && (norm !== prevLang || (options && options.forceEvents))) {
          dispatchLocaleEvents(norm);
        }
        return Promise.resolve(_loadedDicts[norm]);
      }
      return loadLocale(norm).then(() => {
        if (currentLang === norm) {
          renderDomTranslations(norm);
          if (!isSilent) dispatchLocaleEvents(norm);
        }
        return _loadedDicts[norm] || null;
      });
    }
    return Promise.resolve(loadNodeDictSync(norm));
  }

  function applyTheme() {
    if (hasDoc && document.documentElement.hasAttribute('data-storefront')) return;
    if (!isNode && window.TikumTheme && typeof window.TikumTheme.set === 'function') {
      window.TikumTheme.set('dark');
    }
    if (hasDoc) {
      document.documentElement.setAttribute('data-theme', 'dark');
      document.body && document.body.classList.add('dark-mode');
    }
  }

  function toggleLang() {
    return applyLanguage(currentLang === 'en' ? 'id' : 'en', { syncUrl: true });
  }

  function openLangModal() { return; }
  function closeLangModal() { return; }

  if (hasDoc) {
    const boot = () => {
      if (!window.TikumTheme) applyTheme('dark');
      // Preload English fallback silently when non-English active, then apply active locale without overwriting existing choice
      if (currentLang !== 'en') loadLocale('en');
      applyLanguage(currentLang, { persist: false, skipServerSync: true, forceEvents: true });
    };
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', boot);
    } else {
      boot();
    }
  }

  const TikumI18n = {
    t,
    getLang: () => currentLang,
    getLocale: () => currentLang,
    getBcp47: (lang) => (LANGUAGES.find(l => l.code === (normalizeLang(lang) || currentLang)) || LANGUAGES[0]).bcp47,
    getTheme: () => 'dark',
    setLang: applyLanguage,
    setLocale: applyLanguage,
    applyLanguage,
    loadLocale,
    setTheme: () => applyTheme('dark'),
    translateStatus,
    translateError,
    formatDate,
    formatNumber,
    formatCurrency,
    getLocaleTag,
    normalizeLang,
    resolveInitialLanguage,
    toggleLang,
    openLangModal,
    closeLangModal,
    toggleTheme: () => applyTheme('dark'),
    translations,
    DICTIONARY: translations,
    manifest: I18N_BUNDLE_MANIFEST,
    languages: LANGUAGES,
    tier2Languages: TIER2_LOCALES,
    reservedFutureLocales: RESERVED_FUTURE_CODES,
    getTier2Locales: () => [],
    getSupportedLocales: () => LANGUAGES.map(l => ({ ...l })),
    getMissingKeyWarnings: () => Array.from(_warnedMissing)
  };

  if (!isNode) {
    window.TikumI18n = TikumI18n;
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = TikumI18n;
  }
})();
