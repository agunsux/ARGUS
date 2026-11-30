'use strict';

const phrases = Object.freeze({
  'di era digital': 0, 'tidak dapat dipungkiri': 0, 'tak dapat dipungkiri': 0,
  'perlu diingat bahwa': 0, 'sebagai penutup': 0, 'dalam kesimpulannya': 0,
  'kesimpulannya,': 0, 'secara keseluruhan,': 0, 'mari kita bahas': 0,
  'pengalaman yang tak terlupakan': 0, 'bukan lagi sekadar': 0, 'sangat penting untuk': 0,
  'selain itu,': 2, 'lebih lanjut,': 1, 'oleh karena itu,': 2,
  'delve into': 0, "in today's fast-paced": 0
});
const words = s => (String(s || '').match(/[\p{L}\p{N}]+(?:[-’'][\p{L}\p{N}]+)*/gu) || []).length;
const pairs = (items, keys) => (Array.isArray(items) ? items : []).filter(item => item && keys.every(key => typeof item[key] === 'string' && item[key].trim()));
function evaluate(post = {}) {
  const body = String(post.body_markdown || '');
  const facts = pairs(post.key_facts_json, ['label', 'value']);
  const faq = pairs(post.faq_json, ['question', 'answer']);
  const text = [post.title, post.tldr, body, post.author_name, post.reviewed_by, ...facts.flatMap(x => [x.label, x.value]), ...faq.flatMap(x => [x.question, x.answer])].join(' ');
  const normalized = text.normalize('NFKC').toLowerCase().replace(/’/g, "'").replace(/[\s*_`]+/g, ' ');
  const slop_hits = Object.entries(phrases).flatMap(([phrase, limit]) => {
    const count = [...normalized.matchAll(new RegExp(`(?<![\\p{L}\\p{N}])${phrase}${phrase.endsWith(',') ? '' : '(?![\\p{L}\\p{N}])'}`, 'gu'))].length;
    return count > limit ? [{ phrase, count, limit }] : [];
  });
  const prose = body.replace(/^\s*#{1,6} .*$/gm, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
  const paragraphs = prose.split(/\r?\n\s*\r?\n/).map(words).filter(Boolean);
  const sentences = prose.split(/(?<!\d)[.!?]+\s+|(?<=\d)[.!?]+(?=\s+\p{Lu})|\n{2,}/u).map(words).filter(Boolean);
  const mean = sentences.reduce((a, b) => a + b, 0) / (sentences.length || 1);
  const sd = Math.sqrt(sentences.reduce((sum, n) => sum + (n - mean) ** 2, 0) / (sentences.length || 1));
  const longest = Math.max(0, ...paragraphs);
  const rhythm = sentences.length >= 5 && sd >= 4.5 && new Set(paragraphs).size >= 3 && longest <= 110;
  const concrete = new Set((text.match(/\bRp\s*\d[\d.,]*\d|\+?\d+(?:[.,]\d+)?\s*%|\b\d+\s*(?:menit|jam|hari)\b|\b(?:Jabodetabek|Bandung|Jakarta|Tangerang|Surabaya|GBK|JIS|ICE BSD)\b|\]\(\/(?:fees|terms|resale-policy|payment-flow|buyer-protection|ticket-verification|refund-policy)\)/gi) || []).map(s => s.toLowerCase().replace(/\s/g, '')));
  const violations = [];
  if (/\bargus\b/i.test(`${text} ${post.slug || ''} ${Array.isArray(post.related_event_slugs) ? post.related_event_slugs.join(' ') : ''}`)) violations.push('Nama internal tidak boleh tampil di blog.');
  if (/(?:escrow\s+(?:berizin|pihak ketiga|licensed)|licensed\s+escrow|third.party\s+escrow)/i.test(text.replace(/\b(?:bukan|not an?)\s+(?:penyedia\s+(?:jasa\s+)?)?(?:layanan\s+)?(?:escrow\s+(?:berizin|pihak ketiga)|licensed\s+escrow)/gi, ''))) violations.push('Periksa klaim layanan escrow; gunakan terminologi platform-held.');
  const transparent = Boolean(String(post.author_name || '').trim() && (String(post.reviewed_by || '').trim() || Number.isFinite(Date.parse(post.updated_at))) && !violations.length);
  const links = new Set([...body.matchAll(/\]\((\/[a-z][a-z0-9/-]*)\)/g)].map(match => match[1]));
  const checklist = [
    ['Judul & slug', words(post.title) >= 4 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(post.slug || ''), 10],
    ['Ringkasan pembaca', words(post.tldr) >= 18, 15],
    ['Artikel mendalam (>700 kata)', words(body) > 700, 15],
    ['Tabel fakta', facts.length >= 3, 10], ['Empat FAQ', faq.length >= 4, 10],
    ['Tautan internal', links.size >= 2, 10], ['Variasi kalimat dan paragraf', rhythm, 10],
    ['Detail konkret berbeda', concrete.size >= 3, 10], ['Transparansi editorial', transparent, 10]
  ].map(([label, passed, points]) => ({ label, passed, points }));
  const humanity_warnings = [...violations];
  if (slop_hits.length) humanity_warnings.push('Peringatan keras: frasa klise terdeteksi (−15 poin).');
  if (!rhythm) humanity_warnings.push('Variasikan panjang kalimat dan paragraf; pecah paragraf di atas 110 kata.');
  if (concrete.size < 3) humanity_warnings.push('Tambahkan minimal tiga detail berbeda dan cek sumbernya.');
  if (!transparent) humanity_warnings.push('Lengkapi atribusi atau tanggal pembaruan, lalu periksa klaim kebijakan.');
  return { geo_score: Math.max(0, checklist.reduce((sum, item) => sum + (item.passed ? item.points : 0), 0) - (slop_hits.length ? 15 : 0)),
    checklist, humanity_warnings, slop_hits, violations, sentence_length_stddev: Number(sd.toFixed(2)), longest_paragraph_words: longest, concrete_count: concrete.size, word_count: words(body) };
}

module.exports = { GeoSeoScorer: { evaluate }, words, phrases };