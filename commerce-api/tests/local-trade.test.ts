import express from "express";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import { createHash } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { expect, it } from "vitest";
import { errorHandler } from "../src/errors.js";
import { registerTradeRoutes } from "../src/trade-routes.js";
import { tradePriceInput, tradeQuoteInput } from "../src/trade-contract.js";
import { authenticate, signAccessToken, type Principal } from "../src/security.js";
import { defaultStorefrontConfig } from "../src/storefront-config.js";
import { indiaCalendarDate } from "../src/store-performance.js";
import { orderConfirmationId } from "../src/order-confirmation.js";
import { expireTradeOrders } from "../src/trade-order-lifecycle.js";

const key = "local-wholesale-test-signing-secret-00000001";
const admin = "/api/v1/admin/trade";
const account = "/api/v1/account/trade";
const name = "Synthetic trade buyer";
const regularRate = { from: 2, priceMinor: 10_000 };
const orderVariant = randomUUID();
const startAt = new Date(Date.now() - 86_400_000).toISOString();
const price = { variantId: orderVariant, state: "", startAt, endAt: null, minimum: 2, tiers: [regularRate, { from: 5, priceMinor: 8_000 }], scopeKind: "TRADE", scopeValue: "", active: true };

it("validates trade audiences, UTC schedules, tiers and quantities", () => {
  expect(tradePriceInput.safeParse(price).success).toBe(true);
  expect(tradePriceInput.safeParse({ ...price, endAt: startAt }).success).toBe(false);
  expect(tradePriceInput.safeParse({ ...price, scopeKind: "CUSTOMER", scopeValue: "customer-email@sample.test" }).success).toBe(false);
  expect(tradePriceInput.safeParse({ ...price, tiers: [regularRate, { from: 5, priceMinor: 10_001 }] }).success).toBe(false);
  expect(tradeQuoteInput.safeParse({ companyId: randomUUID(), locationId: randomUUID(), lines: [1, 2].map(quantity => ({ variantId: orderVariant, quantity })) }).success).toBe(false);
});

it.skipIf(process.env.RUN_DB_TESTS !== "1")("completes the private wholesale portal and matches a local order to one verified bank receipt", async () => {
  const db = new PrismaClient();
  const [owner, buyer, otherBuyer, staff, role, representative, productId, categoryId] = Array.from({ length: 8 }, randomUUID) as [string, string, string, string, string, string, string, string];
  const users = [owner, buyer, otherBuyer, staff];
  const user = (sub: string): Principal => ({ sub, role: "CUSTOMER", permissions: [] });
  const merchant: Principal = { sub: owner, role: "ADMIN", permissions: ["*"] };
  const app = express();
  const production = express();
  const settings = {
    db, databaseUrl: process.env.DATABASE_URL ?? "", auth: authenticate(key), limiter: () => (_req: express.Request, _res: express.Response, next: express.NextFunction) => next(),
    hostname: (req: express.Request) => req.hostname, readStorefront: async () => ({ ...defaultStorefrontConfig, manualDeliveryEnabled: true, deliveryCharge: 45, freeShippingThreshold: 10000 }),
  };
  app.use(express.json());
  registerTradeRoutes(app, { ...settings, environment: "test" });
  registerTradeRoutes(production, { ...settings, environment: "production" });
  app.use("/production", production);
  app.use(errorHandler);
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const root = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const request = async (path: string, actor?: Principal, method = "GET", body?: object, headers?: Record<string, string>) => {
    const response = await fetch(root + path, { method, headers: { "content-type": "application/json", ...headers,
      ...(actor && { authorization: `Bearer ${signAccessToken(actor, key)}` }) }, body: body ? JSON.stringify(body) : undefined });
    const data = await response.json();
    return { status: response.status, data: data.data, code: data.error?.code, json: data, cache: response.headers.get("cache-control") };
  };
  const create = async (path: string, body: object) => {
    const result = await request(path, merchant, "POST", body);
    expect(result.status, JSON.stringify(result.json)).toBe(201);
    return result.data;
  };
  const update = async (path: string, body: object) => {
    const result = await request(path, merchant, "PUT", body);
    expect(result.status, JSON.stringify(result.json)).toBe(200);
    return result.data;
  };
  const companies: string[] = [], orderIds: string[] = [], bankIds: string[] = [], kitIds: string[] = [], requests: string[] = [];
  const kitVariant = randomUUID(), preorderVariant = randomUUID();
  const sku = `WHOLESALE-${orderVariant}`;
  try {
    await db.user.createMany({ data: users.map((id, index) => ({ id, name: `${name} ${index}`, email: `${id}@example.test`, verifiedAt: new Date(),
      role: index === 0 ? "ADMIN" : index === 3 ? "STAFF" : "CUSTOMER" })) });
    await db.role.create({ data: { id: role, name: `Local trade ${role}` } });
    await db.localStaffMember.create({ data: { id: representative, userId: staff, roleId: role, status: "ACTIVE", email: `${staff}@example.test`, displayName: "Trade Representative", department: "Sales", designation: "Wholesale" } });
    await db.product.create({ data: {
      id: productId, status: "ACTIVE", slug: `trade-${productId}`, name: "Synthetic trade product", description: "Local trade fixture", taxRate: 5,
      category: { create: { id: categoryId, name: "Trade fixture", slug: `trade-${categoryId}` } },
      variants: { create: [
        { id: orderVariant, sku, title: "Medium", price: 200, mrp: 200, unitCost: 50, weightGrams: 100, attributes: {}, inventory: { create: { onHand: 8 } } },
        { id: kitVariant, sku: `KIT-PART-${kitVariant}`, title: "Large", price: 250, mrp: 250, unitCost: 70, weightGrams: 100, attributes: {}, inventory: { create: { onHand: 7 } } },
        { id: preorderVariant, sku: `PREORDER-${preorderVariant}`, title: "Small", price: 220, mrp: 220, unitCost: 50, weightGrams: 100, attributes: {}, inventory: { create: { onHand: 3 } } },
      ] },
    } });
    const org = { name: `Synthetic Retailer ${owner.slice(0, 8)}`, customerGroup: "Boutiques", netDays: 30, active: true, representativeId: representative, commissionBps: 250 };
    expect((await request(account)).status).toBe(401);
    expect((await request(admin, user(buyer))).status).toBe(403);
    expect((await request(`/production${account}`, user(buyer))).status).toBe(404);
    expect((await request(account, user(buyer), "GET", undefined, { "sec-fetch-site": "cross-site" })).status).toBe(404);
    const company = await create(`${admin}/companies`, org);
    companies.push(company.id);
    const street = { label: "Hyderabad Studio", line1: "15 Synthetic Lane", city: "Hyderabad", state: "Telangana", postalCode: "500001", active: true };
    const location = await update(`${admin}/companies/${company.id}/locations`, street);
    const otherLocation = await update(`${admin}/companies/${company.id}/locations`, { ...street, label: "Mumbai Studio", city: "Mumbai", state: "Maharashtra", postalCode: "400001" });
    await update(`${admin}/companies/${company.id}/members`, { userId: buyer, active: true });
    const catalogPath = (locationId: string) => `${account}/catalog?companyId=${company.id}&locationId=${locationId}&q=${sku}`;
    const group = { ...price, scopeKind: "GROUP", scopeValue: "Boutiques", tiers: [{ from: 2, priceMinor: 9500 }, { from: 5, priceMinor: 7500 }] };
    const groupRule = await create(`${admin}/prices`, group);
    await create(`${admin}/prices`, price);
    await create(`${admin}/prices`, { ...group, state: "Telangana", tiers: [{ from: 2, priceMinor: 9100 }, { from: 5, priceMinor: 7300 }] });
    await create(`${admin}/prices`, { ...group, scopeKind: "CUSTOMER", scopeValue: buyer, startAt: new Date(Date.now() + 86_400_000).toISOString() });
    expect((await request(catalogPath(location.id), user(otherBuyer))).status).toBe(404);
    expect((await request(account, user(otherBuyer))).data).toEqual({ companies: [], purchases: [], deferred: [] });
    await db.user.update({ where: { id: otherBuyer }, data: { disabledAt: new Date() } });
    expect((await request(account, user(otherBuyer))).status).toBe(403);
    await db.user.update({ where: { id: otherBuyer }, data: { disabledAt: null } });
    expect((await request(account, user(buyer))).cache).toBe("private, no-store");
    expect((await request(catalogPath(location.id), user(buyer))).data.items).toMatchObject([{ variantId: orderVariant, stock: 8, retailMinor: 20_000, tiers: [{ priceMinor: 9100 }, { priceMinor: 7300 }] }]);
    expect((await request(catalogPath(otherLocation.id), user(buyer))).data.items).toMatchObject([{ tiers: [{ priceMinor: 9500 }, { priceMinor: 7500 }] }]);
    const makeQuote = (locationId: string, quantity: number) => ({ companyId: company.id, locationId, lines: [{ variantId: orderVariant, quantity }] });
    expect((await request(`${account}/quote`, user(buyer), "POST", makeQuote(location.id, 1))).code).toBe("TRADE_MINIMUM_QUANTITY");
    const stale = await request(`${account}/quote`, user(buyer), "POST", makeQuote(otherLocation.id, 5));
    expect(stale.data).toMatchObject({ subtotalMinor: 37_500, shippingMinor: 4500, netDays: 30, taxMinor: 1875, totalMinor: 43875, currency: "INR" });
    await update(`${admin}/prices/${groupRule.id}`, { revision: groupRule.revision, rule: { ...group, tiers: [{ from: 2, priceMinor: 9000 }, { from: 5, priceMinor: 7000 }] } });
    const submit = (quote: object, fingerprint: string, poNumber: string, actor = user(buyer)) => request(`${account}/orders`, actor, "POST", { quote, fingerprint, poNumber });
    expect((await submit(makeQuote(otherLocation.id, 5), stale.data.fingerprint, "PO/STALE")).code).toBe("TRADE_QUOTE_CHANGED");
    expect(await db.inventory.findUnique({ where: { variantId: orderVariant } })).toMatchObject({ onHand: 8, reserved: 0 });
    const specific = { ...group, scopeKind: "CUSTOMER", scopeValue: buyer, tiers: [{ from: 2, priceMinor: 8600 }, { from: 5, priceMinor: 6500 }] };
    await create(`${admin}/prices`, specific);
    const review = makeQuote(location.id, 5);
    for (const days of [15, 60, 30]) {
      const current = await db.tradeCompany.findUniqueOrThrow({ where: { id: company.id } });
      expect((await update(`${admin}/companies/${company.id}`, { company: { ...org, netDays: days }, revision: current.revision })).netDays).toBe(days);
      const quoted = await request(`${account}/quote`, user(buyer), "POST", review);
      const deadline = new Date(`${indiaCalendarDate(new Date())}T00:00:00Z`);
      deadline.setUTCDate(deadline.getUTCDate() + days);
      expect(quoted.data).toMatchObject({ dueDate: deadline.toISOString().slice(0, 10), netDays: days });
    }
    const { data: reviewed } = await request(`${account}/quote`, user(buyer), "POST", review);
    expect(reviewed).toMatchObject({ subtotalMinor: 32_500, shippingMinor: 4500, taxMinor: 1625, totalMinor: 38625 });
    const simultaneous = await Promise.all([submit(review, reviewed.fingerprint, "PO/001"), submit(review, reviewed.fingerprint, "PO/001")]);
    expect(simultaneous.map(row => row.status).sort(), JSON.stringify(simultaneous)).toEqual([200, 201]);
    const purchase = simultaneous[0]?.data.purchase;
    orderIds.push(purchase.orderId);
    expect(await db.tradePurchase.count({ where: { companyId: company.id, poNumber: "PO/001" } })).toBe(1);
    expect(await db.order.findUnique({ where: { id: purchase.orderId }, include: { history: true, payments: true } })).toMatchObject({ userId: buyer, status: "PAYMENT_PENDING", history: [{ source: "B2B_CHECKOUT", fromStatus: null }], payments: [{ provider: "manual_bank", status: "CREATED" }] });
    expect(await db.inventory.findUnique({ where: { variantId: orderVariant } })).toMatchObject({ onHand: 8, reserved: 5 });
    expect((await submit(review, reviewed.fingerprint, "PO/001", user(otherBuyer))).status).toBe(409);
    const adminView = await request(`${admin}?q=${encodeURIComponent(purchase.orderNumber)}`, merchant);
    expect(adminView.data.purchases).toMatchObject([{ paymentStatus: "DUE", representative: "Trade Representative", commissionMinor: 0 }]);
    const bookedDate = new Date(`${indiaCalendarDate(new Date())}T00:00:00Z`);
    const wrong = await db.bankFeedTransaction.create({ data: { bookedDate, amountMinor: BigInt(reviewed.totalMinor + 1), reference: `synthetic-${randomUUID()}`, currency: "INR" } });
    const correct = await db.bankFeedTransaction.create({ data: { bookedDate, amountMinor: BigInt(reviewed.totalMinor), reference: `synthetic-${randomUUID()}`, currency: "INR" } });
    bankIds.push(wrong.id, correct.id);
    const receipt = `${admin}/orders/${purchase.orderId}/receipt`;
    expect((await request(receipt, { ...merchant, permissions: ["payments:read", "orders:read"] }, "POST", { bankReference: correct.reference, confirmed: true })).status).toBe(403);
    expect((await request(receipt, merchant, "POST", { bankReference: wrong.reference, confirmed: true })).code).toBe("MANUAL_BANK_AMOUNT_UNVERIFIED");
    const applied = await request(receipt, merchant, "POST", { bankReference: correct.reference, confirmed: true });
    expect(applied.status, JSON.stringify(applied.json)).toBe(200);
    expect(applied.data).toMatchObject({ orderStatus: "PAID", paymentStatus: "PAID", commissionMinor: 813, receipt: { bank: { reference: correct.reference } } });
    expect((await request(receipt, merchant, "POST", { bankReference: correct.reference, confirmed: true })).status).toBe(200);
    expect(await db.inventory.findUnique({ where: { variantId: orderVariant } })).toMatchObject({ onHand: 3, reserved: 0 });
    expect(await db.manualPaymentReceipt.count({ where: { orderId: purchase.orderId } })).toBe(1);
    expect(await db.storeNotice.count({ where: { userId: buyer, template: "order.confirmed" } })).toBe(1);
    const kitSpec = { name: "Synthetic fit kit", description: "Local kit sample", active: true,
      components: [{ variantId: orderVariant, quantity: 2 }, { variantId: kitVariant, quantity: 1 }] };
    const kit = await create(`${admin}/kits`, kitSpec);
    kitIds.push(kit.id);
    const kitsPath = `${account}/kits?companyId=${company.id}&locationId=${location.id}`;
    expect((await request(kitsPath, user(otherBuyer))).status).toBe(404);
    expect((await request(kitsPath, user(buyer))).data.some((item: { id: string }) => item.id === kit.id)).toBe(false);
    await create(`${admin}/prices`, { ...price, variantId: kitVariant, minimum: 1, tiers: [{ from: 1, priceMinor: 3000 }] });
    expect((await request(kitsPath, user(buyer))).data.find((item: { id: string }) => item.id === kit.id)).toMatchObject({ minimum: 1, quantity: 1 });
    const kitOrder = { companyId: company.id, locationId: location.id, lines: [{ variantId: orderVariant, quantity: 1 }], kits: [{ kitId: kit.id, quantity: 1 }] };
    const kitCap = { ...kitOrder, kits: [{ kitId: kit.id, quantity: 501 }] };
    expect((await request(`${account}/quote`, user(buyer), "POST", kitCap)).code).toBe("TRADE_ORDER_QUANTITY_LIMIT");
    const quoteKit = () => request(`${account}/quote`, user(buyer), "POST", kitOrder);
    const originalKit = await quoteKit();
    expect(originalKit.data).toMatchObject({ subtotalMinor: 28800, taxMinor: 1440, totalMinor: 34740, kits: [{ kitId: kit.id, quantity: 1 }] });
    const editedKit = await update(`${admin}/kits/${kit.id}`, { revision: kit.revision, kit: { ...kitSpec, components: [{ variantId: orderVariant, quantity: 2 }, { variantId: kitVariant, quantity: 2 }] } });
    expect((await submit(kitOrder, originalKit.data.fingerprint, "PO/KIT")).code).toBe("TRADE_QUOTE_CHANGED");
    const reviewedKit = await quoteKit();
    expect(reviewedKit.data).toMatchObject({ subtotalMinor: 31800, taxMinor: 1590, totalMinor: 37890 });
    const kitPlaced = await submit(kitOrder, reviewedKit.data.fingerprint, "PO/KIT");
    expect(kitPlaced.status, JSON.stringify(kitPlaced.json)).toBe(201);
    const kitOrderId = kitPlaced.data.purchase.orderId;
    orderIds.push(kitOrderId);
    expect(kitPlaced.data.purchase.kits).toEqual([{ kitId: kit.id, quantity: 1, name: kitSpec.name }]);
    expect(await db.orderItem.findMany({ where: { orderId: kitOrderId }, select: { variantId: true, quantity: true } })).toEqual(expect.arrayContaining([
      { variantId: orderVariant, quantity: 3 }, { variantId: kitVariant, quantity: 2 },
    ]));
    const cancelUrl = `${account}/orders/${kitOrderId}/cancel`;
    expect((await request(cancelUrl, user(otherBuyer), "POST", {})).status).toBe(404);
    const cancellations = await Promise.all([request(cancelUrl, user(buyer), "POST", {}), request(cancelUrl, user(buyer), "POST", {})]);
    expect(cancellations.map(result => result.data.closed).sort()).toEqual([false, true]);
    expect(await db.inventory.findUnique({ where: { variantId: orderVariant } })).toMatchObject({ onHand: 3, reserved: 0 });
    expect(await db.inventory.findUnique({ where: { variantId: kitVariant } })).toMatchObject({ onHand: 7, reserved: 0 });
    expect(await db.inventoryMovement.count({ where: { referenceId: kitOrderId, reason: "ORDER_RESERVATION_RELEASED" } })).toBe(2);

    const expiryQuote = await quoteKit();
    const expiryPurchase = await submit(kitOrder, expiryQuote.data.fingerprint, "PO/EXPIRY");
    expect(expiryPurchase.status).toBe(201);
    const expiryId = expiryPurchase.data.purchase.orderId;
    orderIds.push(expiryId);
    const yesterday = new Date(bookedDate.getTime() - 86_400_000);
    await db.tradePurchase.update({ where: { orderId: expiryId }, data: { dueDate: yesterday } });
    const late = await request(`${admin}/orders/${expiryId}/receipt`, merchant, "POST", { bankReference: correct.reference, confirmed: true });
    expect(late.code).toBe("TRADE_PAYMENT_EXPIRED");
    const expiryRuns = await Promise.all([expireTradeOrders(db), expireTradeOrders(db)]);
    expect(expiryRuns.reduce((total, row) => total + row.closed, 0)).toBe(1);
    expect(await db.order.findUnique({ where: { id: expiryId }, include: { payments: true, history: true } })).toMatchObject({ status: "CANCELLED", payments: [{ status: "CANCELLED" }], history: expect.arrayContaining([{ id: expect.any(String), actorId: null, orderId: expiryId, fromStatus: "PAYMENT_PENDING", toStatus: "CANCELLED", source: "B2B_PAYMENT_EXPIRED", metadata: null, createdAt: expect.any(Date) }]) });
    expect(await db.inventory.findUnique({ where: { variantId: orderVariant } })).toMatchObject({ onHand: 3, reserved: 0 });
    expect(await db.inventory.findUnique({ where: { variantId: kitVariant } })).toMatchObject({ onHand: 7, reserved: 0 });
    await update(`${admin}/kits/${kit.id}`, { revision: editedKit.revision, kit: { ...kitSpec, active: false } });
    expect((await quoteKit()).code).toBe("TRADE_KIT_UNAVAILABLE");

    const future = new Date(bookedDate.getTime() + 3 * 86_400_000).toISOString().slice(0, 10);
    const today = bookedDate.toISOString().slice(0, 10);
    const variantQuote = (variantId: string, quantity: number, requestId?: string) => ({ companyId: company.id, locationId: location.id,
      lines: [{ variantId, quantity }], ...(requestId && { requestId }) });
    const itemRequest = (variantId: string, quantity: number, actor = user(buyer), requestId = randomUUID()) => {
      requests.push(requestId);
      return request(`${account}/stock-requests`, actor, "POST", { companyId: company.id, locationId: location.id, variantId, quantity, requestId });
    };
    const ready = (id: string, actor = merchant) => request(`${admin}/stock-requests/${id}`, actor, "PUT", { state: "READY" });
    expect((await itemRequest(orderVariant, 4)).status).toBe(404);
    const backorder = { variantId: orderVariant, active: true, mode: "BACKORDER", availableOn: today, maximum: 6 };
    await update(`${admin}/stock-policies`, { policy: backorder, revision: 0 });
    await update(`${admin}/companies/${company.id}/members`, { userId: otherBuyer, active: true });
    expect((await itemRequest(orderVariant, 3)).code).toBe("TRADE_DEFERRED_NOT_NEEDED");
    const backorderRequest = randomUUID();
    expect((await itemRequest(orderVariant, 4, user(buyer), backorderRequest)).status).toBe(201);
    expect((await itemRequest(orderVariant, 4, user(buyer), backorderRequest)).status).toBe(200);
    expect((await itemRequest(orderVariant, 5, user(otherBuyer))).code).toBe("TRADE_DEFERRED_CAPACITY");
    expect((await ready(backorderRequest)).code).toBe("TRADE_INSUFFICIENT_STOCK");
    expect(await db.inventory.findUnique({ where: { variantId: orderVariant } })).toMatchObject({ onHand: 3, reserved: 0 });
    expect(await db.order.count({ where: { userId: buyer } })).toBe(3);
    await db.inventory.update({ where: { variantId: orderVariant }, data: { onHand: 8 } });
    expect((await ready(backorderRequest, user(otherBuyer))).status).toBe(403);
    const markedReady = await ready(backorderRequest);
    expect(markedReady.data).toMatchObject({ state: "READY", quantity: 4 });
    expect(await db.inventory.findUnique({ where: { variantId: orderVariant } })).toMatchObject({ onHand: 8, reserved: 0 });
    const conversion = variantQuote(orderVariant, 4, backorderRequest);
    expect((await request(`${account}/quote`, user(otherBuyer), "POST", conversion)).status).toBe(404);
    const convertedQuote = await request(`${account}/quote`, user(buyer), "POST", conversion);
    const converted = await submit(conversion, convertedQuote.data.fingerprint, "PO/BACKORDER");
    expect(converted.status, JSON.stringify(converted.json)).toBe(201);
    orderIds.push(converted.data.purchase.orderId);
    expect((await request(account, user(buyer))).data.deferred).toEqual(expect.arrayContaining([expect.objectContaining({ id: backorderRequest, state: "ORDERED", orderId: converted.data.purchase.orderId })]));
    expect(await db.inventory.findUnique({ where: { variantId: orderVariant } })).toMatchObject({ onHand: 8, reserved: 4 });
    expect((await request(`${account}/quote`, user(buyer), "POST", conversion)).code).toBe("TRADE_DEFERRED_CHANGED");
    await create(`${admin}/prices`, { ...price, variantId: preorderVariant, minimum: 1, tiers: [{ from: 1, priceMinor: 4000 }] });
    const preorder = { variantId: preorderVariant, mode: "PREORDER", availableOn: future, maximum: 8, active: true };
    const preorderPolicy = await update(`${admin}/stock-policies`, { policy: preorder, revision: 0 });
    expect((await request(`${account}/quote`, user(buyer), "POST", variantQuote(preorderVariant, 1))).code).toBe("TRADE_PREORDER_REQUIRED");
    const preorderRequest = await itemRequest(preorderVariant, 3);
    expect(preorderRequest.data).toMatchObject({ request: { mode: "PREORDER", state: "QUEUED" } });
    expect((await ready(preorderRequest.data.request.id)).code).toBe("TRADE_DEFERRED_BEFORE_RELEASE");
    await update(`${admin}/stock-policies`, { policy: { ...preorder, availableOn: today }, revision: preorderPolicy.revision });
    expect((await ready(preorderRequest.data.request.id)).data).toMatchObject({ state: "READY" });
    expect((await request(`${account}/stock-requests/${preorderRequest.data.request.id}/cancel`, user(buyer), "POST", {})).data).toMatchObject({ state: "CANCELLED" });
    expect(await db.inventory.findUnique({ where: { variantId: preorderVariant } })).toMatchObject({ onHand: 3, reserved: 0 });
    await update(`${admin}/companies/${company.id}/members`, { userId: buyer, active: false });
    expect((await request(catalogPath(location.id), user(buyer))).status).toBe(404);
    expect((await request(account, user(buyer))).data).toMatchObject({ companies: [], purchases: expect.arrayContaining([expect.objectContaining({ orderId: purchase.orderId, paymentStatus: "PAID" })]) });
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
    const orders = await db.order.findMany({ where: { userId: { in: users } }, select: { id: true } });
    const allOrders = [...new Set([...orderIds, ...orders.map(order => order.id)])];
    await db.notification.deleteMany({ where: { OR: [{ id: { in: allOrders.map(orderConfirmationId) } }, { userId: { in: users } }] } });
    await db.storeNotice.deleteMany({ where: { userId: { in: users } } });
    await db.manualPaymentReceipt.deleteMany({ where: { orderId: { in: allOrders } } });
    await db.tradePurchase.deleteMany({ where: { orderId: { in: allOrders } } });
    await db.paymentTransaction.deleteMany({ where: { payment: { orderId: { in: allOrders } } } });
    await db.payment.deleteMany({ where: { orderId: { in: allOrders } } });
    await db.order.deleteMany({ where: { id: { in: allOrders } } });
    await db.bankFeedTransaction.deleteMany({ where: { id: { in: bankIds } } });
    const fixtureSettings = [
      ...kitIds.map(id => `trade-kit:${id}`),
      ...[orderVariant, preorderVariant].flatMap(variantId => [`trade-deferred-policy:${variantId}`, `trade-deferred-index:${variantId}`]),
      ...requests.flatMap(id => [`trade-deferred-request:${id}`, `trade-deferred-lock:${id}`]),
      ...[buyer, otherBuyer].flatMap(userId => requests.map(id => `trade-deferred-request:buyer:${createHash("sha256").update(userId).digest("hex").slice(0, 32)}:${id}`)),
    ];
    await db.setting.deleteMany({ where: { key: { in: fixtureSettings } } });
    await db.tradePriceRule.deleteMany({ where: { variantId: { in: [orderVariant, kitVariant, preorderVariant] } } });
    await db.tradeCompany.deleteMany({ where: { id: { in: companies } } });
    await db.inventoryMovement.deleteMany({ where: { inventory: { variantId: { in: [orderVariant, kitVariant, preorderVariant] } } } });
    await db.product.deleteMany({ where: { id: productId } });
    await db.category.deleteMany({ where: { id: categoryId } });
    await db.auditLog.deleteMany({ where: { OR: [{ userId: { in: users } }, { resourceId: { in: allOrders } }] } });
    await db.localStaffMember.deleteMany({ where: { id: representative } });
    await db.role.deleteMany({ where: { id: role } });
    await db.user.deleteMany({ where: { id: { in: users } } });
    await db.$disconnect();
  }
}, 25_000);
