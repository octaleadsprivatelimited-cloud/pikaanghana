import type express from "express";
import type { PrismaClient } from "@prisma/client";
import { AppError } from "./errors.js";
import { localCheckoutRequest } from "./local-checkout-payments.js";
import { authorize } from "./security.js";
import { validate } from "./validate.js";
import { backorderAction, backorderBrowse, backorderConfirmed, backorderCreate, backorderIdParam, backorderPolicyInput, backorderProductParam, backorderVariantParam,
  buyerRetailBackorders, changeRetailBackorder, getRetailBackorderAdmin, openRetailBackorder, readyRetailBackorder, retailBackorderOffer, retailBackorderOptions, saveRetailBackorderPolicy } from "./retail-backorders.js";

type Options = { db?: PrismaClient; environment: string; databaseUrl: string; auth: express.RequestHandler; limiter: (limit: number, duration: number) => express.RequestHandler };
export function registerRetailBackorderRoutes(app: express.Express, { db, environment, databaseUrl, auth, limiter }: Options) {
  const local: express.RequestHandler = (request, response, next) => {
    response.set("Cache-Control", "private, no-store");
    if (!db || !localCheckoutRequest(environment, databaseUrl, request)) throw new AppError(404, "RETAIL_BACKORDERS_UNAVAILABLE", "The local backorder workspace is unavailable.");
    next();
  };
  const buyer: express.RequestHandler = (request, _response, next) => {
    if (request.principal?.role !== "CUSTOMER") throw new AppError(403, "BACKORDER_TEST_CUSTOMER_REQUIRED", "Sign in using a verified local test customer account.");
    next();
  };
  const admin = "/api/v1/admin/retail-backorders", account = "/api/v1/account/retail-backorders";
  const out = (response: express.Response, data: unknown, status = 200) => response.status(status).json({ success: true, data });
  const write = authorize("inventory:read", "inventory:update", "products:read");
  const id = (request: express.Request) => backorderIdParam.parse(request.params).id;
  app.get("/api/v1/storefront/retail-backorders/:variantId", local, limiter(60, 60_000), validate(backorderVariantParam, "params"), async (request, response) =>
    out(response, await retailBackorderOffer(db!, backorderVariantParam.parse(request.params).variantId)));
  app.get("/api/v1/storefront/retail-backorders/products/:productId", local, limiter(60, 60_000), validate(backorderProductParam, "params"), async (request, response) =>
    out(response, await retailBackorderOptions(db!, backorderProductParam.parse(request.params).productId)));
  app.get(admin, local, auth, authorize("inventory:read"), limiter(40, 60_000), validate(backorderBrowse, "query"), async (request, response) =>
    out(response, await getRetailBackorderAdmin(db!, backorderBrowse.parse(request.query))));
  app.put(`${admin}/variants/:variantId`, local, auth, write, limiter(15, 60_000), validate(backorderVariantParam, "params"), validate(backorderPolicyInput), async (request, response) =>
    out(response, await saveRetailBackorderPolicy(db!, request.principal!.sub, backorderVariantParam.parse(request.params).variantId, request.body)));
  app.put(`${admin}/:id`, local, auth, write, limiter(15, 60_000), validate(backorderIdParam, "params"), validate(backorderAction), async (request, response) =>
    out(response, await changeRetailBackorder(db!, id(request), request.principal!.sub, request.body.state, false)));
  app.get(account, local, auth, buyer, limiter(40, 60_000), async (request, response) =>
    out(response, await buyerRetailBackorders(db!, request.principal!.sub)));
  app.get(`${account}/:id/checkout`, local, auth, buyer, limiter(40, 60_000), validate(backorderIdParam, "params"), async (request, response) =>
    out(response, await readyRetailBackorder(db!, id(request), request.principal!.sub)));
  app.post(account, local, auth, buyer, limiter(15, 60_000), validate(backorderCreate), async (request, response) => {
    const result = await openRetailBackorder(db!, request.principal!.sub, request.body);
    return out(response, result.entry, result.replayed ? 200 : 201);
  });
  app.post(`${account}/:id/cancel`, local, auth, buyer, limiter(15, 60_000), validate(backorderIdParam, "params"), validate(backorderConfirmed), async (request, response) =>
    out(response, await changeRetailBackorder(db!, id(request), request.principal!.sub, "CANCELLED", true)));
}
