'use strict';

/**
 * TIKUM — Regular Upcoming Event Scanner & Validator ($0 GitHub Actions, Human-in-the-Loop)
 *
 * Scans official Tier 1 ID ticketing & Tier 2 ID/SEA promoters/sports registries.
 * Strictly read-only: ZERO auto-write to production DB, 0 B written to public/uploads.
 * Emits NEW_CANDIDATES, STATUS_OR_VENUE_DRIFT, SKIPPED_SUMMARY, and an
 * importer_dry_run_payload compatible with scripts/import_verified_events.js --dry-run.
 */

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const hygiene = require('../src/discovery/CatalogHygienePolicy');
const { CuratedCatalogPolicy } = require('../src/discovery/CuratedCatalogPolicy');
const {
  OFFICIAL_SCAN_MIN_PRICE_IDR,
  SUPPORTED_SCAN_CATEGORIES,
  getSourcesByRegion,
  matchOfficialSource,
  buildSearchQueriesForRegion
} = require('../src/discovery/sources/officialSourceRegistry');
const radar = require('./ops/event_radar_scan');
const { safeFetch, validateExternalUrl, redactErrorMessage } = require('./ops/safe_http');
const { resolveEventImage } = require('../src/discovery/resolveEventImage');

const TIKUM_LIVE_EVENTS_URL = 'https://tikum.app/api/events';
const TIKUM_ARCHIVED_EVENTS_URL = 'https://tikum.app/api/events/archived';
const FALLBACK_POSTER_SVG = '/assets/storefront-fallback.svg';

function mapScanCategory(rawCat, text = '', url = '') {
  const combined = `${rawCat || ''} ${text || ''} ${url || ''}`;
  if (/\b(?:stand[\s-]?up|comedy|komedi|komika|comika|mli)\b/i.test(combined)) return 'STANDUP_COMEDY';
  if (/\b(?:sports?|olahraga|badminton|pbsi|basketball|ibl|proliga|volley|football|soccer|pssi|timnas|marathon|tennis|motogp|svns|f1|boxing)\b/i.test(combined)) return 'SPORTS';
  if (/\b(?:festival|fest\b|dwp|we\s+the\s+fest|pestapora|synchronize|lalala|hammersonic|joyland)\b/i.test(combined)) return 'FESTIVAL';
  if (/\b(?:teater|theater|musical|opera|broadway|ballet|exhibition|fan\s*meet|awards)\b/i.test(combined)) return 'MAJOR_LIVE_EVENT';
  return 'CONCERT';
}

function normalizeImporterCategory(scanCategory) {
  if (scanCategory === 'STANDUP_COMEDY') return 'COMEDY';
  if (scanCategory === 'MAJOR_LIVE_EVENT') return 'CONCERT';
  return scanCategory;
}

function evaluateScanMinPrice(priceInfo, biFxSnapshot = null, minIdrThreshold = OFFICIAL_SCAN_MIN_PRICE_IDR) {
  const baseEval = radar.evaluatePriceQualification(priceInfo, biFxSnapshot);
  if (baseEval.min_face_value_idr !== null && Number.isFinite(baseEval.min_face_value_idr)) {
    if (baseEval.min_face_value_idr < minIdrThreshold) {
      return {
        ...baseEval,
        qualified: false,
        status: 'EXCLUDED_PRICE_TOO_LOW',
        reason: `BELOW_SCAN_MIN_IDR_${minIdrThreshold}`
      };
    }
    return {
      ...baseEval,
      qualified: true,
      status: 'QUALIFIED',
      reason: 'MEETS_SCAN_MIN_IDR'
    };
  }
  return baseEval;
}

function evaluateSourceRegistryProvenance(urlStr) {
  const matched = matchOfficialSource(urlStr);
  if (matched) {
    return {
      hostname: matched.host,
      source_id: matched.id,
      source_name: matched.name,
      tier: matched.tier,
      region: matched.region,
      kind: matched.kind,
      provenance_status: 'ALLOWLISTED_PRIMARY',
      allowlist_match: `OFFICIAL_SOURCE_REGISTRY_TIER_${matched.tier}`
    };
  }
  const fallback = radar.evaluateHostProvenance(urlStr);
  return {
    ...fallback,
    source_id: null,
    source_name: null,
    tier: null,
    region: null,
    kind: null
  };
}

function detectVenueOrStatusDrift(candidate, liveEvents = []) {
  const candUrl = String(candidate.source_url || '').replace(/\/$/, '').toLowerCase();
  const candName = String(candidate.canonical_name || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const candDate = candidate.start_date || null;

  const matched = liveEvents.find(row => {
    const urls = [row.source_url, row.official_event_url, row.official_ticket_url, row.metadata?.source_url]
      .filter(Boolean)
      .map(u => String(u).replace(/\/$/, '').toLowerCase());
    if (candUrl && urls.includes(candUrl)) return true;
    const rowDate = hygiene.getEffectiveEventDateWib(row);
    const rowName = String(row.canonical_name || row.title || row.name || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    return Boolean(candName && rowName && candName === rowName && candDate && rowDate === candDate);
  });

  if (!matched) return null;

  const driftReasons = [];
  const liveVenue = String(matched.venue_name || matched.venue || '').trim().toLowerCase();
  const candVenue = String(candidate.venue || '').trim().toLowerCase();
  if (candVenue && liveVenue && candVenue !== liveVenue && !liveVenue.includes(candVenue) && !candVenue.includes(liveVenue)) {
    driftReasons.push('VENUE_CHANGED');
  }

  const liveTicketStatus = String(matched.ticket_status || matched.metadata?.ticket_status || '').toUpperCase();
  if (candidate.ticket_status_signal &&
      ['SOLD_OUT', 'PARTIAL_SOLD_OUT_HIGH_DEMAND'].includes(candidate.ticket_status_signal) &&
      candidate.ticket_status_signal !== liveTicketStatus) {
    driftReasons.push(`TICKET_STATUS_SIGNAL_${candidate.ticket_status_signal}`);
  }

  const liveShowDates = hygiene.normalizeShowDates(matched);
  const liveStart = hygiene.getEffectiveEventDateWib(matched);
  if ((candidate.show_dates || []).some(d => d !== liveStart && !liveShowDates.includes(d))) {
    driftReasons.push('NEW_SHOW_DATE_DETECTED');
  }

  if (driftReasons.length === 0) return null;
  return {
    matched_event_id: matched.id || matched.event_id || null,
    matched_slug: matched.slug || null,
    drift_reasons: driftReasons,
    previous_venue: matched.venue_name || matched.venue || null,
    detected_venue: candidate.venue || null,
    previous_ticket_status: liveTicketStatus || null,
    detected_ticket_status: candidate.ticket_status_signal || null
  };
}

function toImporterDryRunRecord(candidate, now = new Date()) {
  const verifiedAt = new Date(now).toISOString().replace(/\.\d{3}Z$/, 'Z');
  const evidenceSha = crypto
    .createHash('sha256')
    .update(JSON.stringify({
      source_url: candidate.source_url,
      canonical_name: candidate.canonical_name,
      start_date: candidate.start_date,
      min_face_value_idr: candidate.min_face_value_idr
    }))
    .digest('hex');

  const isHttpsPoster = typeof candidate.image_url === 'string' && /^https:\/\//i.test(candidate.image_url);
  const countryCode = /^[A-Z]{2}$/.test(String(candidate.country || '').toUpperCase())
    ? String(candidate.country).toUpperCase()
    : (hygiene.resolveCountryCode(candidate.country) || 'ID');

  const rec = {
    id: candidate.event_id,
    slug: candidate.slug,
    canonical_name: candidate.canonical_name,
    venue: candidate.venue || 'TBA',
    city: candidate.city || 'Jakarta',
    country: countryCode,
    category: normalizeImporterCategory(candidate.category),
    start_date: candidate.start_date,
    ...(candidate.show_dates?.length > 1 ? { show_dates: candidate.show_dates } : {}),
    source_url: candidate.source_url,
    min_price: candidate.min_face_value_idr,
    ...(candidate.max_face_value_idr && candidate.max_face_value_idr >= candidate.min_face_value_idr
      ? { max_price: candidate.max_face_value_idr }
      : {}),
    provenance: {
      type: candidate.source_kind === 'PRIMARY_TICKETING' ? 'OFFICIAL_TICKETING' : 'PROMOTER',
      reviewer: 'PENDING_ADMIN_REVIEW',
      verified_at: verifiedAt,
      evidence_sha256: evidenceSha
    },
    ...(candidate.transfer_policy ? { transfer_policy: candidate.transfer_policy } : {}),
    pic_coverage_status: candidate.pic_coverage_status,
    ...(candidate.ticket_status_signal ? { ticket_status: candidate.ticket_status_signal } : {}),
    ticket_status_verified: false,
    hero_candidate: candidate.hero_candidate === true,
    ...(isHttpsPoster ? { poster_url: candidate.image_url } : {})
  };
  return rec;
}

async function fetchJsonSafe(url, { fetchImpl = globalThis.fetch, lookupImpl = null } = {}) {
  try {
    const res = await safeFetch(url, {
      fetchImpl,
      lookupImpl,
      timeoutMs: 10000,
      maxBytes: 2 * 1024 * 1024,
      headers: { accept: 'application/json' }
    });
    if (!res.ok) return { ok: false, events: [], error: `HTTP_${res.status}` };
    const json = JSON.parse(res.text());
    return {
      ok: true,
      events: Array.isArray(json?.events) ? json.events : (Array.isArray(json) ? json : []),
      error: null
    };
  } catch (err) {
    return { ok: false, events: [], error: redactErrorMessage(err) };
  }
}

async function collectOptionalSerperUrls(region, mode, { serperApiKey, fetchImpl, lookupImpl }) {
  if (!serperApiKey || !String(serperApiKey).trim()) return { enabled: false, urls: [], error: null };
  const queries = buildSearchQueriesForRegion(region, mode).slice(0, 6);
  const urlSet = new Set();
  const errors = [];
  for (const q of queries) {
    try {
      const res = await safeFetch('https://google.serper.dev/search', {
        method: 'POST',
        fetchImpl,
        lookupImpl,
        timeoutMs: 10000,
        maxBytes: 512 * 1024,
        headers: {
          'x-api-key': String(serperApiKey).trim(),
          'content-type': 'application/json',
          accept: 'application/json'
        },
        body: JSON.stringify({ q, num: 5 })
      });
      if (!res.ok) {
        errors.push(`SERPER_HTTP_${res.status}`);
        continue;
      }
      const data = JSON.parse(res.text());
      for (const item of Array.isArray(data?.organic) ? data.organic : []) {
        if (typeof item?.link === 'string' && item.link.startsWith('https://')) {
          urlSet.add(item.link.trim());
        }
      }
    } catch (err) {
      errors.push(redactErrorMessage(err));
    }
  }
  return { enabled: true, urls: Array.from(urlSet).slice(0, 25), error: errors.length ? errors.join('; ') : null };
}

async function scanSingleUrl(rawUrl, ctx) {
  const {
    todayWib,
    now,
    liveEvents,
    archivedEvents,
    fetchImpl = globalThis.fetch,
    lookupImpl = null,
    jinaApiKey = process.env.JINA_API_KEY || '',
    biFxSnapshot = null,
    sourceChannel = 'MANUAL_URL',
    minPriceIdr = OFFICIAL_SCAN_MIN_PRICE_IDR
  } = ctx;

  const ssrf = await validateExternalUrl(rawUrl, { lookupImpl });
  if (!ssrf.ok) {
    return {
      source_url: String(rawUrl || '').slice(0, 300),
      source_channel: sourceChannel,
      bucket: 'SKIPPED',
      skip_reason: 'SSRF_REJECTED',
      ssrf_reason: ssrf.reason,
      provenance_status: 'HOST_REVIEW_REQUIRED',
      hero_page: false,
      hero_approved: false,
      resale_listing_enabled: false
    };
  }

  const normalizedUrl = ssrf.url.href;
  const srcProv = evaluateSourceRegistryProvenance(normalizedUrl);
  const reviewFlags = [];
  if (srcProv.provenance_status === 'HOST_REVIEW_REQUIRED') reviewFlags.push('HOST_REVIEW_REQUIRED');

  let htmlMeta = {
    title: '', description: '', images: [], show_dates: [],
    venue: '', city: '', country: '', offer_price: null, availability: '', plain_text: ''
  };
  let directOk = false;
  try {
    const res = await safeFetch(normalizedUrl, {
      fetchImpl,
      lookupImpl,
      timeoutMs: 10000,
      maxBytes: 1500 * 1024,
      headers: { accept: 'text/html,application/xhtml+xml' }
    });
    if (res.ok && res.text()) {
      htmlMeta = radar.extractHtmlMetadata(res.text(), normalizedUrl);
      directOk = true;
    }
  } catch (_) {
    // Optional Jina fallback below
  }

  let jinaText = '';
  if (!directOk || (htmlMeta.plain_text.length < 300 && !htmlMeta.offer_price)) {
    try {
      const headers = { accept: 'text/plain,text/markdown' };
      if (jinaApiKey && String(jinaApiKey).trim()) {
        headers.authorization = `Bearer ${String(jinaApiKey).trim()}`;
      }
      const jinaRes = await safeFetch(`https://r.jina.ai/${normalizedUrl}`, {
        fetchImpl,
        lookupImpl,
        timeoutMs: 10000,
        maxBytes: 512 * 1024,
        headers
      });
      if (jinaRes.ok) jinaText = jinaRes.text().slice(0, 40000);
    } catch (_) {
      // Non-fatal
    }
  }

  const combinedText = [htmlMeta.title, htmlMeta.description, htmlMeta.plain_text, jinaText].filter(Boolean).join('\n');
  const titleFromJina = (jinaText.match(/^Title:\s*(.+)$/m) || [])[1]?.trim() || '';
  const canonicalName = (htmlMeta.title || titleFromJina || srcProv.hostname || 'Untitled Event').slice(0, 200);

  const showDates = Array.isArray(htmlMeta.show_dates) && htmlMeta.show_dates.length > 0
    ? htmlMeta.show_dates
    : [];
  const startDate = showDates[0] || null;
  const { from: winFrom, through: winThrough } = hygiene.eventWindow(todayWib);
  const eligibleShowDates = startDate
    ? hygiene.getEligibleShowDates({ start_date: startDate, show_dates: showDates }, todayWib)
    : [];

  let tooSoon = false;
  let beyondHorizon = false;
  if (startDate && eligibleShowDates.length === 0) {
    const lastDate = showDates[showDates.length - 1] || startDate;
    if (lastDate < winFrom) tooSoon = true;
    else if (startDate > winThrough) beyondHorizon = true;
  }

  const rawPrice = htmlMeta.offer_price || radar.extractPriceFromText(combinedText);
  const priceEval = evaluateScanMinPrice(rawPrice, biFxSnapshot, minPriceIdr);
  if (priceEval.status === 'PRICE_REVIEW_REQUIRED' || priceEval.status === 'PENDING_VERIFICATION') {
    reviewFlags.push('PRICE_REVIEW_REQUIRED');
  }

  const transferSignal = radar.classifyTransferPolicy(combinedText);
  const transferPolicyField = ['ALLOWED_WITH_POA', 'OFFICIAL_APP_TRANSFER', 'BELOW_FACE_VALUE_ONLY', 'NON_TRANSFERABLE_ID_LOCK'].includes(transferSignal)
    ? transferSignal
    : null;
  if (!transferPolicyField) reviewFlags.push('TRANSFER_POLICY_REVIEW_REQUIRED');

  const ticketStatusSignal = radar.classifyTicketStatusSignal(combinedText, htmlMeta.availability);
  const category = mapScanCategory('', combinedText, normalizedUrl);
  const picCoverageStatus = radar.mapPicCoverageStatus({
    city: htmlMeta.city || '',
    venue_name: htmlMeta.venue || '',
    country: htmlMeta.country || srcProv.region || ''
  });

  // Strict SSRF-safe poster check (<= 5s HEAD/Range GET, 0 B written to disk)
  const poster = await radar.verifyPosterImage(htmlMeta.images, normalizedUrl, { fetchImpl, lookupImpl, now });
  let finalPosterUrl = poster.image_origin_type === 'SVG_FALLBACK' ? FALLBACK_POSTER_SVG : poster.image_url;
  let finalImageOrigin = poster.image_origin_type;
  let finalImageSourceType = null;
  let finalImageCredit = null;
  if (poster.image_origin_type === 'SVG_FALLBACK' && process.env.DISABLE_SCAN_IMAGE_FALLBACK !== 'true') {
    try {
      const resolvedFallback = await resolveEventImage({
        canonical_name: canonicalName,
        category,
        official_event_url: normalizedUrl
      }, { fetchImpl, lookupImpl, timeoutMs: 5000, allowWikimedia: sourceChannel !== 'CANDIDATE_URL' || Boolean(process.env.ENABLE_SCAN_WIKIMEDIA === 'true'), now });
      if (resolvedFallback && resolvedFallback.action === 'RESOLVED') {
        finalPosterUrl = resolvedFallback.image_url;
        finalImageOrigin = resolvedFallback.image_origin_type;
        finalImageSourceType = resolvedFallback.image_source_type;
        finalImageCredit = resolvedFallback.image_credit;
      }
    } catch (_) {
      // Fail-safe / non-blocking
    }
  }
  if (finalImageOrigin === 'SVG_FALLBACK') reviewFlags.push('POSTER_FALLBACK_SVG');

  const slugBase = canonicalName
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 52);
  const eventId = `${slugBase}${startDate ? '-' + startDate : ''}`.slice(0, 64);

  const candidate = {
    event_id: eventId,
    slug: eventId,
    canonical_name: canonicalName,
    category,
    venue: htmlMeta.venue || null,
    city: htmlMeta.city || null,
    country: htmlMeta.country || hygiene.classifyEventCoverage({ city: htmlMeta.city, venue_name: htmlMeta.venue, country: htmlMeta.country }).countryCode || null,
    start_date: startDate,
    show_dates: showDates,
    eligible_show_dates: eligibleShowDates,
    min_face_value_idr: priceEval.min_face_value_idr,
    max_face_value_idr: priceEval.max_face_value_idr,
    original_currency: priceEval.original_currency,
    original_min_price: priceEval.original_min_price,
    original_max_price: priceEval.original_max_price,
    price_qualification_status: priceEval.status,
    price_qualification_reason: priceEval.reason,
    transfer_policy: transferPolicyField,
    transfer_policy_signal: transferSignal,
    ticket_status_signal: ticketStatusSignal,
    ticket_status_verified: false,
    pic_coverage_status: picCoverageStatus,
    hero_page: false,
    hero_approved: false,
    resale_listing_enabled: false,
    hero_candidate: Boolean(
      eligibleShowDates.length > 0 &&
      priceEval.qualified &&
      transferPolicyField !== 'NON_TRANSFERABLE_ID_LOCK' &&
      transferPolicyField !== 'BELOW_FACE_VALUE_ONLY' &&
      ['SOLD_OUT', 'PARTIAL_SOLD_OUT_HIGH_DEMAND'].includes(ticketStatusSignal)
    ),
    image_url: finalPosterUrl,
    image_origin_type: finalImageOrigin,
    image_source_type: finalImageSourceType,
    image_credit: finalImageCredit,
    poster_check_status: poster.poster_check_status,
    source_url: normalizedUrl,
    source_channel: sourceChannel,
    source_id: srcProv.source_id,
    source_tier: srcProv.tier,
    source_kind: srcProv.kind,
    provenance_status: srcProv.provenance_status,
    review_flags: [...new Set(reviewFlags)]
  };

  // Deduplicate & detect venue/sold-out drift against existing catalog
  const drift = detectVenueOrStatusDrift(candidate, liveEvents);
  if (drift) {
    return {
      ...candidate,
      bucket: 'STATUS_OR_VENUE_DRIFT',
      matched_event_id: drift.matched_event_id,
      drift_reasons: drift.drift_reasons,
      previous_venue: drift.previous_venue,
      detected_venue: drift.detected_venue,
      previous_ticket_status: drift.previous_ticket_status,
      detected_ticket_status: drift.detected_ticket_status
    };
  }

  const dedup = radar.classifyAgainstCatalog({
    source_url: normalizedUrl,
    canonical_name: canonicalName,
    start_date: startDate,
    show_dates: showDates,
    venue: htmlMeta.venue,
    city: htmlMeta.city,
    ticket_status_signal: ticketStatusSignal
  }, liveEvents, archivedEvents);

  if (dedup.dedup_status === 'EXISTING_UPDATE_SIGNAL') {
    return {
      ...candidate,
      bucket: 'STATUS_OR_VENUE_DRIFT',
      matched_event_id: dedup.matched_event_id,
      drift_reasons: dedup.update_reasons
    };
  }
  if (dedup.dedup_status === 'ALREADY_LIVE') {
    return { ...candidate, bucket: 'SKIPPED', skip_reason: 'ALREADY_LIVE', matched_event_id: dedup.matched_event_id };
  }
  if (dedup.dedup_status === 'ALREADY_ARCHIVED') {
    return { ...candidate, bucket: 'SKIPPED', skip_reason: 'ALREADY_ARCHIVED', matched_event_id: dedup.matched_event_id };
  }

  // Strict qualification gates for NEW_CANDIDATES
  if (tooSoon) {
    return { ...candidate, bucket: 'SKIPPED', skip_reason: 'TOO_SOON_LT_H7' };
  }
  if (beyondHorizon) {
    return { ...candidate, bucket: 'SKIPPED', skip_reason: 'OUT_OF_WINDOW_GT_H120' };
  }
  if (priceEval.status === 'EXCLUDED_PRICE_TOO_LOW') {
    return { ...candidate, bucket: 'SKIPPED', skip_reason: 'PRICE_BELOW_MIN_300K' };
  }
  if (!startDate) {
    reviewFlags.push('DATE_REVIEW_REQUIRED');
    candidate.review_flags = [...new Set(reviewFlags)];
  }
  if (srcProv.provenance_status === 'HOST_REVIEW_REQUIRED') {
    return { ...candidate, bucket: 'SKIPPED', skip_reason: 'HOST_REVIEW_REQUIRED' };
  }

  return {
    ...candidate,
    bucket: 'NEW_CANDIDATES'
  };
}

function buildMarkdownSummary(report) {
  const sk = report.SKIPPED_SUMMARY;
  const lines = [
    `## TIKUM Event Scanner Report (${report.mode} | Region: ${report.region})`,
    '',
    `- **Scanned at (WIB):** \`${report.scanned_at_wib}\``,
    `- **Window (H+7..H+120 WIB):** \`${report.event_window.from}\` s.d. \`${report.event_window.through}\``,
    `- **Min Official Price:** \`Rp ${report.min_price_idr.toLocaleString('id-ID')}\``,
    `- **Registry Sources:** \`${report.sources_registered}\` (Tier 1 ID + Tier 2 ID/SEA)`,
    `- **Results:** NEW=\`${report.NEW_CANDIDATES.length}\`, DRIFT=\`${report.STATUS_OR_VENUE_DRIFT.length}\`, SKIPPED=\`${sk.total_skipped}\` (too_soon=\`${sk.skipped_too_soon_count}\`, below_300k=\`${sk.skipped_below_min_price_count}\`, ssrf=\`${sk.skipped_ssrf_rejected_count}\`, already_live=\`${sk.skipped_already_live_count}\`)`,
    ''
  ];

  if (report.NEW_CANDIDATES.length > 0) {
    lines.push('### NEW_CANDIDATES (Human-in-the-Loop — `hero_approved=false`, `resale_listing_enabled=false`)');
    lines.push('');
    lines.push('| Event | Category | Date(s) | Min IDR | Transfer | Signal | Poster | Source |');
    lines.push('| --- | --- | --- | ---: | --- | --- | --- | --- |');
    for (const c of report.NEW_CANDIDATES) {
      lines.push(`| [${c.canonical_name}](${c.source_url}) | ${c.category} | ${(c.show_dates || []).join(', ') || 'TBD'} | ${c.min_face_value_idr ?? '-'} | ${c.transfer_policy || 'null'} | ${c.ticket_status_signal || '-'} | ${c.image_origin_type} | T${c.source_tier || '?'} |`);
    }
    lines.push('');
  }

  if (report.STATUS_OR_VENUE_DRIFT.length > 0) {
    lines.push('### STATUS_OR_VENUE_DRIFT');
    lines.push('');
    lines.push('| Event | Matched ID | Drift Reasons | Venue Change | Signal |');
    lines.push('| --- | --- | --- | --- | --- |');
    for (const d of report.STATUS_OR_VENUE_DRIFT) {
      lines.push(`| [${d.canonical_name}](${d.source_url}) | \`${d.matched_event_id || '-'}\` | ${(d.drift_reasons || []).join(', ')} | ${d.previous_venue || '-'} → ${d.detected_venue || '-'} | ${d.detected_ticket_status || d.ticket_status_signal || '-'} |`);
    }
    lines.push('');
  }

  lines.push('> **Safety Lock:** Read-only scanner (`writes_executed: 0`, `public/uploads: 0 B`). Import only via `scripts/import_verified_events.js --dry-run` followed by explicit admin approval.');
  return lines.join('\n') + '\n';
}

async function runUpcomingEventScan(options = {}) {
  const {
    now = new Date(),
    mode = 'weekly_radar',
    region = 'ALL',
    candidateUrls = [],
    liveEvents: providedLiveEvents = null,
    archivedEvents: providedArchivedEvents = null,
    skipLiveCatalog = false,
    serperApiKey = process.env.SERPER_API_KEY || '',
    jinaApiKey = process.env.JINA_API_KEY || '',
    biFxSnapshot = null,
    fetchImpl = globalThis.fetch,
    lookupImpl = null,
    minPriceIdr = OFFICIAL_SCAN_MIN_PRICE_IDR
  } = options;

  const todayWib = hygiene.getTodayWibIso(now);
  const windowRange = hygiene.eventWindow(todayWib);
  const registrySources = getSourcesByRegion(region);

  let liveEvents = providedLiveEvents || [];
  let archivedEvents = providedArchivedEvents || [];
  if (!skipLiveCatalog && !providedLiveEvents) {
    const [liveRes, archRes] = await Promise.all([
      fetchJsonSafe(TIKUM_LIVE_EVENTS_URL, { fetchImpl, lookupImpl }),
      fetchJsonSafe(TIKUM_ARCHIVED_EVENTS_URL, { fetchImpl, lookupImpl })
    ]);
    liveEvents = liveRes.events;
    archivedEvents = providedArchivedEvents || archRes.events;
  }

  const serperResult = await collectOptionalSerperUrls(region, mode, { serperApiKey, fetchImpl, lookupImpl });
  const tagged = [];
  const seen = new Set();
  for (const u of candidateUrls) {
    const t = String(u || '').trim();
    if (t && !seen.has(t)) { seen.add(t); tagged.push({ url: t, channel: 'CANDIDATE_URL' }); }
  }
  for (const u of serperResult.urls) {
    const t = String(u || '').trim();
    if (t && !seen.has(t)) { seen.add(t); tagged.push({ url: t, channel: 'SERPER_SEARCH' }); }
  }

  const results = [];
  for (const item of tagged.slice(0, 30)) {
    results.push(await scanSingleUrl(item.url, {
      todayWib,
      now,
      liveEvents,
      archivedEvents,
      fetchImpl,
      lookupImpl,
      jinaApiKey,
      biFxSnapshot,
      sourceChannel: item.channel,
      minPriceIdr
    }));
  }

  const newCandidates = results.filter(r => r.bucket === 'NEW_CANDIDATES');
  const driftItems = results.filter(r => r.bucket === 'STATUS_OR_VENUE_DRIFT');
  const skipped = results.filter(r => r.bucket === 'SKIPPED');

  const countSkip = reason => skipped.filter(s => s.skip_reason === reason).length;
  const skippedSummary = {
    total_skipped: skipped.length,
    skipped_too_soon_count: countSkip('TOO_SOON_LT_H7'),
    skipped_out_of_window_count: countSkip('OUT_OF_WINDOW_GT_H120'),
    skipped_below_min_price_count: countSkip('PRICE_BELOW_MIN_300K'),
    skipped_ssrf_rejected_count: countSkip('SSRF_REJECTED'),
    skipped_already_live_count: countSkip('ALREADY_LIVE'),
    skipped_already_archived_count: countSkip('ALREADY_ARCHIVED'),
    skipped_host_review_count: countSkip('HOST_REVIEW_REQUIRED')
  };

  const importerDryRunPayload = newCandidates
    .filter(c => c.start_date && Number.isSafeInteger(c.min_face_value_idr) && c.min_face_value_idr >= minPriceIdr)
    .map(c => toImporterDryRunRecord(c, now));

  const report = {
    scanned_at_wib: new Date(now.getTime() + 7 * 3600 * 1000).toISOString().replace('Z', '+07:00'),
    today_wib: todayWib,
    mode,
    region: String(region || 'ALL').toUpperCase(),
    event_window: windowRange,
    min_price_idr: minPriceIdr,
    supported_categories: SUPPORTED_SCAN_CATEGORIES,
    sources_registered: registrySources.length,
    scanner_status: tagged.length === 0 ? 'DEGRADED_AWAITING_OPTIONAL_KEYS' : 'OK',
    writes_executed: 0,
    bytes_written_to_public_uploads: 0,
    NEW_CANDIDATES: newCandidates,
    STATUS_OR_VENUE_DRIFT: driftItems,
    SKIPPED_SUMMARY: skippedSummary,
    importer_dry_run_payload: importerDryRunPayload,
    // Compatibility summary fields for existing GitHub Actions jq readers
    summary: {
      total_inspected: results.length,
      new_candidates: newCandidates.length,
      update_signals: driftItems.length,
      skipped: skipped.length,
      skipped_too_soon_count: skippedSummary.skipped_too_soon_count
    }
  };

  return { report, markdown: buildMarkdownSummary(report) };
}

function parseCliArgs(argv) {
  const args = {
    mode: 'weekly_radar',
    region: 'ALL',
    candidateUrls: [],
    outputJson: null,
    outputMd: null,
    dryRun: false,
    skipLiveCatalog: false
  };
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === '--dry-run') args.dryRun = true;
    else if (token === '--skip-live-catalog') args.skipLiveCatalog = true;
    else if (token === '--mode' && argv[i + 1]) args.mode = argv[++i];
    else if (token === '--region' && argv[i + 1]) args.region = argv[++i];
    else if (token === '--candidate-urls' && argv[i + 1]) args.candidateUrls.push(...radar.parseUrlList(argv[++i]));
    else if (token === '--output-json' && argv[i + 1]) args.outputJson = argv[++i];
    else if (token === '--output-md' && argv[i + 1]) args.outputMd = argv[++i];
    else throw new Error(`UNKNOWN_ARG:${token}`);
  }
  if (!args.candidateUrls.length && process.env.CANDIDATE_URLS) {
    args.candidateUrls.push(...radar.parseUrlList(process.env.CANDIDATE_URLS));
  }
  if (!['weekly_radar', 'monthly_audit'].includes(args.mode)) {
    throw new Error(`INVALID_MODE:${args.mode}`);
  }
  if (!['ID', 'ALL'].includes(String(args.region || '').toUpperCase())) {
    throw new Error(`INVALID_REGION:${args.region}`);
  }
  return args;
}

function writeEnsureDir(filePath, content) {
  const resolved = path.resolve(filePath);
  fs.mkdirSync(path.dirname(resolved), { recursive: true });
  fs.writeFileSync(resolved, content, 'utf8');
}

async function main(argv = process.argv.slice(2)) {
  const args = parseCliArgs(argv);
  const { report, markdown } = await runUpcomingEventScan({
    mode: args.mode,
    region: args.region,
    candidateUrls: args.candidateUrls,
    skipLiveCatalog: args.skipLiveCatalog
  });
  if (args.outputJson) writeEnsureDir(args.outputJson, `${JSON.stringify(report, null, 2)}\n`);
  if (args.outputMd) writeEnsureDir(args.outputMd, markdown);
  if (args.dryRun || (!args.outputJson && !args.outputMd)) {
    console.log(markdown);
    console.log(JSON.stringify({
      scanner_status: report.scanner_status,
      summary: report.summary,
      SKIPPED_SUMMARY: report.SKIPPED_SUMMARY
    }, null, 2));
  }
}

if (require.main === module) {
  main().catch(err => {
    console.error(`UPCOMING_EVENT_SCAN_FAILED: ${redactErrorMessage(err)}`);
    process.exitCode = 1;
  });
}

module.exports = {
  FALLBACK_POSTER_SVG,
  mapScanCategory,
  normalizeImporterCategory,
  evaluateScanMinPrice,
  evaluateSourceRegistryProvenance,
  detectVenueOrStatusDrift,
  toImporterDryRunRecord,
  scanSingleUrl,
  runUpcomingEventScan,
  buildMarkdownSummary,
  parseCliArgs
};
