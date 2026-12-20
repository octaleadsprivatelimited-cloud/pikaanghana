import { createApp } from "./app.js";
import { startLocalAnalysisWorker } from "./local-analysis-schedules.js";
import { startNotificationWorker } from "./notification-worker.js";
import { startLocalCampaignScheduler } from "./local-campaign-routes.js";
import { startMerchantWorkflowWorker } from "./merchant-workflows.js";

const { app, config, persistence, localSettlementSync } = await createApp();
const stopSettlementFeeds = localSettlementSync.start();
const stopCampaigns = startLocalCampaignScheduler(persistence?.db, config.NODE_ENV, config.DATABASE_URL, config.JWT_SECRET);
const stopMerchantWorkflows = startMerchantWorkflowWorker(persistence?.db, config.NODE_ENV, config.DATABASE_URL);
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
  server.close(async () => {
    await Promise.all([stopNotifications(), stopSettlementFeeds(), stopLocalAnalysis(), stopCampaigns(), stopMerchantWorkflows()]);
    await persistence?.disconnect();
    process.exit(0);
  });
};

process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
