'use strict';

/**
 * TIKUM — Official Event Source Registry (Human-in-the-Loop Radar)
 *
 * Tiered allowlist of verified primary ticketing platforms, official Indonesian/SEA
 * promoters, comedy collectives, and major sports federations.
 * Zero illegal resale or unauthorized scalper domains.
 */

const OFFICIAL_SCAN_MIN_PRICE_IDR = 300000;

const SUPPORTED_SCAN_CATEGORIES = Object.freeze([
  'CONCERT',
  'FESTIVAL',
  'STANDUP_COMEDY',
  'SPORTS',
  'MAJOR_LIVE_EVENT'
]);

const TIER_1_TICKETING_ID = Object.freeze([
  { id: 'loket-id', name: 'LOKET', host: 'loket.com', tier: 1, region: 'ID', kind: 'PRIMARY_TICKETING', categories: ['CONCERT', 'FESTIVAL', 'STANDUP_COMEDY', 'SPORTS', 'MAJOR_LIVE_EVENT'], url: 'https://www.loket.com' },
  { id: 'goers-id', name: 'GOERS', host: 'goersapp.com', tier: 1, region: 'ID', kind: 'PRIMARY_TICKETING', categories: ['CONCERT', 'FESTIVAL', 'STANDUP_COMEDY', 'SPORTS', 'MAJOR_LIVE_EVENT'], url: 'https://www.goersapp.com' },
  { id: 'tiket-id', name: 'tiket.com (To-Do / Events)', host: 'tiket.com', tier: 1, region: 'ID', kind: 'PRIMARY_TICKETING', categories: ['CONCERT', 'FESTIVAL', 'SPORTS', 'MAJOR_LIVE_EVENT'], url: 'https://www.tiket.com/to-do' },
  { id: 'tiptip-id', name: 'TipTip', host: 'tiptip.id', tier: 1, region: 'ID', kind: 'PRIMARY_TICKETING', categories: ['CONCERT', 'FESTIVAL', 'STANDUP_COMEDY', 'MAJOR_LIVE_EVENT'], url: 'https://tiptip.id' },
  { id: 'megatix-id', name: 'Megatix Indonesia', host: 'megatix.co.id', tier: 1, region: 'ID', kind: 'PRIMARY_TICKETING', categories: ['CONCERT', 'FESTIVAL', 'MAJOR_LIVE_EVENT'], url: 'https://megatix.co.id' },
  { id: 'kiostix-id', name: 'Kiostix', host: 'kiostix.com', tier: 1, region: 'ID', kind: 'PRIMARY_TICKETING', optional: true, categories: ['CONCERT', 'FESTIVAL', 'STANDUP_COMEDY', 'SPORTS'], url: 'https://www.kiostix.com' },
  { id: 'yesplis-id', name: 'YesPlis', host: 'yesplis.com', tier: 1, region: 'ID', kind: 'PRIMARY_TICKETING', optional: true, categories: ['CONCERT', 'FESTIVAL', 'STANDUP_COMEDY'], url: 'https://www.yesplis.com' },
  { id: 'artatix-id', name: 'Artatix', host: 'artatix.co.id', tier: 1, region: 'ID', kind: 'PRIMARY_TICKETING', optional: true, categories: ['CONCERT', 'FESTIVAL', 'STANDUP_COMEDY', 'SPORTS'], url: 'https://artatix.co.id' }
]);

const TIER_2_PROMOTERS_ID = Object.freeze([
  { id: 'pk-entertainment', name: 'PK Entertainment', host: 'pk-ent.com', tier: 2, region: 'ID', kind: 'OFFICIAL_PROMOTER', categories: ['CONCERT', 'MAJOR_LIVE_EVENT'], url: 'https://pk-ent.com' },
  { id: 'tem-presents', name: 'TEM Presents', host: 'temgmt.com', tier: 2, region: 'ID', kind: 'OFFICIAL_PROMOTER', categories: ['CONCERT', 'MAJOR_LIVE_EVENT'], url: 'https://temgmt.com' },
  { id: 'live-nation-id', name: 'Live Nation Indonesia / Asia', host: 'livenation.asia', tier: 2, region: 'ID', kind: 'OFFICIAL_PROMOTER', categories: ['CONCERT', 'FESTIVAL', 'STANDUP_COMEDY'], url: 'https://www.livenation.asia' },
  { id: 'ravel-entertainment', name: 'Ravel Entertainment', host: 'ravelentertainment.com', tier: 2, region: 'ID', kind: 'OFFICIAL_PROMOTER', categories: ['CONCERT', 'FESTIVAL'], url: 'https://www.ravelentertainment.com' },
  { id: 'ismaya-live', name: 'Ismaya Live', host: 'ismayalive.com', tier: 2, region: 'ID', kind: 'OFFICIAL_PROMOTER', categories: ['CONCERT', 'FESTIVAL'], url: 'https://www.ismayalive.com' },
  { id: 'boss-creator', name: 'Boss Creator', host: 'bosscreator.id', tier: 2, region: 'ID', kind: 'OFFICIAL_PROMOTER', categories: ['CONCERT', 'FESTIVAL'], url: 'https://bosscreator.id' },
  { id: 'rajawali-indonesia', name: 'Rajawali Indonesia', host: 'rajawaliindonesia.com', tier: 2, region: 'ID', kind: 'OFFICIAL_PROMOTER', categories: ['CONCERT', 'FESTIVAL'], url: 'https://rajawaliindonesia.com' },
  { id: 'ime-indonesia', name: 'iMe Indonesia', host: 'imeindonesia.com', tier: 2, region: 'ID', kind: 'OFFICIAL_PROMOTER', categories: ['CONCERT', 'MAJOR_LIVE_EVENT'], url: 'https://www.imeindonesia.com' },
  { id: 'color-asia-live', name: 'Color Asia Live', host: 'colorasialive.com', tier: 2, region: 'ID', kind: 'OFFICIAL_PROMOTER', categories: ['CONCERT', 'MAJOR_LIVE_EVENT'], url: 'https://colorasialive.com' },
  { id: 'akselerasi-ent', name: 'Akselerasi Entertainment', host: 'akselerasientertainment.com', tier: 2, region: 'ID', kind: 'OFFICIAL_PROMOTER', categories: ['CONCERT', 'FESTIVAL'], url: 'https://akselerasientertainment.com' },
  { id: 'sound-rhythm', name: 'Sound Rhythm', host: 'soundrhythm.id', tier: 2, region: 'ID', kind: 'OFFICIAL_PROMOTER', categories: ['CONCERT', 'MAJOR_LIVE_EVENT'], url: 'https://soundrhythm.id' },
  { id: 'comika-id', name: 'Comika (Stand-Up Comedy)', host: 'comika.id', tier: 2, region: 'ID', kind: 'OFFICIAL_PROMOTER', categories: ['STANDUP_COMEDY', 'MAJOR_LIVE_EVENT'], url: 'https://comika.id' },
  { id: 'mli-comedy', name: 'Majelis Lucu Indonesia (MLI)', host: 'majelislucuindonesia.com', tier: 2, region: 'ID', kind: 'OFFICIAL_PROMOTER', categories: ['STANDUP_COMEDY', 'MAJOR_LIVE_EVENT'], url: 'https://majelislucuindonesia.com' }
]);

const TIER_2_SPORTS_ID = Object.freeze([
  { id: 'pssi-timnas', name: 'PSSI / Timnas Indonesia', host: 'pssi.org', tier: 2, region: 'ID', kind: 'OFFICIAL_SPORTS_FEDERATION', categories: ['SPORTS', 'MAJOR_LIVE_EVENT'], url: 'https://www.pssi.org' },
  { id: 'ibl-indonesia', name: 'IBL Indonesia', host: 'iblindonesia.com', tier: 2, region: 'ID', kind: 'OFFICIAL_SPORTS_FEDERATION', categories: ['SPORTS'], url: 'https://iblindonesia.com' },
  { id: 'proliga-id', name: 'Proliga Indonesia', host: 'proliga.co.id', tier: 2, region: 'ID', kind: 'OFFICIAL_SPORTS_FEDERATION', categories: ['SPORTS'], url: 'https://proliga.co.id' },
  { id: 'pbsi-id', name: 'PBSI (Badminton Indonesia)', host: 'pbsi.id', tier: 2, region: 'ID', kind: 'OFFICIAL_SPORTS_FEDERATION', categories: ['SPORTS', 'MAJOR_LIVE_EVENT'], url: 'https://pbsi.id' }
]);

const TIER_2_SEA_SOURCES = Object.freeze([
  { id: 'aeg-presents-asia', name: 'AEG Presents Asia', host: 'aegpresents.com', tier: 2, region: 'SEA', kind: 'OFFICIAL_PROMOTER', categories: ['CONCERT', 'FESTIVAL'], url: 'https://www.aegpresents.com' },
  { id: 'live-nation-sg', name: 'Live Nation Singapore', host: 'livenation.sg', tier: 2, region: 'SG', kind: 'OFFICIAL_PROMOTER', categories: ['CONCERT', 'STANDUP_COMEDY'], url: 'https://www.livenation.sg' },
  { id: 'live-nation-my', name: 'Live Nation Malaysia', host: 'livenation.my', tier: 2, region: 'MY', kind: 'OFFICIAL_PROMOTER', categories: ['CONCERT', 'STANDUP_COMEDY'], url: 'https://www.livenation.my' },
  { id: 'live-nation-ph', name: 'Live Nation Philippines', host: 'livenation.ph', tier: 2, region: 'PH', kind: 'OFFICIAL_PROMOTER', categories: ['CONCERT', 'STANDUP_COMEDY'], url: 'https://www.livenation.ph' },
  { id: 'live-nation-th', name: 'Live Nation Tero (Thailand)', host: 'livenationtero.co.th', tier: 2, region: 'TH', kind: 'OFFICIAL_PROMOTER', categories: ['CONCERT', 'STANDUP_COMEDY'], url: 'https://www.livenationtero.co.th' },
  { id: 'ticketmaster-sg', name: 'Ticketmaster Singapore', host: 'ticketmaster.sg', tier: 2, region: 'SG', kind: 'PRIMARY_TICKETING', categories: ['CONCERT', 'FESTIVAL', 'STANDUP_COMEDY', 'SPORTS'], url: 'https://ticketmaster.sg' },
  { id: 'ticketmaster-ph', name: 'Ticketmaster Philippines', host: 'ticketmaster.ph', tier: 2, region: 'PH', kind: 'PRIMARY_TICKETING', categories: ['CONCERT', 'FESTIVAL', 'STANDUP_COMEDY', 'SPORTS'], url: 'https://ticketmaster.ph' },
  { id: 'ticketmaster-th', name: 'ThaiTicketMajor / Ticketmaster TH', host: 'thaiticketmajor.com', tier: 2, region: 'TH', kind: 'PRIMARY_TICKETING', categories: ['CONCERT', 'FESTIVAL', 'STANDUP_COMEDY', 'SPORTS'], url: 'https://www.thaiticketmajor.com' },
  { id: 'sistic-sg', name: 'SISTIC Singapore', host: 'sistic.com.sg', tier: 2, region: 'SG', kind: 'PRIMARY_TICKETING', categories: ['CONCERT', 'FESTIVAL', 'STANDUP_COMEDY', 'SPORTS', 'MAJOR_LIVE_EVENT'], url: 'https://www.sistic.com.sg' },
  { id: 'golive-asia', name: 'GoLive Asia', host: 'golive-asia.com', tier: 2, region: 'SEA', kind: 'PRIMARY_TICKETING', categories: ['CONCERT', 'FESTIVAL', 'SPORTS'], url: 'https://www.golive-asia.com' },
  { id: 'axs-global', name: 'AXS', host: 'axs.com', tier: 2, region: 'SEA', kind: 'PRIMARY_TICKETING', categories: ['CONCERT', 'SPORTS', 'STANDUP_COMEDY'], url: 'https://www.axs.com' }
]);

const OFFICIAL_SOURCES = Object.freeze([
  ...TIER_1_TICKETING_ID,
  ...TIER_2_PROMOTERS_ID,
  ...TIER_2_SPORTS_ID,
  ...TIER_2_SEA_SOURCES
]);

function extractHostname(urlOrHost) {
  const raw = String(urlOrHost || '').trim();
  if (!raw) return '';
  try {
    const parsed = raw.includes('://') ? new URL(raw) : new URL(`https://${raw}`);
    return parsed.hostname.toLowerCase().replace(/^www\./, '');
  } catch (_) {
    return raw.toLowerCase().replace(/^www\./, '').split('/')[0];
  }
}

function matchOfficialSource(urlOrHost) {
  const hostname = extractHostname(urlOrHost);
  if (!hostname) return null;
  for (const src of OFFICIAL_SOURCES) {
    if (hostname === src.host || hostname.endsWith(`.${src.host}`)) {
      return src;
    }
  }
  return null;
}

function isAllowedOfficialHost(urlOrHost) {
  return Boolean(matchOfficialSource(urlOrHost));
}

function getSourcesByRegion(region = 'ALL') {
  const normalized = String(region || 'ALL').trim().toUpperCase();
  if (normalized === 'ID') {
    return OFFICIAL_SOURCES.filter(s => s.region === 'ID');
  }
  return OFFICIAL_SOURCES;
}

function buildSearchQueriesForRegion(region = 'ALL', mode = 'weekly_radar') {
  const baseQueries = [
    'site:loket.com (konser OR festival OR "stand up" OR olahraga) 2027',
    'site:goersapp.com OR site:tiket.com (konser OR festival OR comedy OR sports) 2027',
    'site:tiptip.id OR site:megatix.co.id OR site:kiostix.com konser OR festival 2027',
    '("sold out" OR "tiket habis") ("GBK" OR "ICE BSD" OR "Indonesia Arena" OR "Istora") 2027'
  ];
  if (String(region || 'ALL').toUpperCase() !== 'ID') {
    baseQueries.push(
      'site:ticketmaster.sg OR site:sistic.com.sg OR site:golive-asia.com concert 2027',
      'site:livenation.asia OR site:livenation.sg OR site:livenation.my OR site:livenation.ph 2027'
    );
  }
  if (mode === 'monthly_audit') {
    baseQueries.push(
      'site:comika.id OR site:yesplis.com OR site:artatix.co.id 2027',
      'site:pssi.org OR site:iblindonesia.com OR site:proliga.co.id OR site:pbsi.id jadwal 2027'
    );
  }
  return baseQueries;
}

module.exports = {
  OFFICIAL_SCAN_MIN_PRICE_IDR,
  SUPPORTED_SCAN_CATEGORIES,
  TIER_1_TICKETING_ID,
  TIER_2_PROMOTERS_ID,
  TIER_2_SPORTS_ID,
  TIER_2_SEA_SOURCES,
  OFFICIAL_SOURCES,
  matchOfficialSource,
  isAllowedOfficialHost,
  getSourcesByRegion,
  buildSearchQueriesForRegion
};
