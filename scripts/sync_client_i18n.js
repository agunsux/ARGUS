/**
 * TIKUM — Safe Seven-Language i18n Synchronization & Lazy-Bundle Compiler
 *
 * Atomically validates `src/i18n/dictionaries/{id,en,th,vi,tl,ms,zh-Hans}.js`,
 * writes per-locale lazy-loaded JSON bundles to `public/js/i18n/locales/{code}.json`,
 * and injects only compact manifest/metadata between markers in `public/js/i18n.js`
 * (eliminating the ~1.1 MB inline client bundle bloat while keeping full parity).
 *
 * Rejects missing locales, parity drift, empty leaves, placeholder mismatch,
 * corrupted UTF-8 / mojibake ('???', '\uFFFD', 'â€”', 'â€'), or invalid JS syntax
 * without modifying previous valid artifacts.
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { CANONICAL_LOCALES, PHASE1_LOCALES, FUTURE_LOCALES, NAMESPACES, SECTION_TO_NAMESPACE } = require('../src/i18n/config');

const START_MARKER = '// <I18N_DICTIONARIES_START>';
const END_MARKER = '// <I18N_DICTIONARIES_END>';
const MOJIBAKE_RE = /\?{3,}|\uFFFD|â€”|â€/;

function collectLeaves(obj, prefix = '') {
  const leaves = {};
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return leaves;
  for (const key of Object.keys(obj)) {
    const full = prefix ? `${prefix}.${key}` : key;
    const val = obj[key];
    if (val !== null && typeof val === 'object' && !Array.isArray(val)) {
      Object.assign(leaves, collectLeaves(val, full));
    } else {
      leaves[full] = val;
    }
  }
  return leaves;
}

function extractPlaceholders(str) {
  return (String(str).match(/\{\{?[^}]+\}\}?/g) || []).sort().join(',');
}

function detectMojibake(str) {
  return MOJIBAKE_RE.test(String(str));
}

function validateDictionaries(dictsByLocale, locales = CANONICAL_LOCALES) {
  const baselineLocale = locales[0];
  const baseDict = dictsByLocale[baselineLocale];
  if (!baseDict || typeof baseDict !== 'object') {
    throw new Error(`[i18n-sync] Missing baseline dictionary: ${baselineLocale}`);
  }
  const baseLeaves = collectLeaves(baseDict);
  const baseKeys = Object.keys(baseLeaves);
  if (baseKeys.length === 0) {
    throw new Error(`[i18n-sync] Baseline dictionary '${baselineLocale}' has zero keys`);
  }

  for (const locale of locales) {
    if (!CANONICAL_LOCALES.includes(locale)) {
      throw new Error(`[i18n-sync] Non-canonical locale '${locale}'. Allowed: ${CANONICAL_LOCALES.join(', ')}`);
    }
    const dict = dictsByLocale[locale];
    if (!dict || typeof dict !== 'object') {
      throw new Error(`[i18n-sync] Missing or invalid dictionary object for '${locale}'`);
    }
    const leaves = collectLeaves(dict);
    const missing = baseKeys.filter(k => !(k in leaves));
    const extra = Object.keys(leaves).filter(k => !(k in baseLeaves));
    if (missing.length > 0) {
      throw new Error(`[i18n-sync] Parity Error: ${missing.length} keys missing in '${locale}': ${missing.slice(0, 10).join(', ')}`);
    }
    if (extra.length > 0) {
      throw new Error(`[i18n-sync] Parity Error: ${extra.length} unexpected keys in '${locale}': ${extra.slice(0, 10).join(', ')}`);
    }
    for (const k of baseKeys) {
      const val = leaves[k];
      if (typeof val !== 'string' || val.trim().length === 0) {
        throw new Error(`[i18n-sync] Empty or non-string translation in '${locale}' at key '${k}'`);
      }
      if (detectMojibake(val)) {
        throw new Error(`[i18n-sync] Corrupted UTF-8 / mojibake detected in '${locale}' at key '${k}'`);
      }
      const expectedPh = extractPlaceholders(baseLeaves[k]);
      const actualPh = extractPlaceholders(val);
      if (expectedPh !== actualPh) {
        throw new Error(`[i18n-sync] Placeholder mismatch in '${locale}' at '${k}': expected "${expectedPh}", got "${actualPh}"`);
      }
    }
  }

  // Ensure every top-level section is mapped to one of the 18 canonical namespaces
  const unmappedSections = Object.keys(baseDict).filter(sec => !SECTION_TO_NAMESPACE[sec]);
  if (unmappedSections.length > 0 && locales.length === CANONICAL_LOCALES.length && Object.keys(baseDict).length > 10) {
    throw new Error(`[i18n-sync] Unmapped top-level sections in namespace registry: ${unmappedSections.join(', ')}`);
  }

  return baseKeys.length;
}

function writeAtomic(targetPath, content) {
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  const tmpPath = `${targetPath}.tmp.${process.pid}.${Date.now()}`;
  try {
    fs.writeFileSync(tmpPath, content, 'utf8');
    fs.renameSync(tmpPath, targetPath);
  } catch (err) {
    try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch (_) { /* ignore */ }
    throw err;
  }
}

function sync(options = {}) {
  const dictionariesDir = options.dictionariesDir || path.join(__dirname, '../src/i18n/dictionaries');
  const clientI18nPath = options.clientI18nPath || path.join(__dirname, '../public/js/i18n.js');
  const localesOutDir = options.localesOutDir || path.join(path.dirname(clientI18nPath), 'i18n', 'locales');
  const locales = options.locales || CANONICAL_LOCALES;

  if (!Array.isArray(locales) || locales.length !== CANONICAL_LOCALES.length || CANONICAL_LOCALES.some(l => !locales.includes(l))) {
    throw new Error(`[i18n-sync] Canonical locale set mismatch. Required: ${CANONICAL_LOCALES.join(', ')}`);
  }

  const dictsByLocale = {};
  for (const locale of locales) {
    const filePath = path.join(dictionariesDir, `${locale}.js`);
    if (!fs.existsSync(filePath)) {
      throw new Error(`[i18n-sync] Missing canonical source dictionary: ${filePath}`);
    }
    const resolved = path.resolve(filePath);
    delete require.cache[resolved];
    dictsByLocale[locale] = require(resolved);
  }

  const keyCount = validateDictionaries(dictsByLocale, locales);

  if (!fs.existsSync(clientI18nPath)) {
    throw new Error(`[i18n-sync] Client bundle not found: ${clientI18nPath}`);
  }
  const clientContent = fs.readFileSync(clientI18nPath, 'utf8');
  const startIdx = clientContent.indexOf(START_MARKER);
  const endIdx = clientContent.indexOf(END_MARKER);
  if (startIdx === -1 || endIdx === -1 || startIdx >= endIdx) {
    throw new Error('[i18n-sync] Missing or invalid dictionary markers in public/js/i18n.js. Aborting without modifying target.');
  }

  // Write compact manifest block into public/js/i18n.js (no 1.1 MB inline dump!)
  const manifestData = {
    locales: CANONICAL_LOCALES,
    keyCount,
    bundleBaseUrl: '/js/i18n/locales',
    filipinoAlias: { publicTag: 'fil-PH', canonicalKey: 'tl' },
    reservedFutureLocales: FUTURE_LOCALES.map(l => l.code),
    namespaces: Object.keys(NAMESPACES)
  };
  const before = clientContent.slice(0, startIdx + START_MARKER.length);
  const after = clientContent.slice(endIdx);
  const generatedBlock = `\n  const I18N_BUNDLE_MANIFEST = ${JSON.stringify(manifestData, null, 2)};\n  `;
  const updatedContent = (before + generatedBlock + after).replace(/\r\n?/g, '\n');

  // Validate syntax in memory before touching disk
  new vm.Script(updatedContent, { filename: 'public/js/i18n.js' });

  // Emit per-locale lazy JSON bundles atomically
  let totalLocaleBytes = 0;
  for (const locale of locales) {
    const jsonPayload = JSON.stringify(dictsByLocale[locale]);
    const outPath = path.join(localesOutDir, `${locale}.json`);
    writeAtomic(outPath, jsonPayload);
    totalLocaleBytes += Buffer.byteLength(jsonPayload, 'utf8');
  }
  // Emit public manifest JSON
  writeAtomic(path.join(localesOutDir, 'manifest.json'), JSON.stringify({
    ...manifestData,
    supported: PHASE1_LOCALES.map(({ code, bcp47, hreflang, intlTag, name, native, short, pill, dir }) =>
      ({ code, bcp47, hreflang, intlTag, name, native, short, pill, dir }))
  }, null, 2));

  // Atomic update of client runtime
  writeAtomic(clientI18nPath, updatedContent);

  console.log(`[i18n-sync] Synced ${locales.length} locales (${locales.join(', ')}) x ${keyCount} keys -> runtime ${(updatedContent.length / 1024).toFixed(1)} KB + lazy JSON ${(totalLocaleBytes / 1024).toFixed(1)} KB total.`);
  return { locales, keyCount, runtimeBytes: Buffer.byteLength(updatedContent, 'utf8'), totalLocaleBytes, localesOutDir };
}

if (require.main === module) {
  try {
    sync();
    process.exit(0);
  } catch (err) {
    console.error('[i18n-sync ERROR]', err.message);
    process.exit(1);
  }
}

module.exports = {
  CANONICAL_LOCALES,
  collectLeaves,
  validateDictionaries,
  detectMojibake,
  sync
};
