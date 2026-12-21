import { createApp } from "./app.js";
import { startLocalAnalysisWorker } from "./local-analysis-schedules.js";
import { startNotificationWorker } from "./notification-worker.js";
import { startLocalCampaignScheduler } from "./local-campaign-routes.js";
import { startTradeExpiry } from "./trade-order-lifecycle.js";
import { startLocalAppWorker } from "./local-apps.js";
import { startMerchantWorkflowWorker } from "./merchant-workflows.js";
import { startLocalMembershipBilling } from "./local-membership.js";

const { app, config, persistence, localSettlementSync, processCatalogJobs, checkLocalHealth, runLocalRetention } = await createApp();
let healthWork: Promise<void> | undefined;
function tickHealth() {
  if (healthWork) return;
  healthWork = checkLocalHealth().catch(() => console.warn("Local operations health sample could not be saved."))
    .finally(() => { healthWork = undefined; });
}
const healthTimer = setInterval(tickHealth, 30_000);
healthTimer.unref();
tickHealth();
let catalogWork: Promise<unknown> | undefined;
const jobTimer = setInterval(() => {
  if (catalogWork) return;
  catalogWork = processCatalogJobs().catch(() => console.warn("Local catalog job processing failed. Pending jobs can be retried."))
    .finally(() => { catalogWork = undefined; });
}, 5000);
jobTimer.unref();
let retentionWork: Promise<unknown> | undefined;
const retentionTimer = setInterval(() => {
  if (retentionWork) return;
  retentionWork = runLocalRetention().catch(() => console.warn("Local retention run failed."))
    .finally(() => { retentionWork = undefined; });
}, 60 * 60_000);
retentionTimer.unref();
const stopTradeExpiry = startTradeExpiry(persistence?.db, config.NODE_ENV, config.DATABASE_URL);
const stopApps = startLocalAppWorker(persistence?.db, config.NODE_ENV, config.DATABASE_URL, config.INTEGRATION_ENCRYPTION_KEY, config.INTEGRATION_ENCRYPTION_PREVIOUS_KEY);
const stopSettlementFeeds = localSettlementSync.start();
const stopCampaigns = startLocalCampaignScheduler(persistence?.db, config.NODE_ENV, config.DATABASE_URL, config.JWT_SECRET);
const stopMerchantWorkflows = startMerchantWorkflowWorker(persistence?.db, config.NODE_ENV, config.DATABASE_URL);
const stopMembershipBilling = startLocalMembershipBilling(persistence?.db, config.NODE_ENV, config.DATABASE_URL);
const stopLocalAnalysis = persistence ? startLocalAnalysisWorker(persistence.db, config) : async () => {};
const stopNotifications = persistence && config.NODE_ENV === "production"
  ? startNotificationWorker({ db: persistence.db, config }) : async () => {};
const server = app.listen(config.PORT, () =>
  console.log(`Commerce API listening on http://localhost:${config.PORT}`),
);

let stopping = false;
const shutdown = async () => {
  if (stopping) return;
  stopping = true;
  clearInterval(jobTimer);
  clearInterval(healthTimer);
  clearInterval(retentionTimer);
  server.close(async () => {
    await Promise.all([retentionWork, healthWork, catalogWork, stopTradeExpiry(), stopApps(), stopNotifications(), stopSettlementFeeds(), stopLocalAnalysis(), stopCampaigns(), stopMerchantWorkflows(), stopMembershipBilling()]);
    await persistence?.disconnect();
    process.exit(0);
  });
};

process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
