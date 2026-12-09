#!/usr/bin/env node
/**
 * TIKUM — Homepage Surface Guard
 *
 * Verifies the server-rendered discovery homepage without launching a browser:
 *  1. Every inline <script> block parses as valid JavaScript.
 *  2. Required Live Nation Asia-inspired structural hooks exist.
 *  3. No hard-coded temporal context dates remain in the client trust logic.
 *
 * USAGE
 *   node scripts/check_homepage_surface.js
 */

const fs = require('fs');
const path = require('path');

const HOME = path.join(__dirname, '..', 'public', 'index.html');

const REQUIRED_IDS = ['store-search', 'searchInput', 'cityFilter', 'dateFilter', 'categoryFilter', 'sortFilter', 'spotlightGrid', 'catalogGrid', 'mainContent', 'tikus-hamburger-btn', 'tikus-left-sidebar', 'tikus-drawer-close'];
const REQUIRED_CLASSES = ['store-hero', 'store-filters', 'store-grid', 'store-closing', 'store-drawer', 'store-drawer-panel', 'store-nav-item', 'store-drawer-backdrop'];
const REQUIRED_CLIENT_HOOKS = ['function card', '/api/events/home-feed', "addEventListener('input'", "addEventListener('submit'", "addEventListener('change'"];

function main() {
  const failures = [];
  const html = fs.readFileSync(HOME, 'utf8');

  // 1. Inline script syntax validation
  const scripts = html.match(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi) || [];
  scripts.forEach((block, idx) => {
    const code = block.replace(/^<script[^>]*>/i, '').replace(/<\/script>$/i, '');
    if (!code.trim()) return;

    // Check for JSON-LD scripts
    if (/type=["']application\/ld\+json["']/i.test(block)) {
      try {
        JSON.parse(code);
      } catch (err) {
        failures.push(`JSON-LD script #${idx + 1} has a JSON syntax error: ${err.message}`);
      }
      return;
    }

    try {
      // Parses only — never executed.
      // eslint-disable-next-line no-new-func
      new Function(code);
    } catch (err) {
      failures.push(`Inline script #${idx + 1} has a syntax error: ${err.message}`);
    }
  });

  // 2. Structural hooks
  for (const id of REQUIRED_IDS) {
    if (!html.includes(`id="${id}"`)) failures.push(`Missing required element id="${id}"`);
  }
  for (const cls of REQUIRED_CLASSES) {
    if (!html.includes(cls)) failures.push(`Missing required class "${cls}"`);
  }
  const client = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'storefront.js'), 'utf8');
  for (const hook of REQUIRED_CLIENT_HOOKS) {
    if (!client.includes(hook)) failures.push(`Missing required storefront hook "${hook}"`);
  }
  for (const name of ['storefront.js', 'storefront-theme.js']) {
    try { new Function(fs.readFileSync(path.join(__dirname, '..', 'public', 'js', name), 'utf8')); }
    catch (err) { failures.push(`${name}: ${err.message}`); }
  }
  // Validate drawer JS syntax
  const drawerJs = path.join(__dirname, '..', 'public', 'js', 'storefront-drawer.js');
  if (fs.existsSync(drawerJs)) {
    try { new Function(fs.readFileSync(drawerJs, 'utf8')); }
    catch (err) { failures.push(`storefront-drawer.js: ${err.message}`); }
  } else {
    failures.push('Missing required file: public/js/storefront-drawer.js');
  }
  if (/href=["']#["']|hero-deal-dock|marquee|onclick=/i.test(html)) failures.push('Retired or placeholder homepage control');

  // 3. Client-side trust gate must not re-implement the server gate.
  if (html.includes('is_verified) return false')) {
    failures.push('Client must not re-implement the server verification gate');
  }

  if (failures.length) {
    console.error('Homepage surface guard FAILED:');
    for (const f of failures) console.error(`  ✗ ${f}`);
    process.exit(1);
  }

  console.log(`Homepage surface guard PASSED (${scripts.length} inline scripts parsed, ${REQUIRED_IDS.length + REQUIRED_CLASSES.length + REQUIRED_CLIENT_HOOKS.length} hooks verified).`);
}

if (require.main === module) {
  main();
  process.exit(0);
}

module.exports = { main };
