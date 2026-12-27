#!/usr/bin/env node
/**
 * TIKUM — Static Sitemap Generation Script
 * Refreshes the non-public sitemap snapshot used by build and event fallback.
 */

const fs = require('fs');
const path = require('path');
const { TechnicalSEOService } = require('../src/seo/TechnicalSEOService');
const { VenueRegistry } = require('../src/discovery/VenueRegistry');
const { CityRegistry } = require('../src/discovery/CityRegistry');
const { articleRepository } = require('../src/content/ArticleRepository');
const { EDITORIAL_BLOG_POSTS } = require('../src/blog/editorialPosts');

function generate() {
  const editorial = EDITORIAL_BLOG_POSTS
    .filter(p => p.status === 'PUBLISHED' && (!p.published_at || Date.parse(p.published_at) <= Date.now()))
    .map(p => ({ ...p, status: 'published', updated_at: p.updated_at || p.published_at }));
  const editorialSlugs = new Set(editorial.map(p => p.slug));
  const legacy = articleRepository.getPublishedArticles().filter(p => !editorialSlugs.has(p.slug));

  const xml = TechnicalSEOService.generateSitemapXml({
    getVenues: () => VenueRegistry.getAllVenues(),
    getCities: () => CityRegistry.getAllCities(),
    getPublishedArticles: () => [...editorial, ...legacy]
  });

  const targetPath = path.resolve(__dirname, 'sitemap-snapshot.xml');
  try {
    fs.writeFileSync(targetPath, xml, 'utf8');
    console.log(`Generated scripts/sitemap-snapshot.xml (${xml.length} bytes).`);
  } catch (err) {
    if (err.code === 'EROFS' || err.code === 'EACCES') {
      console.warn(`[SERVERLESS READONLY] Unable to write sitemap.xml to disk (${err.code}): ${err.message}. Dynamic sitemap route will serve on demand.`);
    } else {
      throw err;
    }
  }
  return xml;
}

if (require.main === module) {
  generate();
}

module.exports = { generate };
