'use strict';

const { isIP } = require('node:net');
const within = (host, root) => host === root || host.endsWith(`.${root}`);
const resale = /(?:^|\.)(?:viagogo|stubhub)(?:\.|$)/i;
const ticketing = ['ticketmaster.com', 'ticketm.net', 'livenation.asia', 'livenation.com', 'livenationinternational.com',
  'sistic.com.sg', 'loket.com', 'tiket.com', 'goersapp.com', 'megatix.co.id', 'megatix.com.au', 'tiptip.id',
  'golive-asia.com', 'goliveasia.com', 'axs.com', 'weverse.io', 'ruangevent.id', 'loket-production.s3.amazonaws.com',
  'ticketmaster.ph', 'tkbcdn.com', 'ticketbox.vn'];

function httpsUrl(value, base) {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const u = new URL(value, base);
    const h = u.hostname;
    if (u.protocol !== 'https:' || u.port || u.username || u.password || !h.includes('.') || h.endsWith('.') ||
        isIP(h) || h.startsWith('[') || /\.(?:localhost|local|internal|test)$/.test(h) || resale.test(h)) return null;
    u.hash = '';
    return u;
  } catch (_) { return null; }
}

function posterUrl(value, base) {
  const u = httpsUrl(value, base);
  return u && !/\.svgz?$|(?:^|[\/_.-])(?:placeholder|default|no[-_]?image|favicon|logo)(?:[\/_.-]|$)|^\/uploads\//i.test(u.pathname) ? u : null;
}

function isTicketing(host) { return ticketing.some(root => within(host, root)); }

function imageHostAllowed(url, source) {
  if (!url || !source) return false;
  return isTicketing(url.hostname) || within(url.hostname, source.hostname.replace(/^www\./, '')) ||
    (within(source.hostname, 'btsworldtourofficial.com') && url.hostname === 's3.amazonaws.com' &&
      url.pathname.startsWith('/busites_www/btsworldtourofficial-com/'));
}

function mirrorConfig() {
  const origin = httpsUrl(process.env.TIKUM_POSTER_SUPABASE_URL || process.env.SUPABASE_URL);
  const bucket = process.env.TIKUM_POSTER_BUCKET;
  if (!origin || !/^[a-z0-9-]+\.supabase\.co$/.test(origin.hostname) || origin.pathname !== '/' || origin.search ||
      !/^[a-z0-9][a-z0-9-]{2,62}$/.test(bucket || '')) return null;
  return { origin: origin.origin, bucket, prefix: `/storage/v1/object/public/${bucket}/event-posters/` };
}

function posterOrigin(url, type, sourceUrl) {
  if (!url) return null;
  const upperType = String(type || '').toUpperCase();
  const mirror = mirrorConfig();
  if (mirror && url.origin === mirror.origin && url.pathname.startsWith(mirror.prefix)) return 'CLOUD_MIRROR';
  if ((upperType === 'WIKIMEDIA' || upperType === 'WIKIPEDIA') &&
      (within(url.hostname, 'upload.wikimedia.org') || within(url.hostname, 'thumb.wikimedia.org'))) {
    return 'WIKIMEDIA';
  }
  if (upperType === 'MANUAL') return 'MANUAL';
  if (upperType === 'TICKETMASTER_API' && isTicketing(url.hostname)) return 'TICKETMASTER_API';
  if (!imageHostAllowed(url, httpsUrl(sourceUrl))) return null;
  if (upperType === 'OFFICIAL_JSONLD') return 'OFFICIAL_JSONLD';
  if (upperType === 'OFFICIAL_OG') return 'OFFICIAL_OG';
  if (/TICKETING|AUTHORIZED_TICKET_SELLER/.test(upperType)) return 'PRIMARY_TICKETING';
  if (/^OFFICIAL_(?:EVENT|PROMOTER|ORGANIZER|VENUE|ARTIST)(?:_|$)/.test(upperType)) return 'OFFICIAL_PROMOTER';
  return null;
}

function imageCandidates(record = {}) {
  return ['poster_url', 'image_url', 'banner_url', 'event_image'].map(key => record[key]).filter(Boolean);
}

module.exports = { httpsUrl, posterUrl, posterOrigin, imageHostAllowed, imageCandidates, isTicketing, mirrorConfig };