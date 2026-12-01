/**
 * TIKUM First-Party GTM Funnel & Social Share Helper
 * Captures non-PII UTM parameters into sessionStorage and dispatches
 * privacy-safe funnel telemetry to POST /api/gtm/track.
 */
(function () {
  'use strict';

  var STORAGE_KEY = 'tikum_gtm_utm_v1';

  function sanitizeParam(val, maxLen) {
    if (!val) return null;
    var clean = String(val).toLowerCase();
    return /^[a-z0-9_-]{1,40}$/.test(clean) ? clean : null;
  }

  function readStoredAttribution() {
    try {
      var raw = sessionStorage.getItem(STORAGE_KEY);
      if (raw) return JSON.parse(raw) || {};
    } catch (_) {}
    return {};
  }

  function captureAttribution() {
    var current = readStoredAttribution();
    try {
      var params = new URLSearchParams(window.location.search || '');
      var src = sanitizeParam(params.get('utm_source'), 80);
      var med = sanitizeParam(params.get('utm_medium'), 80);
      var cmp = sanitizeParam(params.get('utm_campaign'), 80);
      if (src) current.utm_source = src;
      if (med) current.utm_medium = med;
      if (cmp) current.utm_campaign = cmp;
      if (!current.referrer_path) {
        var refPath = window.location.pathname || '/';
        if (document.referrer) {
          try {
            var u = new URL(document.referrer);
            if (u.origin === window.location.origin) {
              refPath = u.pathname || refPath;
            } else {
              refPath = '/';
            }
          } catch (_) {}
        }
        current.referrer_path = /^\/[a-zA-Z0-9/_-]{0,120}$/.test(refPath) ? refPath : '/';
      }
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify(current));
    } catch (_) {}
    return current;
  }

  function getAttribution() {
    return captureAttribution();
  }

  function getActiveLocale() {
    if (window.TikumI18n && typeof window.TikumI18n.getLang === 'function') {
      return window.TikumI18n.getLang() || 'id';
    }
    return (document.documentElement && document.documentElement.lang) || 'id';
  }

  function track(eventType, eventId, meta) {
    try {
      var attr = getAttribution();
      meta = meta && typeof meta === 'object' ? meta : {};
      var safeMeta = {};
      ['fulfillment_type', 'verdict', 'channel', 'surface', 'ticket_qty', 'below_min_floor'].forEach(function (key) { if (Object.prototype.hasOwnProperty.call(meta, key)) safeMeta[key] = meta[key]; });
      if (eventType.indexOf('WAITLIST_') === 0) { safeMeta = { surface: 'waitlist' }; }
      var body = {
        event_type: String(eventType || '').toUpperCase(),
        event_id: eventId ? String(eventId).slice(0, 120) : null,
        utm_source: attr.utm_source || null,
        utm_medium: attr.utm_medium || null,
        utm_campaign: attr.utm_campaign || null,
        referrer_path: attr.referrer_path || (window.location.pathname || '/'),
        locale: getActiveLocale(),
        meta_json: safeMeta
      };
      if (typeof fetch === 'function') {
        fetch('/api/gtm/track', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          keepalive: true
        }).catch(function () {});
      }
    } catch (_) {}
  }

  function buildEventShareUrl(slug, channel) {
    var cleanSlug = String(slug || '').replace(/^\/+/, '');
    var base = 'https://tikum.app/events/' + encodeURIComponent(cleanSlug);
    return base + '?utm_source=' + encodeURIComponent(channel || 'share') + '&utm_medium=social&utm_campaign=event_share';
  }

  function buildShareCopy(title, shareUrl) {
    return 'Cek tiket "' + (title || 'Event') + '" di TIKUM — anti-calo (maks markup +30%) & dana ditahan sistem hingga serah terima: ' + shareUrl;
  }

  function copyText(text) {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      return navigator.clipboard.writeText(text).catch(function () {
        fallbackCopy(text);
      });
    }
    fallbackCopy(text);
    return Promise.resolve();
  }

  function fallbackCopy(text) {
    try {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    } catch (_) {}
  }

  function initDelegation() {
    captureAttribution();
    document.addEventListener('click', function (e) {
      var shareBtn = e.target.closest('[data-gtm-share]');
      if (shareBtn) {
        var channel = shareBtn.getAttribute('data-gtm-share');
        var slug = shareBtn.getAttribute('data-event-slug') || '';
        var eventId = shareBtn.getAttribute('data-event-id') || slug || null;
        var title = shareBtn.getAttribute('data-event-title') || 'Event TIKUM';
        var url = buildEventShareUrl(slug, channel);
        var text = buildShareCopy(title, url);
        track('SHARE_CLICKED', eventId, { channel: channel, surface: window.location.pathname === '/events' ? 'events_list' : 'event_detail' });

        if (channel === 'whatsapp') {
          window.open('https://wa.me/?text=' + encodeURIComponent(text), '_blank', 'noopener,noreferrer');
        } else if (channel === 'x') {
          window.open('https://twitter.com/intent/tweet?text=' + encodeURIComponent('Cek tiket "' + title + '" anti-calo maks +30% di TIKUM:') + '&url=' + encodeURIComponent(url), '_blank', 'noopener,noreferrer');
        } else if (channel === 'copy') {
          copyText(url);
          var labelEl = shareBtn.querySelector('[data-copy-label]') || shareBtn;
          var origHtml = labelEl.innerHTML;
          var copiedText = (window.TikumI18n && window.TikumI18n.t) ? window.TikumI18n.t('share.copied', 'Link tersalin') : 'Link tersalin';
          labelEl.textContent = copiedText;
          setTimeout(function () { labelEl.innerHTML = origHtml; }, 1800);
        }
        return;
      }

      var sellEl = e.target.closest('[data-gtm-sell-cta]');
      if (sellEl) {
        var evId = sellEl.getAttribute('data-event-id') || null;
        track('SELL_CTA_CLICKED', evId, { surface: window.location.pathname === '/events' ? 'events_list' : 'event_detail' });
      }
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initDelegation);
  } else {
    initDelegation();
  }

  window.TikumGtm = {
    captureAttribution: captureAttribution,
    getAttribution: getAttribution,
    track: track,
    copyText: copyText,
    buildEventShareUrl: buildEventShareUrl
  };
})();
