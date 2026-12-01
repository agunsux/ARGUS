/**
 * TIKUM Admin GTM Command & Supply-Demand Matcher Controller
 * Drives #viewGtmCommand in /admin using window.adminFetch().
 */
(function () {
  'use strict';

  var cachedMatrix = [];
  var currentGapFilter = 'ALL';

  function esc(str) {
    return String(str === null || str === undefined ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function formatStatusTag(status) {
    if (status === 'NEED_SUPPLY') {
      return '<span class="tag tag-critical"><i class="fa-solid fa-fire"></i> NEED_SUPPLY</span>';
    }
    if (status === 'READY_TO_MATCH') {
      return '<span class="tag tag-success"><i class="fa-solid fa-handshake"></i> READY_TO_MATCH</span>';
    }
    if (status === 'NEED_DEMAND') {
      return '<span class="tag tag-medium"><i class="fa-solid fa-bullhorn"></i> NEED_DEMAND</span>';
    }
    return '<span class="tag tag-neutral">IDLE</span>';
  }

  function renderMatrixTable() {
    var tbody = document.getElementById('gtmGapMatrixBody');
    if (!tbody) return;

    var rows = cachedMatrix.filter(function (row) {
      return currentGapFilter === 'ALL' || row.gap_status === currentGapFilter;
    });

    if (!rows.length) {
      tbody.innerHTML = '<tr><td colspan="6" style="text-align:center; padding:22px; color:#94a3b8;">Tidak ada event pada filter status ini.</td></tr>';
      return;
    }

    tbody.innerHTML = rows.map(function (ev) {
      var recentHtml = (ev.recent_waitlist || []).slice(0, 2).map(function (w) {
        return '<div class="mono" style="font-size:10.5px; color:#CBD5E1;">' +
          esc(w.contact_whatsapp_masked) + ' &middot; ' + w.quantity + 'x' +
          (w.utm_source ? ' [' + esc(w.utm_source) + ']' : '') +
          '</div>';
      }).join('');

      var areaTag = ev.is_pic_area
        ? '<span class="tag tag-success" style="font-size:9.5px;">PIC Ready (9%)</span>'
        : '<span class="tag tag-neutral" style="font-size:9.5px;">Transfer Mandiri (6%)</span>';

      return '<tr>' +
        '<td>' +
          '<div style="font-weight:700; color:#FFFFFF;">' + esc(ev.title) + '</div>' +
          '<div style="font-size:11px; color:#94a3b8; margin-top:2px;">' + esc(ev.city) + ' &middot; ' + esc(ev.date || 'TBA') + ' ' + areaTag + '</div>' +
        '</td>' +
        '<td>' +
          '<div class="mono" style="font-weight:800; color:#E36F45;">' + ev.waitlist_count + ' req (' + ev.total_tickets_requested + ' tiket)</div>' +
          recentHtml +
        '</td>' +
        '<td class="mono" style="font-weight:700; color:#34D399;">' + ev.active_listing_count + '</td>' +
        '<td>' + formatStatusTag(ev.gap_status) + '</td>' +
        '<td class="mono">' + (ev.gap_score >= 0 ? '+' + ev.gap_score : String(ev.gap_score)) + '</td>' +
        '<td>' +
          '<div style="display:flex; gap:6px; flex-wrap:wrap;">' +
            '<a href="' + esc(ev.wa_outreach_url) + '" target="_blank" rel="noopener noreferrer" class="btn btn-secondary btn-sm" style="text-decoration:none; color:#34D399;"><i class="fa-brands fa-whatsapp"></i> Outreach</a>' +
            '<button type="button" class="btn btn-primary btn-sm" data-gtm-social-kit="' + esc(ev.event_id) + '"><i class="fa-solid fa-share-nodes"></i> Copy Promo</button>' +
          '</div>' +
        '</td>' +
      '</tr>';
    }).join('');
  }

  async function loadGtmCommandView() {
    var daysEl = document.getElementById('gtmDaysFilter');
    var days = daysEl ? daysEl.value : '30';
    var tbody = document.getElementById('gtmGapMatrixBody');
    if (tbody) {
      tbody.innerHTML = '<tr><td colspan="6" style="text-align:center; padding:22px; color:#94a3b8;"><i class="fa-solid fa-spinner fa-spin"></i> Memuat metrik GTM &amp; Gap Matrix...</td></tr>';
    }

    try {
      var res = await window.adminFetch('/api/admin/gtm/overview?days=' + encodeURIComponent(days));
      if (!res.ok) throw new Error('HTTP ' + res.status);
      var data = await res.json();
      var kpis = data.kpis || {};

      var setTxt = function (id, val) {
        var el = document.getElementById(id);
        if (el) el.textContent = String(val);
      };
      setTxt('gtmKpiWaitlist', kpis.total_waitlist || 0);
      setTxt('gtmKpiListings', kpis.total_active_listings || 0);
      setTxt('gtmKpiFunnel7d', kpis.total_funnel_events_7d || 0);
      setTxt('gtmKpiFunnel30d', kpis.total_funnel_events_30d || 0);
      setTxt('gtmKpiNeedSupply', kpis.need_supply_events || 0);

      var badge = document.getElementById('sidebarGtmGapBadge');
      if (badge) {
        var needCnt = kpis.need_supply_events || 0;
        badge.textContent = String(needCnt);
        badge.style.display = needCnt > 0 ? 'inline-block' : 'none';
      }

      var utmList = document.getElementById('gtmTopUtmList');
      if (utmList) {
        var sources = data.top_utm_sources || [];
        if (!sources.length) {
          utmList.innerHTML = '<div style="font-size:12px; color:#94a3b8;">Belum ada atribusi UTM tercatat pada periode ini.</div>';
        } else {
          utmList.innerHTML = sources.map(function (u) {
            return '<div style="display:flex; justify-content:space-between; align-items:center; padding:6px 10px; background:#172333; border:1px solid #1e293b; border-radius:6px; font-size:12px;">' +
              '<span class="mono" style="color:#F3EBDD; font-weight:700;">' + esc(u.source) + '</span>' +
              '<span class="mono" style="color:#CBD5E1;">' + u.total + ' (F:' + u.funnel_count + ' / W:' + u.waitlist_count + ')</span>' +
            '</div>';
          }).join('');
        }
      }

      cachedMatrix = data.gap_matrix || [];
      renderMatrixTable();
    } catch (err) {
      if (tbody) {
        tbody.innerHTML = '<tr><td colspan="6" style="text-align:center; padding:22px; color:#f87171;">Gagal memuat GTM Command: ' + esc(err.message) + '</td></tr>';
      }
    }
  }

  async function downloadGtmWaitlistCsv() {
    try {
      var res = await window.adminFetch('/api/admin/gtm/waitlist-export.csv');
      if (!res.ok) throw new Error('HTTP ' + res.status);
      var csvText = await res.text();
      var blob = new Blob([csvText], { type: 'text/csv;charset=utf-8;' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = 'tikum-waitlist-utm-export.csv';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      if (typeof window.showToast === 'function') {
        window.showToast('CSV Waitlist & UTM berhasil diunduh.', 'success');
      }
    } catch (err) {
      if (typeof window.showToast === 'function') {
        window.showToast('Gagal export CSV: ' + err.message, 'danger');
      }
    }
  }

  async function openSocialKitModal(eventId) {
    var modal = document.getElementById('gtmSocialKitModal');
    var body = document.getElementById('gtmSocialKitBody');
    var titleEl = document.getElementById('gtmSocialKitTitle');
    if (!modal || !body) return;
    body.innerHTML = '<div style="padding:24px; text-align:center; color:#94a3b8;"><i class="fa-solid fa-spinner fa-spin"></i> Menyiapkan copy promo...</div>';
    modal.style.display = 'flex';

    try {
      var res = await window.adminFetch('/api/admin/gtm/social-kit/' + encodeURIComponent(eventId));
      if (!res.ok) throw new Error('HTTP ' + res.status);
      var data = await res.json();
      if (titleEl && data.event) {
        titleEl.textContent = 'Social Promo Kit — ' + data.event.title;
      }
      var tplMap = data.templates || {};
      var keys = ['x_twitter', 'whatsapp_group', 'instagram_tiktok'];
      body.innerHTML = keys.map(function (k) {
        var tpl = tplMap[k];
        if (!tpl) return '';
        return '<div style="background:#172333; border:1px solid #1e293b; border-radius:8px; padding:12px; margin-bottom:12px;">' +
          '<div style="display:flex; justify-content:space-between; align-items:center; gap:8px; margin-bottom:8px;">' +
            '<strong style="font-size:12.5px; color:#F3EBDD;">' + esc(tpl.label) + '</strong>' +
            '<button type="button" class="btn btn-primary btn-sm" data-copy-promo-key="' + esc(k) + '"><i class="fa-solid fa-copy"></i> Salin Copy</button>' +
          '</div>' +
          '<textarea id="gtmPromoText_' + esc(k) + '" readonly rows="5" style="width:100%; box-sizing:border-box; background:#0b1120; color:#e2e8f0; border:1px solid #334155; border-radius:6px; padding:8px; font-size:12px; line-height:1.45;">' + esc(tpl.text) + '</textarea>' +
        '</div>';
      }).join('');
    } catch (err) {
      body.innerHTML = '<div style="padding:20px; color:#f87171;">Gagal memuat social kit: ' + esc(err.message) + '</div>';
    }
  }

  function closeSocialKitModal() {
    var modal = document.getElementById('gtmSocialKitModal');
    if (modal) modal.style.display = 'none';
  }

  document.addEventListener('click', function (e) {
    var filterBtn = e.target.closest('[data-gtm-gap-filter]');
    if (filterBtn) {
      currentGapFilter = filterBtn.getAttribute('data-gtm-gap-filter') || 'ALL';
      document.querySelectorAll('[data-gtm-gap-filter]').forEach(function (b) {
        b.style.borderColor = (b === filterBtn) ? '#E36F45' : '';
        b.style.color = (b === filterBtn) ? '#FFFFFF' : '';
      });
      renderMatrixTable();
      return;
    }

    var socialBtn = e.target.closest('[data-gtm-social-kit]');
    if (socialBtn) {
      openSocialKitModal(socialBtn.getAttribute('data-gtm-social-kit'));
      return;
    }

    var copyBtn = e.target.closest('[data-copy-promo-key]');
    if (copyBtn) {
      var key = copyBtn.getAttribute('data-copy-promo-key');
      var ta = document.getElementById('gtmPromoText_' + key);
      if (ta) {
        if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
          navigator.clipboard.writeText(ta.value).catch(function () {});
        } else {
          ta.select();
          document.execCommand('copy');
        }
        var orig = copyBtn.innerHTML;
        copyBtn.innerHTML = '<i class="fa-solid fa-check"></i> Tersalin!';
        setTimeout(function () { copyBtn.innerHTML = orig; }, 1600);
      }
    }
  });

  window.loadGtmCommandView = loadGtmCommandView;
  window.downloadGtmWaitlistCsv = downloadGtmWaitlistCsv;
  window.closeGtmSocialKitModal = closeSocialKitModal;
})();
