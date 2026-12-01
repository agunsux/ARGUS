'use strict';
const express = require('express');
const { getBlogStore, problem } = require('./store');
const { renderArticle, checkFeeds } = require('./blogRouter');
const { GeoSeoScorer } = require('./GeoSeoScorer');
const { resolveRequestLocale } = require('../i18n');

function createBlogAdminRouter(store = getBlogStore()) {
  const router = express.Router();
  router.use((req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); });
  router.get('/overview', async (req, res) => {
    const [posts, runs, endpoints] = await Promise.all([store.list(), store.recentRuns(), checkFeeds(store)]);
    const count = status => posts.filter(p => p.status === status).length;
    const next = posts.filter(p => p.status === 'SCHEDULED' && Date.parse(p.scheduled_publish_at) > Date.now()).map(p => new Date(p.scheduled_publish_at).toISOString()).sort()[0];
    res.json({ published: count('PUBLISHED'), scheduled: count('SCHEDULED'), draft: count('DRAFT'), archived: count('ARCHIVED'),
      avg_geo_score: posts.length ? Math.round(posts.reduce((sum, p) => sum + p.geo_score, 0) / posts.length) : null,
      next_release_wib: next ? new Intl.DateTimeFormat('id-ID', { dateStyle: 'long', timeStyle: 'short', timeZone: 'Asia/Jakarta' }).format(new Date(next)) + ' WIB' : null,
      runs, endpoints });
  });
  router.get('/posts', async (req, res) => res.json({ posts: await store.list() }));
  router.post('/posts', async (req, res) => res.status(201).json({ post: await store.save(req.body) }));
  router.put('/posts/:id', async (req, res) => res.json({ post: await store.save(req.body, req.params.id) }));
  router.post('/audit', (req, res) => res.json(GeoSeoScorer.evaluate({ ...req.body, updated_at: new Date().toISOString() })));
  router.post('/import-batch', async (req, res) => {
    if (typeof req.body?.dryRun !== 'boolean') throw problem(400, 'dryRun wajib berupa boolean.');
    const posts = await store.batch(req.body.posts, { dryRun: req.body.dryRun });
    res.status(req.body.dryRun ? 200 : 201).json({ dryRun: req.body.dryRun, posts });
  });
  router.post('/run-publisher', async (req, res) => res.json({ run: await store.publish('ADMIN_MANUAL', req.user.id) }));
  router.get('/posts/:id/preview', async (req, res) => {
    const post = await store.get(req.params.id);
    if (!post) throw problem(404, 'Artikel tidak ditemukan.');
    res.set('X-Robots-Tag', 'noindex, nofollow').set('Referrer-Policy', 'no-referrer')
      .send(renderArticle(post, resolveRequestLocale(req), await store.related(post.related_event_slugs), true));
  });
  router.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    if (err.code === '23505') return res.status(409).json({ error: 'Slug duplikat.' });
    if (err.status && err.status < 500) return res.status(err.status).json({ error: err.message });
    return res.status(503).json({ error: 'Penyimpanan blog sementara tidak tersedia.' });
  });
  return router;
}
module.exports = { createBlogAdminRouter };