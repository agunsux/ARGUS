'use strict';

const fs = require('node:fs');
const path = require('node:path');
const hygiene = require('../../src/discovery/CatalogHygienePolicy');
const {
  CuratedCatalogPolicy,
  SUPPORTED_BI_FX_CURRENCIES,
  OFFICIAL_MIN_TICKET_PRICE
} = require('../../src/discovery/CuratedCatalogPolicy');
const { safeFetch, redactErrorMessage } = require('./safe_http');

const BI_FX_URL = 'https://www.bi.go.id/id/statistik/informasi-kurs/transaksi-bi/default.aspx';
const JINA_READER_PREFIX = 'https://r.jina.ai/';
const TIKUM_LIVE_EVENTS_URL = 'https://tikum.app/api/events';
const TARGET_CURRENCIES = ['SGD', 'MYR', 'THB', 'PHP', 'VND'];

// Reasonable IDR-per-1-unit bounds to catch unit-100 mistakes (e.g. VND=70) or corrupted HTML parses.
const SANITY_BOUNDS_IDR_PER_UNIT = Object.freeze({
  SGD: { min: 5000, max: 30000 },
  MYR: { min: 1500, max: 12000 },
  THB: { min: 150, max: 2000 },
  PHP: { min: 80, max: 1000 },
  VND: { min: 0.1, max: 5 }
});

const MONTH_MAP = Object.freeze({
  jan: '01', januari: '01', january: '01',
  feb: '02', februari: '02', february: '02',
  mar: '03', maret: '03', march: '03',
  apr: '04', april: '04',
  mei: '05', may: '05',
  jun: '06', juni: '06', june: '06',
  jul: '07', juli: '07', july: '07',
  agu: '08', agustus: '08', aug: '08', august: '08',
  sep: '09', sept: '09', september: '09',
  okt: '10', oktober: '10', oct: '10', october: '10',
  nov: '11', november: '11',
  des: '12', desember: '12', dec: '12', december: '12'
});

const COUNTRY_TO_CURRENCY = Object.freeze({
  ID: 'IDR',
  SG: 'SGD',
  MY: 'MYR',
  TH: 'THB',
  PH: 'PHP',
  VN: 'VND'
});

function formatWibTimestamp(now = new Date()) {
  const wibDate = new Date(now.getTime() + 7 * 3600 * 1000);
  return wibDate.toISOString().replace('Z', '+07:00');
}

function decodeHtmlEntities(str) {
  return String(str || '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
    .replace(/\s+/g, ' ')
    .trim();
}

function stripTags(str) {
  return decodeHtmlEntities(String(str || '').replace(/<[^>]+>/g, ' '));
}

function parseLocalizedNumber(raw) {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : NaN;
  const cleaned = String(raw || '').replace(/[^\d.,-]/g, '').trim();
  if (!cleaned) return NaN;

  const hasComma = cleaned.includes(',');
  const hasDot = cleaned.includes('.');

  if (hasComma && hasDot) {
    // Whichever separator appears last is the decimal separator.
    const lastComma = cleaned.lastIndexOf(',');
    const lastDot = cleaned.lastIndexOf('.');
    if (lastComma > lastDot) {
      // Indonesian style: 14.217,98
      return Number(cleaned.replace(/\./g, '').replace(',', '.'));
    }
    // English style: 14,217.98
    return Number(cleaned.replace(/,/g, ''));
  }
  if (hasComma) {
    const parts = cleaned.split(',');
    if (parts.length === 2 && parts[1].length <= 4) {
      return Number(`${parts[0]}.${parts[1]}`);
    }
    return Number(cleaned.replace(/,/g, ''));
  }
  if (hasDot) {
    const parts = cleaned.split('.');
    if (parts.length > 2 || (parts.length === 2 && parts[1].length === 3 && Number(parts[0]) >= 1)) {
      // Likely Indonesian thousands separator like "14.217" or "1.000.000"
      return Number(cleaned.replace(/\./g, ''));
    }
    return Number(cleaned);
  }
  return Number(cleaned);
}

function roundForCurrency(value, currency) {
  const decimals = currency === 'VND' ? 4 : 2;
  return Number(value.toFixed(decimals));
}

function extractBiReleaseDate(text) {
  const clean = stripTags(text);
  // Priority 1: "Update Terakhir" / "Last Update" context
  const updatePatterns = [
    /(?:update\s+terakhir|last\s+update|per\s+tanggal|tanggal\s+kurs|tanggal)\s*[:\-]?\s*(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})/i,
    /(?:update\s+terakhir|last\s+update|per\s+tanggal|tanggal\s+kurs|tanggal)\s*[:\-]?\s*(\d{4}-\d{2}-\d{2})/i,
    /(?:update\s+terakhir|last\s+update|per\s+tanggal|tanggal\s+kurs|tanggal)\s*[:\-]?\s*(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})/i
  ];
  for (const re of updatePatterns) {
    const m = clean.match(re);
    if (!m) continue;
    if (m.length === 2 && hygiene.isValidIsoDate(m[1])) return m[1];
    if (m.length === 4 && /^[A-Za-z]+$/.test(m[2])) {
      const mm = MONTH_MAP[m[2].toLowerCase()];
      const dd = m[1].padStart(2, '0');
      const iso = mm ? `${m[3]}-${mm}-${dd}` : null;
      if (iso && hygiene.isValidIsoDate(iso)) return iso;
    }
    if (m.length === 4 && /^\d+$/.test(m[2])) {
      const dd = m[1].padStart(2, '0');
      const mm = m[2].padStart(2, '0');
      const iso = `${m[3]}-${mm}-${dd}`;
      if (hygiene.isValidIsoDate(iso)) return iso;
    }
  }

  // Fallback: first unambiguous "DD Month YYYY" date in text
  const monthNames = Object.keys(MONTH_MAP).join('|');
  const genericDateRe = new RegExp(`\\b(\\d{1,2})\\s+(${monthNames})\\s+(20\\d{2})\\b`, 'i');
  const gm = clean.match(genericDateRe);
  if (gm) {
    const mm = MONTH_MAP[gm[2].toLowerCase()];
    const dd = gm[1].padStart(2, '0');
    const iso = mm ? `${gm[3]}-${mm}-${dd}` : null;
    if (iso && hygiene.isValidIsoDate(iso)) return iso;
  }

  // Fallback: ISO YYYY-MM-DD (prefer dates >= 2020)
  const isoMatches = clean.match(/\b20\d{2}-\d{2}-\d{2}\b/g) || [];
  for (const iso of isoMatches) {
    if (hygiene.isValidIsoDate(iso)) return iso;
  }
  return null;
}

function buildNormalizedRate(currency, rawUnit, rawSell, rawBuy) {
  const unit = parseLocalizedNumber(rawUnit);
  const sell = parseLocalizedNumber(rawSell);
  const buy = parseLocalizedNumber(rawBuy);
  if (!Number.isFinite(unit) || unit <= 0) {
    return { error: `INVALID_UNIT_${currency}` };
  }
  if (!Number.isFinite(sell) || !Number.isFinite(buy) || sell <= 0 || buy <= 0) {
    return { error: `INVALID_RATE_${currency}` };
  }
  if (sell < buy) {
    return { error: `SELL_BELOW_BUY_${currency}` };
  }
  const buyPerUnit = roundForCurrency(buy / unit, currency);
  const sellPerUnit = roundForCurrency(sell / unit, currency);
  const finalSell = sellPerUnit < buyPerUnit ? buyPerUnit : sellPerUnit;
  const midPerUnit = roundForCurrency((buyPerUnit + finalSell) / 2, currency);
  const bounds = SANITY_BOUNDS_IDR_PER_UNIT[currency];
  if (!bounds || midPerUnit < bounds.min || midPerUnit > bounds.max || buyPerUnit < bounds.min || finalSell > bounds.max) {
    return {
      error: `SANITY_BOUND_VIOLATION_${currency}`,
      detail: { currency, rawUnit: unit, rawSell: sell, rawBuy: buy, midPerUnit, bounds }
    };
  }
  return {
    rate: {
      buy: buyPerUnit,
      sell: finalSell,
      unit: 1
    },
    meta: {
      raw_unit: unit,
      raw_buy: buy,
      raw_sell: sell,
      mid_idr_per_unit: midPerUnit
    }
  };
}

function detectSellBuyOrderFromHeader(cells) {
  const lower = cells.map(c => c.toLowerCase());
  const sellIdx = lower.findIndex(c => /jual|sell/.test(c));
  const buyIdx = lower.findIndex(c => /beli|buy/.test(c));
  const unitIdx = lower.findIndex(c => /nilai|unit|value/.test(c));
  const ccyIdx = lower.findIndex(c => /mata\s*uang|currency|kode/.test(c));
  if (sellIdx >= 0 && buyIdx >= 0) {
    return {
      ccyIdx: ccyIdx >= 0 ? ccyIdx : 0,
      unitIdx: unitIdx >= 0 ? unitIdx : 1,
      sellIdx,
      buyIdx
    };
  }
  // Standard Bank Indonesia Kurs Transaksi column order: Mata Uang | Nilai | Kurs Jual | Kurs Beli
  return { ccyIdx: 0, unitIdx: 1, sellIdx: 2, buyIdx: 3 };
}

function parseBiFxHtml(html) {
  const source = String(html || '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ');
  const bi_release_date = extractBiReleaseDate(source);
  const rows = [];
  const rowMatches = source.match(/<tr\b[^>]*>[\s\S]*?<\/tr>/gi) || [];
  let cols = { ccyIdx: 0, unitIdx: 1, sellIdx: 2, buyIdx: 3 };

  for (const tr of rowMatches) {
    const headerCells = [...tr.matchAll(/<th\b[^>]*>([\s\S]*?)<\/th>/gi)].map(m => stripTags(m[1]));
    if (headerCells.length >= 3 && headerCells.some(c => /jual|sell/i.test(c)) && headerCells.some(c => /beli|buy/i.test(c))) {
      cols = detectSellBuyOrderFromHeader(headerCells);
      continue;
    }
    const cells = [...tr.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map(m => stripTags(m[1]));
    if (cells.length >= 4) {
      rows.push(cells);
    }
  }

  return extractRatesFromRows(rows, cols, bi_release_date);
}

function parseBiFxMarkdown(markdown) {
  const source = String(markdown || '');
  const bi_release_date = extractBiReleaseDate(source);
  const lines = source.split(/\r?\n/);
  const rows = [];
  let cols = { ccyIdx: 0, unitIdx: 1, sellIdx: 2, buyIdx: 3 };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.includes('|')) {
      const cells = line.split('|').map(c => c.trim()).filter((_, idx, arr) => {
        if (idx === 0 && arr[0] === '') return false;
        if (idx === arr.length - 1 && arr[arr.length - 1] === '') return false;
        return true;
      });
      if (cells.length >= 3 && cells.some(c => /jual|sell/i.test(c)) && cells.some(c => /beli|buy/i.test(c))) {
        cols = detectSellBuyOrderFromHeader(cells);
        continue;
      }
      if (cells.length >= 4 && !cells.every(c => /^:?-{2,}:?$/.test(c))) {
        rows.push(cells);
      }
      continue;
    }
    // Space/tab-separated fallback row e.g. "VND 100 71,00 70,00"
    const m = line.match(/^(SGD|MYR|THB|PHP|VND)\s+([\d.,]+)\s+([\d.,]+)\s+([\d.,]+)\b/i);
    if (m) {
      rows.push([m[1].toUpperCase(), m[2], m[3], m[4]]);
    }
  }

  return extractRatesFromRows(rows, cols, bi_release_date);
}

function extractRatesFromRows(rows, cols, bi_release_date) {
  const rates = {};
  const details = {};
  const errors = [];

  for (const cells of rows) {
    const ccyToken = String(cells[cols.ccyIdx] || '').trim().toUpperCase().match(/\b(SGD|MYR|THB|PHP|VND)\b/);
    if (!ccyToken) continue;
    const ccy = ccyToken[1];
    if (rates[ccy]) continue;

    const unitCell = cells[cols.unitIdx];
    const sellCell = cells[cols.sellIdx];
    const buyCell = cells[cols.buyIdx];
    const built = buildNormalizedRate(ccy, unitCell, sellCell, buyCell);
    if (built.error) {
      errors.push(built.error);
      continue;
    }
    rates[ccy] = built.rate;
    details[ccy] = built.meta;
  }

  const missing = TARGET_CURRENCIES.filter(c => !rates[c]);
  if (missing.length > 0) {
    errors.push(`MISSING_CURRENCIES:${missing.join(',')}`);
  }
  if (!bi_release_date) {
    errors.push('MISSING_BI_RELEASE_DATE');
  }

  return {
    ok: missing.length === 0 && Boolean(bi_release_date) && errors.length === 0,
    bi_release_date,
    rates,
    details,
    missing,
    errors
  };
}

function verifyAgainstCuratedCatalogPolicy(payloadObj, todayWib) {
  const prevEnv = process.env.TIKUM_BI_FX_JSON;
  const compact = JSON.stringify(payloadObj);
  const perCurrency = {};
  let allOk = true;

  try {
    process.env.TIKUM_BI_FX_JSON = compact;
    const ageMs = Date.parse(todayWib) - Date.parse(payloadObj.date);
    const freshnessOk = Number.isFinite(ageMs) && ageMs >= 0 && ageMs <= 4 * 86400000;

    for (const ccy of TARGET_CURRENCIES) {
      if (!SUPPORTED_BI_FX_CURRENCIES.has(ccy)) {
        perCurrency[ccy] = { ok: false, reason: 'UNSUPPORTED_BY_POLICY' };
        allOk = false;
        continue;
      }
      const idrPerUnit = CuratedCatalogPolicy.getComparablePriceIdr(1, ccy);
      const rateValid = Number.isFinite(idrPerUnit) && idrPerUnit > 0;
      const bounds = SANITY_BOUNDS_IDR_PER_UNIT[ccy];
      const inBounds = rateValid && idrPerUnit >= bounds.min && idrPerUnit <= bounds.max;
      const thresholdNative = rateValid ? OFFICIAL_MIN_TICKET_PRICE / idrPerUnit : null;
      const aboveTest = thresholdNative
        ? CuratedCatalogPolicy.evaluateOfficialPriceQualification({ min_price: Math.ceil(thresholdNative * 1.1), currency: ccy })
        : { qualified: false, reason: 'NO_RATE' };
      const belowTest = thresholdNative
        ? CuratedCatalogPolicy.evaluateOfficialPriceQualification({ min_price: Math.max(0.01, thresholdNative * 0.5), currency: ccy })
        : { qualified: false, reason: 'NO_RATE' };

      const currencyOk = Boolean(
        freshnessOk &&
        inBounds &&
        aboveTest.qualified === true &&
        aboveTest.status === 'QUALIFIED' &&
        aboveTest.reason === 'OFFICIAL_PRICE_QUALIFIED' &&
        belowTest.qualified === false &&
        belowTest.status === 'EXCLUDED_PRICE_TOO_LOW'
      );
      if (!currencyOk) allOk = false;

      perCurrency[ccy] = {
        ok: currencyOk,
        idr_per_unit: rateValid ? roundForCurrency(idrPerUnit, ccy) : null,
        min_native_threshold: thresholdNative ? roundForCurrency(thresholdNative, ccy) : null,
        above_check: aboveTest.status,
        below_check: belowTest.status
      };
    }
  } finally {
    if (prevEnv === undefined) delete process.env.TIKUM_BI_FX_JSON;
    else process.env.TIKUM_BI_FX_JSON = prevEnv;
  }

  return { ok: allOk, per_currency: perCurrency };
}

function summarizeLiveEventsPayload(json) {
  const events = Array.isArray(json?.events) ? json.events : (Array.isArray(json) ? json : []);
  const byCurrency = { IDR: 0, SGD: 0, MYR: 0, THB: 0, PHP: 0, VND: 0, OTHER: 0 };
  const byCountry = {};
  for (const ev of events) {
    const coverage = hygiene.classifyEventCoverage(ev);
    const country = coverage.countryCode || 'ID';
    byCountry[country] = (byCountry[country] || 0) + 1;
    const ccy = COUNTRY_TO_CURRENCY[country] || 'OTHER';
    byCurrency[ccy] = (byCurrency[ccy] || 0) + 1;
  }
  const seaTotal = byCurrency.SGD + byCurrency.MYR + byCurrency.THB + byCurrency.PHP + byCurrency.VND;
  const activeSeaCurrencies = ['SGD', 'MYR', 'THB', 'PHP', 'VND'].filter(c => byCurrency[c] > 0);
  // ALERT_SEA_DROP when SEA disappears completely or collapses sharply while catalog is populated.
  const seaHealthStatus = seaTotal === 0 || (events.length >= 10 && seaTotal < 2)
    ? 'ALERT_SEA_DROP'
    : 'HEALTHY';
  return {
    total_active_events: events.length,
    sea_total_events: seaTotal,
    active_sea_currencies: activeSeaCurrencies,
    by_currency: byCurrency,
    by_country: byCountry,
    sea_health_status: seaHealthStatus
  };
}

async function fetchBiFx({ fetchImpl = globalThis.fetch, lookupImpl = null, jinaApiKey = process.env.JINA_API_KEY } = {}) {
  const errors = [];

  // Primary source: Direct Bank Indonesia page
  try {
    const res = await safeFetch(BI_FX_URL, {
      fetchImpl,
      lookupImpl,
      timeoutMs: 15000,
      maxBytes: 2 * 1024 * 1024,
      headers: { accept: 'text/html,application/xhtml+xml' }
    });
    if (res.ok) {
      const parsed = parseBiFxHtml(res.text());
      if (parsed.ok) {
        return { source_used: 'BI_DIRECT', parsed, errors };
      }
      errors.push(`BI_DIRECT_PARSE_INCOMPLETE:${parsed.errors.join('|')}`);
    } else {
      errors.push(`BI_DIRECT_HTTP_${res.status}`);
    }
  } catch (err) {
    errors.push(`BI_DIRECT_ERROR:${redactErrorMessage(err)}`);
  }

  // Fallback $0 source: Jina Reader
  try {
    const jinaHeaders = { accept: 'text/plain,text/markdown' };
    if (jinaApiKey && String(jinaApiKey).trim()) {
      jinaHeaders.authorization = `Bearer ${String(jinaApiKey).trim()}`;
    }
    const res = await safeFetch(`${JINA_READER_PREFIX}${BI_FX_URL}`, {
      fetchImpl,
      lookupImpl,
      timeoutMs: 20000,
      maxBytes: 1 * 1024 * 1024,
      headers: jinaHeaders
    });
    if (res.ok) {
      const body = res.text();
      // Jina sometimes wraps Markdown cleanly, or returns raw HTML/text.
      const parsedMd = parseBiFxMarkdown(body);
      const parsed = parsedMd.ok ? parsedMd : parseBiFxHtml(body);
      if (parsed.ok) {
        return { source_used: 'JINA_READER', parsed, errors };
      }
      errors.push(`JINA_PARSE_INCOMPLETE:${parsedMd.errors.join('|')}`);
      return { source_used: 'FAILED', parsed: parsedMd, errors };
    }
    errors.push(`JINA_HTTP_${res.status}`);
  } catch (err) {
    errors.push(`JINA_ERROR:${redactErrorMessage(err)}`);
  }

  return {
    source_used: 'FAILED',
    parsed: { ok: false, bi_release_date: null, rates: {}, details: {}, missing: [...TARGET_CURRENCIES], errors: ['ALL_BI_SOURCES_FAILED'] },
    errors
  };
}

async function fetchLiveEventsSummary({ fetchImpl = globalThis.fetch, lookupImpl = null } = {}) {
  try {
    const res = await safeFetch(TIKUM_LIVE_EVENTS_URL, {
      fetchImpl,
      lookupImpl,
      timeoutMs: 15000,
      maxBytes: 2 * 1024 * 1024,
      headers: { accept: 'application/json' }
    });
    if (!res.ok) {
      return {
        ok: false,
        sea_health_status: 'UNAVAILABLE',
        error: `TIKUM_API_HTTP_${res.status}`,
        total_active_events: null,
        sea_total_events: null,
        by_currency: {}
      };
    }
    const json = JSON.parse(res.text());
    return {
      ok: true,
      ...summarizeLiveEventsPayload(json)
    };
  } catch (err) {
    return {
      ok: false,
      sea_health_status: 'UNAVAILABLE',
      error: redactErrorMessage(err),
      total_active_events: null,
      sea_total_events: null,
      by_currency: {}
    };
  }
}

function buildMarkdownSummary(report) {
  const lines = [
    '## TIKUM Kurs Transaksi BI & SEA Catalog Health Report',
    '',
    `- **Checked at (WIB):** \`${report.checked_at_wib}\``,
    `- **Today (WIB):** \`${report.today_wib}\``,
    `- **BI Source Used:** \`${report.bi_source_used}\``,
    `- **BI Release Date:** \`${report.bi_release_date || 'N/A'}\` (age: \`${report.bi_age_days ?? 'N/A'}\` days, policy max \`4\` days)`,
    `- **Policy Validation (` + '`CuratedCatalogPolicy.js`' + `):** ${report.policy_validation_ok ? 'PASS' : 'FAIL'}`,
    `- **Live SEA Health:** \`${report.sea_health_status}\``,
    `- **Needs Attention:** \`${report.needs_attention}\`${report.attention_reasons.length ? ` (${report.attention_reasons.join(', ')})` : ''}`,
    ''
  ];

  lines.push('### Normalized Rates (per 1 currency unit)');
  lines.push('');
  lines.push('| Currency | Raw BI Unit | Buy (IDR) | Sell (IDR) | Mid (IDR) | Policy Check | Min Threshold (Native) |');
  lines.push('| --- | ---: | ---: | ---: | ---: | --- | ---: |');
  for (const ccy of TARGET_CURRENCIES) {
    const r = report.rates[ccy];
    const d = report.rate_details?.[ccy];
    const p = report.policy_validation_details?.[ccy];
    if (r) {
      lines.push(`| ${ccy} | ${d?.raw_unit ?? 1} | ${r.buy} | ${r.sell} | ${d?.mid_idr_per_unit ?? '-'} | ${p?.ok ? 'PASS' : 'FAIL'} | ${p?.min_native_threshold ?? '-'} |`);
    } else {
      lines.push(`| ${ccy} | - | - | - | - | MISSING | - |`);
    }
  }
  lines.push('');

  lines.push('### Live Catalog Breakdown (`GET https://tikum.app/api/events`)');
  lines.push('');
  if (report.live_api_summary?.ok) {
    const b = report.live_api_summary.by_currency;
    lines.push(`- **Total Active Events:** ${report.live_api_summary.total_active_events}`);
    lines.push(`- **SEA Total Events:** ${report.live_api_summary.sea_total_events} (\`${report.sea_health_status}\`)`);
    lines.push(`- **By Currency:** IDR=${b.IDR ?? 0}, SGD=${b.SGD ?? 0}, MYR=${b.MYR ?? 0}, THB=${b.THB ?? 0}, PHP=${b.PHP ?? 0}, VND=${b.VND ?? 0}, OTHER=${b.OTHER ?? 0}`);
  } else {
    lines.push(`- **Live API Status:** UNAVAILABLE (\`${report.live_api_summary?.error || 'UNKNOWN'}\`)`);
  }
  lines.push('');

  if (report.tikum_bi_fx_json_compact && report.policy_validation_ok) {
    lines.push('### Ready-to-Paste `TIKUM_BI_FX_JSON` (Manual Update Only)');
    lines.push('');
    lines.push('```env');
    lines.push(`TIKUM_BI_FX_JSON='${report.tikum_bi_fx_json_compact}'`);
    lines.push('```');
    lines.push('');
    lines.push('> **Manual Refresh Reminder (0% Auto-Write):** Update `/opt/tikum-prod/.env.production` manually after reviewing the rates above, then recreate/restart the app container and verify `https://tikum.app/api/events` shows active SEA events. This workflow never touches VPS, DB, or production cron credentials.');
  } else {
    lines.push('> **Action Required:** Valid `TIKUM_BI_FX_JSON` could not be produced or validated against `CuratedCatalogPolicy.js`. Review errors below before making any production env update.');
  }

  if (report.errors.length > 0) {
    lines.push('');
    lines.push('### Diagnostic Notes');
    for (const e of report.errors) {
      lines.push(`- \`${e}\``);
    }
  }
  lines.push('');
  return lines.join('\n');
}

async function runCheck(options = {}) {
  const {
    now = new Date(),
    fetchImpl = globalThis.fetch,
    lookupImpl = null,
    jinaApiKey = process.env.JINA_API_KEY,
    currentProdBiFxDate = process.env.CURRENT_PROD_BI_FX_DATE || null
  } = options;

  const todayWib = hygiene.getTodayWibIso(now);
  const checkedAtWib = formatWibTimestamp(now);

  const [biOutcome, liveSummary] = await Promise.all([
    fetchBiFx({ fetchImpl, lookupImpl, jinaApiKey }),
    fetchLiveEventsSummary({ fetchImpl, lookupImpl })
  ]);

  const biReleaseDate = biOutcome.parsed.bi_release_date || null;
  const ageMs = biReleaseDate ? Date.parse(todayWib) - Date.parse(biReleaseDate) : NaN;
  const biAgeDays = Number.isFinite(ageMs) ? Math.round(ageMs / 86400000) : null;

  let payloadObj = null;
  let compactJson = null;
  let policyValidation = { ok: false, per_currency: {} };

  if (biOutcome.parsed.ok && biReleaseDate) {
    payloadObj = {
      date: biReleaseDate,
      rates: Object.fromEntries(TARGET_CURRENCIES.map(c => [c, biOutcome.parsed.rates[c]]))
    };
    compactJson = JSON.stringify(payloadObj);
    policyValidation = verifyAgainstCuratedCatalogPolicy(payloadObj, todayWib);
  }

  const attentionReasons = [];
  if (!biOutcome.parsed.ok) attentionReasons.push('BI_PARSE_FAILED');
  if (!policyValidation.ok) attentionReasons.push('POLICY_VALIDATION_FAILED');
  if (liveSummary.sea_health_status === 'ALERT_SEA_DROP') attentionReasons.push('ALERT_SEA_DROP');
  if (liveSummary.sea_health_status === 'UNAVAILABLE') attentionReasons.push('LIVE_API_UNAVAILABLE');
  if (biAgeDays !== null && biAgeDays > 4) attentionReasons.push('BI_RELEASE_OLDER_THAN_4_DAYS');
  if (biReleaseDate && currentProdBiFxDate && biReleaseDate > currentProdBiFxDate) {
    attentionReasons.push('NEWER_BI_RELEASE_AVAILABLE');
  } else if (biReleaseDate && !currentProdBiFxDate && policyValidation.ok) {
    attentionReasons.push('FRESH_BI_SNAPSHOT_READY_FOR_REVIEW');
  }

  const report = {
    checked_at_wib: checkedAtWib,
    today_wib: todayWib,
    bi_source_url: BI_FX_URL,
    bi_source_used: biOutcome.source_used,
    bi_release_date: biReleaseDate,
    bi_age_days: biAgeDays,
    current_prod_bi_fx_date: currentProdBiFxDate || null,
    rates: biOutcome.parsed.rates || {},
    rate_details: biOutcome.parsed.details || {},
    tikum_bi_fx_json_compact: compactJson,
    policy_validation_ok: policyValidation.ok,
    policy_validation_details: policyValidation.per_currency,
    live_api_summary: liveSummary,
    sea_health_status: liveSummary.sea_health_status,
    needs_attention: attentionReasons.length > 0,
    attention_reasons: attentionReasons,
    errors: [...biOutcome.errors, ...(biOutcome.parsed.errors || [])]
  };

  return {
    report,
    markdown: buildMarkdownSummary(report)
  };
}

function parseCliArgs(argv) {
  const args = { dryRun: false, outputJson: null, outputMd: null };
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === '--dry-run') {
      args.dryRun = true;
    } else if (token === '--output-json' && argv[i + 1]) {
      args.outputJson = argv[++i];
    } else if (token === '--output-md' && argv[i + 1]) {
      args.outputMd = argv[++i];
    } else {
      throw new Error(`UNKNOWN_ARG:${token}`);
    }
  }
  return args;
}

function writeFileEnsureDir(filePath, content) {
  const resolved = path.resolve(filePath);
  fs.mkdirSync(path.dirname(resolved), { recursive: true });
  fs.writeFileSync(resolved, content, 'utf8');
}

async function main(argv = process.argv.slice(2)) {
  const args = parseCliArgs(argv);
  const { report, markdown } = await runCheck();

  if (args.outputJson) {
    writeFileEnsureDir(args.outputJson, `${JSON.stringify(report, null, 2)}\n`);
  }
  if (args.outputMd) {
    writeFileEnsureDir(args.outputMd, `${markdown}\n`);
  }

  if (args.dryRun || (!args.outputJson && !args.outputMd)) {
    console.log(markdown);
    console.log(JSON.stringify({
      checked_at_wib: report.checked_at_wib,
      bi_source_used: report.bi_source_used,
      bi_release_date: report.bi_release_date,
      bi_age_days: report.bi_age_days,
      policy_validation_ok: report.policy_validation_ok,
      sea_health_status: report.sea_health_status,
      total_active_events: report.live_api_summary.total_active_events,
      sea_total_events: report.live_api_summary.sea_total_events,
      needs_attention: report.needs_attention,
      attention_reasons: report.attention_reasons
    }, null, 2));
  }
}

if (require.main === module) {
  main().catch(err => {
    console.error(`BI_FX_CHECK_FAILED: ${redactErrorMessage(err)}`);
    process.exitCode = 1;
  });
}

module.exports = {
  BI_FX_URL,
  TIKUM_LIVE_EVENTS_URL,
  TARGET_CURRENCIES,
  SANITY_BOUNDS_IDR_PER_UNIT,
  parseLocalizedNumber,
  extractBiReleaseDate,
  buildNormalizedRate,
  parseBiFxHtml,
  parseBiFxMarkdown,
  verifyAgainstCuratedCatalogPolicy,
  summarizeLiveEventsPayload,
  buildMarkdownSummary,
  runCheck,
  parseCliArgs
};
