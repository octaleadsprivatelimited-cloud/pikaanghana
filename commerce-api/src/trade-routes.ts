import type express from "express";
import type { PrismaClient } from "@prisma/client";
import { AppError } from "./errors.js";
import { localCampaignsAllowed } from "./local-campaigns.js";
import { authorize } from "./security.js";
import type { StorefrontConfig } from "./storefront-config.js";
import { validate } from "./validate.js";
import {
  tradeCatalogQuery, tradeCheckoutInput, tradeCompanyInput, tradeCompanyUpdate, tradeDeferredAction, tradeDeferredPolicyUpdate, tradeDeferredRequest, tradeId, tradeList, tradeLocationInput,
  tradeKitInput, tradeKitUpdate, tradeLookup, tradeMemberInput, tradePriceInput, tradePriceUpdate, tradeQuoteInput, tradeReceiptInput,
} from "./trade-contract.js";
import {
  adminTradeWorkspace, browseTradeCatalog, browseTradeCompanies, browseTradeKits, getTradeQuote, lookupTrade, placeTradeOrder, receiveTradePayment, requestTradeDeferred,
  saveTradeCompany, saveTradeLocation, saveTradeMember, saveTradePrice,
} from "./trade-workspace.js";
import { saveTradeKit } from "./trade-kits.js";
import { closePendingTradeOrder } from "./trade-order-lifecycle.js";
import { saveTradeDeferredPolicy, updateDeferredRequest } from "./trade-deferred.js";

type TradeRouteSettings = {
  db?: PrismaClient;
  environment: string;
  databaseUrl: string;
  auth: express.RequestHandler;
  limiter: (limit: number, duration: number) => express.RequestHandler;
  readStorefront: (request: express.Request) => Promise<StorefrontConfig>;
  hostname: (request: express.Request) => string;
};

const adminPath = "/api/v1/admin/trade";
const accountPath = "/api/v1/account/trade";
const merchantRead = authorize("customers:read", "products:read", "orders:read", "payments:read");
const customerWrite = authorize("customers:read", "customers:update");
const priceWrite = authorize("customers:read", "products:read", "products:update");
const paymentWrite = authorize("orders:read", "payments:read", "settlements:update");
const send = (response: express.Response, data: unknown, status = 200) => response.status(status).json({ success: true, data });
const actor = (request: express.Request) => request.principal!.sub;

export function registerTradeRoutes(app: express.Express, settings: TradeRouteSettings) {
  const { db, auth, limiter, environment, databaseUrl } = settings;
  const available: express.RequestHandler = (request, response, next) => {
    response.set("Cache-Control", "private, no-store");
    const directPeer = request.socket.remoteAddress;
    if (!db || !localCampaignsAllowed(environment, databaseUrl, request.hostname) ||
      !localCampaignsAllowed(environment, databaseUrl, settings.hostname(request)) ||
      !["::1", "127.0.0.1", "::ffff:127.0.0.1"].some(address => address === directPeer) || request.get("Sec-Fetch-Site") === "cross-site")
      throw new AppError(404, "TRADE_UNAVAILABLE", "The local wholesale workspace is unavailable.");
    next();
  };
  const isCustomer: express.RequestHandler = (request, _response, next) => {
    if (request.principal?.role !== "CUSTOMER") throw new AppError(403, "CUSTOMER_REQUIRED", "Sign in with a customer account.");
    next();
  };
  app.use([adminPath, accountPath], available, auth);
  app.use(accountPath, isCustomer);

  app.get(adminPath, merchantRead, limiter(60, 60_000), validate(tradeList, "query"), async (request, response) => {
    const { page, q } = tradeList.parse(request.query);
    return send(response, await adminTradeWorkspace(db!, page, q));
  });
  app.get(`${adminPath}/lookup`, merchantRead, limiter(40, 60_000), validate(tradeLookup, "query"), async (request, response) => {
    const { type, q } = tradeLookup.parse(request.query);
    return send(response, await lookupTrade(db!, type, q ?? ""));
  });
  app.post(`${adminPath}/companies`, customerWrite, limiter(25, 60_000), validate(tradeCompanyInput), async (request, response) =>
    send(response, await saveTradeCompany(db!, actor(request), request.body), 201));
  app.put(`${adminPath}/companies/:id`, customerWrite, limiter(25, 60_000), validate(tradeId, "params"), validate(tradeCompanyUpdate), async (request, response) =>
    send(response, await saveTradeCompany(db!, actor(request), request.body.company, { id: tradeId.parse(request.params).id, revision: request.body.revision })));
  app.put(`${adminPath}/companies/:id/members`, customerWrite, limiter(25, 60_000), validate(tradeId, "params"), validate(tradeMemberInput), async (request, response) =>
    send(response, await saveTradeMember(db!, actor(request), tradeId.parse(request.params).id, request.body.userId, request.body.active)));
  app.put(`${adminPath}/companies/:id/locations`, customerWrite, limiter(25, 60_000), validate(tradeId, "params"), validate(tradeLocationInput), async (request, response) =>
    send(response, await saveTradeLocation(db!, actor(request), tradeId.parse(request.params).id, request.body)));
  app.post(`${adminPath}/prices`, priceWrite, limiter(25, 60_000), validate(tradePriceInput), async (request, response) =>
    send(response, await saveTradePrice(db!, actor(request), request.body), 201));
  app.put(`${adminPath}/prices/:id`, priceWrite, limiter(25, 60_000), validate(tradeId, "params"), validate(tradePriceUpdate), async (request, response) =>
    send(response, await saveTradePrice(db!, actor(request), request.body.rule, { id: tradeId.parse(request.params).id, revision: request.body.revision })));
  app.post(`${adminPath}/kits`, priceWrite, limiter(25, 60_000), validate(tradeKitInput), async (request, response) =>
    send(response, await saveTradeKit(db!, actor(request), request.body), 201));
  app.put(`${adminPath}/kits/:id`, priceWrite, limiter(25, 60_000), validate(tradeId, "params"), validate(tradeKitUpdate), async (request, response) =>
    send(response, await saveTradeKit(db!, actor(request), request.body.kit, { id: tradeId.parse(request.params).id, revision: request.body.revision })));
  app.put(`${adminPath}/stock-policies`, priceWrite, limiter(25, 60_000), validate(tradeDeferredPolicyUpdate), async (request, response) =>
    send(response, await saveTradeDeferredPolicy(db!, actor(request), request.body.policy, request.body.revision)));
  app.put(`${adminPath}/stock-requests/:id`, authorize("orders:read", "orders:update", "inventory:read"), limiter(25, 60_000), validate(tradeId, "params"), validate(tradeDeferredAction), async (request, response) =>
    send(response, await updateDeferredRequest(db!, tradeId.parse(request.params).id, actor(request), request.body.state, false)));
  app.post(`${adminPath}/orders/:id/receipt`, paymentWrite, limiter(15, 60_000), validate(tradeId, "params"), validate(tradeReceiptInput), async (request, response) =>
    send(response, await receiveTradePayment(db!, tradeId.parse(request.params).id, request.body.bankReference, actor(request))));

  app.get(accountPath, limiter(60, 60_000), async (request, response) => send(response, await browseTradeCompanies(db!, actor(request))));
  app.get(`${accountPath}/catalog`, limiter(60, 60_000), validate(tradeCatalogQuery, "query"), async (request, response) =>
    send(response, await browseTradeCatalog(db!, actor(request), tradeCatalogQuery.parse(request.query))));
  app.get(`${accountPath}/kits`, limiter(60, 60_000), validate(tradeCatalogQuery, "query"), async (request, response) => {
    const { companyId, locationId } = tradeCatalogQuery.parse(request.query);
    return send(response, await browseTradeKits(db!, actor(request), companyId, locationId));
  });
  app.post(`${accountPath}/quote`, limiter(30, 60_000), validate(tradeQuoteInput), async (request, response) =>
    send(response, await getTradeQuote(db!, request.body, actor(request), await settings.readStorefront(request), settings.hostname(request))));
  app.post(`${accountPath}/orders`, limiter(15, 60_000), validate(tradeCheckoutInput), async (request, response) => {
    const data = await placeTradeOrder(db!, request.body, actor(request), await settings.readStorefront(request), settings.hostname(request));
    return send(response, data, data.replayed ? 200 : 201);
  });
  app.post(`${accountPath}/orders/:id/cancel`, limiter(15, 60_000), validate(tradeId, "params"), async (request, response) => {
    const closed = await closePendingTradeOrder(db!, tradeId.parse(request.params).id, actor(request));
    return send(response, { closed });
  });
  app.post(`${accountPath}/stock-requests`, limiter(15, 60_000), validate(tradeDeferredRequest), async (request, response) => {
    const result = await requestTradeDeferred(db!, actor(request), request.body);
    return send(response, result, result.replayed ? 200 : 201);
  });
  app.post(`${accountPath}/stock-requests/:id/cancel`, limiter(15, 60_000), validate(tradeId, "params"), async (request, response) =>
    send(response, await updateDeferredRequest(db!, tradeId.parse(request.params).id, actor(request), "CANCELLED", true)));
}
