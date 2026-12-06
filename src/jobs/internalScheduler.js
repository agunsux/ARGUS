async function startInternalScheduler(enabled = process.env.ENABLE_INTERNAL_SCHEDULER === 'true') {
  if (!enabled) return;
  const { startOfferExpiryJob } = require('./offerExpiryJob');
  const { startPublishingSchedulerJob } = require('../content/PublishingScheduler');
  const { EventTemporalLifecycleEngine } = require('../discovery/EventTemporalLifecycleEngine');
  const { canonicalRegistry } = require('../discovery/CanonicalEventRegistry');
  startOfferExpiryJob();
  startPublishingSchedulerJob();
  await canonicalRegistry.hydrateFromRepository().catch(() => {});
  let running = false;
  async function reconcile() {
    if (running) return;
    running = true;
    try { await EventTemporalLifecycleEngine.reconcileAllEvents(); }
    catch (error) { console.error('[Lifecycle] Reconciliation failed:', error.code || 'UNKNOWN'); }
    finally { running = false; }
  }
  await reconcile();
  setInterval(reconcile, 10 * 60 * 1000).unref();
}

module.exports = { startInternalScheduler };