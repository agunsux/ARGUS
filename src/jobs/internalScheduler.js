async function startInternalScheduler(enabled = process.env.ENABLE_INTERNAL_SCHEDULER === 'true') {
  if (!enabled) return;
  const { startOfferExpiryJob } = require('./offerExpiryJob');
  const { startPublishingSchedulerJob } = require('../content/PublishingScheduler');
  startOfferExpiryJob();
  startPublishingSchedulerJob();
}

module.exports = { startInternalScheduler };