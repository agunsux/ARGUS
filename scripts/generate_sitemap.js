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

function generate() {
  const xml = TechnicalSEOService.generateSitemapXml({
    getVenues: () => VenueRegistry.getAllVenues(),
    getCities: () => CityRegistry.getAllCities(),
    getPublishedArticles: () => articleRepository.getPublishedArticles()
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
