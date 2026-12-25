'use strict';

(function initSuratKuasaGenerator() {
  const fields = {
    sellerName: document.getElementById('sk-seller-name'),
    sellerNik: document.getElementById('sk-seller-nik'),
    buyerName: document.getElementById('sk-buyer-name'),
    buyerNik: document.getElementById('sk-buyer-nik'),
    eventName: document.getElementById('sk-event-name'),
    eventDate: document.getElementById('sk-event-date'),
    seatCategory: document.getElementById('sk-seat-category'),
    bookingCode: document.getElementById('sk-booking-code')
  };

  if (!fields.sellerName) return;

  const outputs = {
    sellerName: document.querySelectorAll('[data-sk-out="sellerName"]'),
    sellerNik: document.querySelectorAll('[data-sk-out="sellerNik"]'),
    buyerName: document.querySelectorAll('[data-sk-out="buyerName"]'),
    buyerNik: document.querySelectorAll('[data-sk-out="buyerNik"]'),
    eventName: document.querySelectorAll('[data-sk-out="eventName"]'),
    eventDate: document.querySelectorAll('[data-sk-out="eventDate"]'),
    seatCategory: document.querySelectorAll('[data-sk-out="seatCategory"]'),
    bookingCode: document.querySelectorAll('[data-sk-out="bookingCode"]'),
    signedDate: document.querySelectorAll('[data-sk-out="signedDate"]')
  };

  const placeholders = {
    sellerName: '................................................',
    sellerNik: '................................................',
    buyerName: '................................................',
    buyerNik: '................................................',
    eventName: '................................................',
    eventDate: '................................................',
    seatCategory: '................................................',
    bookingCode: '................................................'
  };

  function formatDateIndonesian(isoDate) {
    if (!isoDate) return placeholders.eventDate;
    const parsed = new Date(isoDate + 'T00:00:00');
    if (Number.isNaN(parsed.getTime())) return isoDate;
    try {
      return new Intl.DateTimeFormat('id-ID', {
        day: 'numeric',
        month: 'long',
        year: 'numeric'
      }).format(parsed);
    } catch (_) {
      return isoDate;
    }
  }

  function renderPreview() {
    Object.keys(fields).forEach(function (key) {
      const input = fields[key];
      const raw = input ? String(input.value || '').trim() : '';
      const displayVal = key === 'eventDate'
        ? (raw ? formatDateIndonesian(raw) : placeholders.eventDate)
        : (raw || placeholders[key]);
      outputs[key].forEach(function (el) {
        el.textContent = displayVal;
      });
    });

    const todayLabel = formatDateIndonesian(new Date().toISOString().slice(0, 10));
    outputs.signedDate.forEach(function (el) {
      el.textContent = todayLabel;
    });
  }

  Object.keys(fields).forEach(function (key) {
    if (fields[key]) {
      fields[key].addEventListener('input', renderPreview);
      fields[key].addEventListener('change', renderPreview);
    }
  });

  const printBtn = document.getElementById('sk-print-btn');
  if (printBtn) {
    printBtn.addEventListener('click', function () {
      renderPreview();
      window.print();
    });
  }

  const resetBtn = document.getElementById('sk-reset-btn');
  if (resetBtn) {
    resetBtn.addEventListener('click', function () {
      Object.keys(fields).forEach(function (key) {
        if (fields[key]) fields[key].value = '';
      });
      renderPreview();
    });
  }

  renderPreview();
})();
