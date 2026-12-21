import type express from "express";
import type { PrismaClient } from "@prisma/client";
import { AppError } from "./errors.js";
import { localCheckoutRequest } from "./local-checkout-payments.js";
import { validate } from "./validate.js";
import { acknowledgeVendorOrder, listVendorAccess, listVendorAccounts, setVendorAccess, vendorAckInput, vendorAssignmentInput,
  vendorOrderId, vendorQuery, vendorSupplierId, vendorSuppliersQuery, vendorWorkspace } from "./vendor-portal.js";

type Options = { db?: PrismaClient; environment: string; databaseUrl: string; auth: express.RequestHandler; limiter: (limit: number, duration: number) => express.RequestHandler };
const admin = "/api/v1/admin/vendors";
const portal = "/api/v1/account/vendor";
const out = (response: express.Response, data: unknown) => response.json({ success: true, data });
export function registerLocalVendorPortal(app: express.Express, { db, environment, databaseUrl, auth, limiter }: Options) {
  const local: express.RequestHandler = (request, response, next) => {
    response.set("Cache-Control", "private, no-store");
    if (!db || !localCheckoutRequest(environment, databaseUrl, request)) throw new AppError(404, "VENDOR_PORTAL_UNAVAILABLE", "The local supplier portal is unavailable.");
    next();
  };
  const owner: express.RequestHandler = (request, _response, next) => {
    if (request.principal?.role !== "ADMIN" || !request.principal.permissions.includes("*"))
      throw new AppError(403, "VENDOR_OWNER_REQUIRED", "Only the store owner can manage supplier account access.");
    next();
  };
  const vendor: express.RequestHandler = (request, _response, next) => {
    if (request.principal?.role !== "CUSTOMER") throw new AppError(403, "VENDOR_CUSTOMER_REQUIRED", "Sign in with an assigned customer account.");
    next();
  };
  const supplier = (request: express.Request) => vendorSupplierId.parse(request.params).supplierId;
  app.get(admin, local, auth, owner, limiter(40, 60_000), validate(vendorSuppliersQuery, "query"), async (request, response) =>
    out(response, await listVendorAccounts(db!, vendorSuppliersQuery.parse(request.query))));
  app.get(`${admin}/:supplierId`, local, auth, owner, limiter(40, 60_000), validate(vendorSupplierId, "params"), async (request, response) =>
    out(response, await listVendorAccess(db!, supplier(request))));
  app.put(`${admin}/:supplierId/access`, local, auth, owner, limiter(15, 60_000), validate(vendorSupplierId, "params"), validate(vendorAssignmentInput), async (request, response) =>
    out(response, await setVendorAccess(db!, supplier(request), request.principal!.sub, request.body)));
  app.get(portal, local, auth, vendor, limiter(40, 60_000), async (request, response) => out(response, await vendorWorkspace(db!, request.principal!.sub)));
  app.get(`${portal}/orders`, local, auth, vendor, limiter(40, 60_000), validate(vendorQuery, "query"), async (request, response) =>
    out(response, await vendorWorkspace(db!, request.principal!.sub, vendorQuery.parse(request.query))));
  app.post(`${portal}/orders/:orderId/acknowledge`, local, auth, vendor, limiter(15, 60_000), validate(vendorOrderId, "params"), validate(vendorAckInput), async (request, response) =>
    out(response, await acknowledgeVendorOrder(db!, vendorOrderId.parse(request.params).orderId, request.principal!.sub, request.body)));
}
