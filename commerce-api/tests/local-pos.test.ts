import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { Prisma, PrismaClient } from "@prisma/client";
import express from "express";
import { expect, it } from "vitest";
import { PrismaPersistence } from "../src/persistence.js";
import { storefrontProductWhere } from "../src/catalog-publication.js";
import { errorHandler } from "../src/errors.js";
import { posOperation, posPath, posReportFilter, type PosBasket } from "../src/local-pos-contract.js";
import { registerLocalPosRoutes } from "../src/local-pos-routes.js";
import { authenticate, SecretVault, signAccessToken, type Principal } from "../src/security.js";
import { indiaCalendarDate, readStorePerformance } from "../src/store-performance.js";
import { defaultStorefrontConfig } from "../src/storefront-config.js";

const secret = "local-pos-fixture-signing-secret-00001";

it("validates POS amount, reference, and report limits", () => {
  const key = randomUUID();
  expect(posOperation.safeParse({ action: "OPEN", key, registerId: key, openingMinor: -1 }).success).toBe(false);
  expect(posOperation.safeParse({ action: "OPEN", key, registerId: key, openingMinor: 1, openedBy: key }).success).toBe(false);
  expect(posOperation.safeParse({ action: "REQUEST_RETURN", key, orderId: key, itemId: key, kind: "EXCHANGE", quantity: 1, restock: true, reason: "Fixture" }).success).toBe(false);
  expect(posReportFilter.safeParse({ from: "2030-01-01", through: "2030-07-01" }).success).toBe(false);
});

it.skipIf(process.env.RUN_DB_TESTS !== "1")("runs scoped registers, inventory, idempotent checkout, pickup, delivery, refunds, exchanges, and reports against MySQL", async () => {
  const db = new PrismaClient();
  const standard = new PrismaPersistence(db);
  const ids = { owner: randomUUID(), cashier: randomUUID(), manager: randomUUID(), outsider: randomUUID(),
    customer: randomUUID(), product: randomUUID(), category: randomUUID(), site: randomUUID(), small: randomUUID(), medium: randomUUID() };
  const accountIds = [ids.owner, ids.cashier, ids.manager, ids.outsider, ids.customer];
  const merchandise = `${posPath}/merchandise`;
  const fixturePrimaryId = (await db.warehouseSite.findFirstOrThrow({ where: { kind: "PRIMARY" }, select: { id: true } })).id;
  const primaryMerchandiseKey = `local-pos-merchandise:${fixturePrimaryId}`;
  const hadPrimaryMerchandise = Boolean(await db.setting.findUnique({ where: { key: primaryMerchandiseKey }, select: { key: true } }));
  const orders: string[] = [];
  const exactSku = `POS-FIX-${ids.small}`, exactBarcode = `POS-BAR-${ids.small}`, track = `test-pos-${ids.product}`;
  const siteCode = "POS-" + ids.site.slice(0, 10).toUpperCase();
  const storefront = { ...defaultStorefrontConfig, manualDeliveryEnabled: true, deliveryCharge: 45, manualDeliveryZonesOnly: true,
    manualDeliveryZones: [{ name: "Fixture Hyderabad", postalPrefix: "500", deliveryCharge: 45, deliveryMinDays: 1, deliveryMaxDays: 2, acceptsCod: false }] };
  const common = () => ({ sessionFamily: randomUUID(), authTime: Math.floor(Date.now() / 1000) });
  const owner = { ...common(), sub: ids.owner, role: "ADMIN", permissions: ["*"] };
  const cashier = { ...common(), sub: ids.cashier, role: "STAFF", permissions: ["pos:read", "pos:sell", "pos:customer"] };
  const manager = { ...common(), sub: ids.manager, role: "STAFF", permissions: [...cashier.permissions, "pos:manage", "pos:review", "pos:discount", "pos:report"] };
  const outsider = { ...cashier, ...common(), sub: ids.outsider };
  const app = express(), local = express(), disabled = express();
  const middleware = { vault: new SecretVault("fixture-only-pin-vault-key"), auth: authenticate(secret), limiter: () => (_req: express.Request, _res: express.Response, next: express.NextFunction) => next(),
    readStorefront: async () => storefront };
  registerLocalPosRoutes(local, { ...middleware, databaseFor: () => db });
  registerLocalPosRoutes(disabled, { ...middleware, databaseFor: () => undefined });
  app.use(express.json(), local);
  app.use("/disabled", disabled);
  app.use(errorHandler);
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const call = async (path: string, actor?: Principal, data?: object) => {
    const response = await fetch(url + path, { method: data ? "POST" : "GET", headers: { "content-type": "application/json",
      ...(actor && { authorization: `Bearer ${signAccessToken(actor, secret)}` }) }, ...(data && { body: JSON.stringify(data) }) });
    return { status: response.status, json: await response.json() };
  };
  const operate = (data: object, actor: Principal = cashier, key = randomUUID()) => call(`${posPath}/operations`, actor, { key, ...data });
  const success = (outcome: Awaited<ReturnType<typeof call>>) => {
    expect(outcome.status, JSON.stringify(outcome.json)).toBe(200);
    return outcome.json.data;
  };
  const lookup = (number: string, actor = cashier) => call(`${posPath}/sales?${new URLSearchParams({ number })}`, actor);
  const quoted = async (basket: PosBasket, actor = cashier) => success(await call(`${posPath}/quote`, actor, basket));
  const stock = async (variantId: string) => (await db.warehouseStock.findUniqueOrThrow({ where: { siteId_variantId: { siteId: ids.site, variantId } } })).onHand;
  try {
    await db.user.createMany({ data: accountIds.map(id => ({ id, name: "Synthetic POS fixture", email: `${id}@example.test`,
      role: id === ids.owner ? "ADMIN" : id === ids.customer ? "CUSTOMER" : "STAFF" })) });
    await db.warehouseSite.create({ data: { id: ids.site, code: siteCode, label: "Fixture store", kind: "STORE", address: "Synthetic location",
      assignments: { create: [{ userId: ids.cashier }, { userId: ids.manager }] } } });
    await db.product.create({ data: { id: ids.product, status: "ACTIVE", slug: track, name: "Synthetic fixture top", description: "Local transaction test",
      category: { create: { id: ids.category, name: "POS fixture", slug: track } }, variants: {
        create: [{ id: ids.small, sku: exactSku, barcode: exactBarcode, title: "Small", price: 100, mrp: 100, weightGrams: 50, attributes: {}, inventory: { create: { onHand: 5, reserved: 3 } } },
          { id: ids.medium, sku: `POS-FIX-${ids.medium}`, title: "Medium", price: 100, mrp: 100, weightGrams: 50, attributes: {} }],
      } } });
    await db.warehouseStock.createMany({ data: [{ siteId: ids.site, variantId: ids.small, onHand: 6 }, { siteId: ids.site, variantId: ids.medium, onHand: 2 }] });

    expect((await call(posPath)).status).toBe(401);
    expect((await call(`/disabled${posPath}`, owner)).status).toBe(404);
    expect((await call(posPath, { ...cashier, permissions: [] })).status).toBe(403);
    expect(success(await call(posPath, outsider))).toMatchObject({ registers: [], sales: [], sites: [] });
    const fixturePin = { pin: "914603" };
    const setupPin = `${posPath}/pin/setup`;
    const unlock = `${posPath}/pin/unlock`;
    const secondDevice = { ...cashier, sessionFamily: randomUUID() };
    expect((await call(setupPin, { ...cashier, authTime: cashier.authTime - 360 }, fixturePin)).status).toBe(403);
    expect((await call(setupPin, cashier, { pin: "111111" })).status).toBe(400);
    expect((await call(`${posPath}/operations`, cashier, {})).status).toBe(423);
    for (const actor of [cashier, manager, owner, outsider])
      expect(success(await call(setupPin, actor, fixturePin))).toMatchObject({ configured: true, unlocked: true });
    expect(success(await call(`${posPath}/pin`, secondDevice))).toMatchObject({ configured: true, unlocked: false });
    expect((await call(setupPin, secondDevice, { pin: "918462" })).status).toBe(423);
    expect(success(await call(unlock, secondDevice, fixturePin)).unlocked).toBe(true);
    expect(success(await call(`${posPath}/pin`, cashier)).unlocked).toBe(false);
    const wrong = await Promise.all(Array.from({ length: 5 }, () => call(unlock, cashier, { pin: "925648" })));
    expect(wrong.map(row => row.status).sort()).toEqual([403, 403, 403, 403, 429]);
    expect((await call(unlock, secondDevice, fixturePin)).status).toBe(429);
    expect(success(await call(`${posPath}/pin`, secondDevice)).unlocked).toBe(false);
    const pinKey = `local-pos-pin:${ids.cashier}`;
    const settings = await db.setting.findUniqueOrThrow({ where: { key: pinKey } });
    expect(settings.encrypted).toBe(true);
    expect(String(settings.value)).not.toContain(fixturePin.pin);
    const persisted = middleware.vault.decrypt<{ blockedUntil: number }>(String(settings.value));
    expect(persisted.blockedUntil).toBeGreaterThan(Date.now());
    await db.setting.update({ where: { key: pinKey }, data: { value: middleware.vault.encrypt({ ...persisted, blockedUntil: Date.now() - 1 }) } });
    expect(success(await call(unlock, cashier, fixturePin)).unlocked).toBe(true);
    expect(success(await call(`${posPath}/pin/lock`, cashier, {})).unlocked).toBe(false);
    expect(success(await call(unlock, cashier, fixturePin)).unlocked).toBe(true);
    const setup = { action: "REGISTER", siteId: ids.site, code: "FRONT", name: "Front desk" };
    expect((await operate(setup)).status).toBe(403);
    const registerId: string = success(await operate(setup, manager)).id;
    const open = { action: "OPEN", registerId, openingMinor: 20_000 };
    expect((await operate(open, outsider)).status).toBe(404);
    const attempts = await Promise.all([operate(open), operate(open)]);
    expect(attempts.map(row => row.status).sort()).toEqual([200, 409]);
    const shiftId: string = success(attempts.find(row => row.status === 200)!).id;
    expect((await operate({ action: "REGISTER_STATUS", registerId, active: false }, manager)).status).toBe(409);
    expect(success(await call(`${posPath}/products?${new URLSearchParams({ shiftId, q: exactBarcode })}`, cashier))).toMatchObject([{ sku: exactSku, barcode: exactBarcode, available: 6 }]);
    expect((await call(`${posPath}/products?${new URLSearchParams({ shiftId, q: exactBarcode })}`, outsider)).status).toBe(404);
    expect(success(await call(`${posPath}/customer?${new URLSearchParams({ email: `${ids.customer}@example.test` })}`, cashier))).toEqual({
      id: ids.customer, name: "Synthetic POS fixture", email: `${ids.customer}@example.test`,
    });
    const cashOut = { action: "CASH_MOVE", shiftId, kind: "OUT", amountMinor: 4000, note: "Removed float" };
    success(await operate(cashOut));
    expect((await operate({ ...cashOut, amountMinor: 200_000 })).status).toBe(409);
    success(await operate({ ...cashOut, kind: "IN", amountMinor: 5000, note: "Added float" }));

    const basket = { shiftId, lines: [{ variantId: ids.small, quantity: 3 }], fulfilment: "TAKEAWAY", discountMinor: 0, customerId: ids.customer } as const;
    const checkout: PosBasket = { ...basket, lines: [...basket.lines] };
    const originalPrice = await quoted(checkout);
    const options = { siteId: ids.site, variantId: ids.small, enabled: true, priceMinor: 8500, stockFloor: 3, revision: 0 };
    const scopedManager = { ...manager, permissions: [...manager.permissions, "products:read", "products:update"] };
    expect((await call(merchandise, cashier, options)).status).toBe(403);
    expect((await call(merchandise, scopedManager, { ...options, siteId: fixturePrimaryId })).status).toBe(404);
    expect(success(await call(merchandise, scopedManager, options)).rule).toMatchObject({ priceMinor: 8500, stockFloor: 3, revision: 1 });
    const merch = success(await call(`${merchandise}?${new URLSearchParams({ siteId: ids.site })}`, scopedManager));
    expect(merch.items).toMatchObject([{ variantId: ids.small, retailMinor: 10000, physical: 6, policy: { priceMinor: 8500, stockFloor: 3 } }]);
    expect(success(await call(`${posPath}/products?${new URLSearchParams({ shiftId, q: exactBarcode })}`, cashier))).toMatchObject([{ unitMinor: 8500, available: 3 }]);
    expect((await quoted(checkout)).subtotalMinor).toBe(25500);
    expect((await call(`${posPath}/quote`, cashier, { ...checkout, lines: [{ variantId: ids.small, quantity: 4 }] })).status).toBe(409);
    expect((await operate({ action: "SALE", sale: { ...checkout, tender: "CASH", expectedMinor: originalPrice.totalMinor } })).status).toBe(409);
    expect((await call(merchandise, scopedManager, options)).status).toBe(409);
    const hidden = success(await call(merchandise, scopedManager, { ...options, revision: 1, enabled: false })).rule;
    expect(success(await call(`${posPath}/products?${new URLSearchParams({ shiftId, q: exactBarcode })}`, cashier))).toEqual([]);
    expect((await call(`${posPath}/quote`, cashier, checkout)).status).toBe(409);
    expect(await db.product.findFirst({ where: { id: ids.product, ...storefrontProductWhere() }, select: { id: true } })).toEqual({ id: ids.product });
    expect(await db.productVariant.findUnique({ where: { id: ids.small } })).toMatchObject({ price: new Prisma.Decimal(100), active: true });
    expect(await db.inventory.findUnique({ where: { variantId: ids.small } })).toMatchObject({ onHand: 5, reserved: 3 });
    expect(await stock(ids.small)).toBe(6);
    expect(success(await call(merchandise, scopedManager, { ...options, revision: hidden.revision, reset: true })).rule).toBeNull();
    expect((await call(`${posPath}/quote`, cashier, { ...checkout, discountMinor: 500 })).status).toBe(403);
    expect((await quoted({ ...checkout, discountMinor: 500 }, manager)).discountMinor).toBe(500);
    const price = await quoted(checkout);
    const command = { action: "SALE", sale: { ...checkout, tender: "CASH", expectedMinor: price.totalMinor } };
    expect((await operate({ ...command, sale: { ...command.sale, expectedMinor: price.totalMinor - 1 } })).status).toBe(409);
    const saleKey = randomUUID();
    const retries = await Promise.all([operate(command, cashier, saleKey), operate(command, cashier, saleKey)]);
    const placed = retries.map(success);
    expect(placed.map(row => row.replay).sort()).toEqual([false, true]);
    const { id: orderId, orderNumber } = placed[0];
    orders.push(orderId);
    expect(placed[1].id).toBe(orderId);
    expect(await stock(ids.small)).toBe(3);
    expect(await db.inventory.findUnique({ where: { variantId: ids.small } })).toMatchObject({ onHand: 5, reserved: 3 });
    const central = await standard.listAdminOrdersPage({ page: 1, pageSize: 10, search: orderNumber, channel: "POS" });
    expect(central.orders.map(order => order.id)).toEqual([orderId]);
    expect(central.views.get(orderId)).toEqual({ channel: "POS", payment: "PAID", fulfilment: "FULFILLED" });
    const saleDay = indiaCalendarDate(new Date());
    const performance = await readStorePerformance(db, { from: saleDay, to: saleDay, interval: "DAY" });
    expect(performance.ranks.channels).toEqual(expect.arrayContaining([expect.objectContaining({ name: "Point of sale" })]));
    expect(await db.payment.findFirst({ where: { orderId } })).toMatchObject({ provider: "local_pos", status: "CAPTURED", verifiedAt: expect.any(Date) });
    expect(await db.order.findUnique({ where: { id: orderId }, include: { history: true } })).toMatchObject({
      userId: ids.customer, status: "DELIVERED", history: expect.arrayContaining([expect.objectContaining({ source: "LOCAL_POS" })]),
    });
    expect((await lookup(orderNumber, outsider)).status).toBe(404);
    const firstItem: string = success(await lookup(orderNumber)).items[0].id;
    await expect(standard.transitionOrder(orderId, "DELIVERED", "RETURN_REQUESTED", owner.sub)).rejects.toMatchObject({ code: "POS_ORDER_WORKSPACE" });
    await expect(standard.beginRefund(orderId, 1, randomUUID(), "Test duplicate refund path", owner.sub)).rejects.toMatchObject({ code: "POS_ORDER_WORKSPACE" });
    await expect(standard.createReturnRequest({ source: "CUSTOMER", id: ids.customer }, {
      orderId, reason: "Test duplicate return path", items: [{ variantId: ids.small, quantity: 1 }],
    })).rejects.toMatchObject({ code: "POS_ORDER_WORKSPACE" });
    const pending = { action: "REQUEST_RETURN", orderId, itemId: firstItem, kind: "REFUND", quantity: 1, restock: true, reason: "Inspected return" };
    const refundId: string = success(await operate(pending)).id;
    expect((await operate(pending)).status).toBe(409);
    const approve = { action: "DECIDE_RETURN", returnId: refundId, shiftId, decision: "APPLY" };
    expect((await operate(approve)).status).toBe(403);
    expect((await operate(approve, { ...cashier, permissions: manager.permissions })).json.error.code).toBe("POS_INDEPENDENT_REVIEW");
    success(await operate(approve, manager));
    expect(await db.refund.count({ where: { payment: { orderId }, status: "SUCCEEDED" } })).toBe(1);
    expect(await stock(ids.small)).toBe(4);
    const exchangeId = success(await operate({ ...pending, kind: "EXCHANGE", replacementId: ids.medium, reason: "Smaller size exchanged" })).id;
    const replacementRule = { ...options, variantId: ids.medium, priceMinor: 10000, stockFloor: 2 };
    let replacementPolicy = success(await call(merchandise, scopedManager, replacementRule)).rule;
    expect((await operate({ ...approve, returnId: exchangeId }, manager)).status).toBe(409);
    expect(await stock(ids.medium)).toBe(2);
    replacementPolicy = success(await call(merchandise, scopedManager, { ...replacementRule, revision: replacementPolicy.revision, stockFloor: 1 })).rule;
    success(await operate({ ...approve, returnId: exchangeId }, manager));
    expect(success(await call(merchandise, scopedManager, { ...replacementRule, revision: replacementPolicy.revision, reset: true })).rule).toBeNull();
    expect(await stock(ids.medium)).toBe(1);
    expect(await stock(ids.small)).toBe(5);
    expect((await lookup(orderNumber)).json.data.items[0]).toMatchObject({ returned: 2, available: 1 });

    const contact = { name: "Fixture shopper", phone: "+919000000000" };
    const purchase = async (partial: Partial<PosBasket>, tender: "CARD" | "UPI") => {
      const next: PosBasket = { ...checkout, lines: [{ variantId: ids.small, quantity: 1 }], ...partial };
      const quote = await quoted(next);
      const sale = success(await operate({ action: "SALE", sale: { ...next, tender, expectedMinor: quote.totalMinor } }));
      orders.push(sale.id);
      return { ...sale, quote };
    };
    const pickup = await purchase({ fulfilment: "PICKUP", contact }, "CARD");
    expect(success(await lookup(pickup.orderNumber))).toMatchObject({ status: "PENDING", tender: "CARD", customer: { name: contact.name, address: "Synthetic location" } });
    const step = { action: "HANDOVER", orderId: pickup.id, step: "READY", revision: 0 };
    success(await operate(step));
    expect((await operate(step)).status).toBe(409);
    success(await operate({ ...step, step: "COLLECTED", revision: 1 }));
    expect((await db.order.findUnique({ where: { id: pickup.id } }))?.status).toBe("DELIVERED");
    const address = { line1: "Synthetic delivery street", city: "Hyderabad", state: "Telangana", postalCode: "500001" };
    expect((await call(`${posPath}/quote`, cashier, { ...checkout, fulfilment: "LOCAL_DELIVERY", contact, address: { ...address, postalCode: "600001" } })).status).toBe(422);
    const delivered = await purchase({ fulfilment: "LOCAL_DELIVERY", contact, address }, "UPI");
    expect(delivered.quote.deliveryMinor).toBe(4500);
    success(await operate({ ...step, orderId: delivered.id, step: "DISPATCHED" }));
    success(await operate({ ...step, orderId: delivered.id, step: "DELIVERED", revision: 1 }));

    const receipt = await fetch(`${url}${posPath}/sales/${orderId}/receipt`, { headers: { authorization: `Bearer ${signAccessToken(cashier, secret)}` } });
    expect(receipt.status).toBe(200);
    expect(receipt.headers.get("cache-control")).toBe("private, no-store");
    expect(Buffer.from(await receipt.arrayBuffer()).subarray(0, 5).toString()).toBe("%PDF-");
    const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
    const report = `${posPath}/report?from=${day}&through=${day}`;
    expect((await call(report, cashier)).status).toBe(403);
    expect(success(await call(report, manager)).rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ tender: "CARD", sales: 1 }), expect.objectContaining({ tender: "UPI", sales: 1 }),
      expect.objectContaining({ tender: "CASH", site: siteCode, sales: 1, refunds: 1, exchanges: 1 }),
    ]));
    const workspace = success(await call(posPath, cashier));
    const shift = workspace.registers.find((row: { id: string }) => row.id === registerId).shift;
    expect(BigInt(shift.expectedMinor)).toBe(21_000n + BigInt(price.totalMinor) - BigInt(Math.floor(price.totalMinor / 3)));
    success(await operate({ action: "CLOSE", shiftId, closingMinor: Number(shift.expectedMinor) - 7 }));
    expect(success(await call(posPath, cashier)).recentShifts[0]).toMatchObject({ id: shiftId, differenceMinor: "-7" });
    expect((await operate(cashOut)).status).toBe(409);
    const reopened = success(await operate({ ...open, openingMinor: 5000 })).id as string;
    let removed: () => void = () => undefined;
    let release: () => void = () => undefined;
    const removalStaged = new Promise<void>(resolve => { removed = resolve; });
    const removalGate = new Promise<void>(resolve => { release = resolve; });
    const revoke = db.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM WarehouseSite WHERE id = ${ids.site} FOR UPDATE`;
      await tx.warehouseAssignment.delete({ where: { siteId_userId: { siteId: ids.site, userId: ids.cashier } } });
      removed();
      await removalGate;
    });
    await Promise.race([removalStaged, revoke]);
    const pendingSale = operate({ ...cashOut, shiftId: reopened });
    try { await delay(30); } finally { release(); }
    await revoke;
    expect((await pendingSale).status).toBe(404);
    expect(await db.localPosCashMovement.count({ where: { shiftId: reopened } })).toBe(0);
    expect((await lookup(orderNumber)).status).toBe(404);


    const primary = { id: fixturePrimaryId };
    const primaryRegister = success(await operate({ ...setup, siteId: primary.id, code: "TEST-" + ids.owner.slice(0, 8) }, owner)).id as string;
    const primaryShift = success(await operate({ ...open, registerId: primaryRegister }, owner)).id as string;
    const primaryCart = { ...checkout, customerId: undefined, shiftId: primaryShift, lines: [{ variantId: ids.small, quantity: 2 }] };
    const saleRule = { ...options, siteId: primary.id, stockFloor: 1, priceMinor: 9000 };
    const primaryRule = success(await call(merchandise, owner, saleRule)).rule;
    expect((await call(`${posPath}/quote`, owner, primaryCart)).status).toBe(409);
    const discounted = { ...primaryCart, lines: [{ variantId: ids.small, quantity: 1 }] };
    const discountQuote = await quoted(discounted, owner);
    expect(discountQuote.items).toMatchObject([{ unitMinor: 9000 }]);
    const discountCommand = { ...command, sale: { ...discounted, tender: "CARD", expectedMinor: discountQuote.totalMinor } };
    const discountedSale = success(await operate(discountCommand, owner));
    orders.push(discountedSale.id);
    expect(await db.orderItem.findFirst({ where: { orderId: discountedSale.id } })).toMatchObject({ unitPrice: new Prisma.Decimal(90) });
    expect(await db.inventory.findUnique({ where: { variantId: ids.small } })).toMatchObject({ onHand: 4, reserved: 3 });
    expect((await operate(discountCommand, owner)).status).toBe(409);
    expect(success(await call(merchandise, owner, { ...saleRule, revision: primaryRule.revision, reset: true })).rule).toBeNull();
    primaryCart.lines[0]!.quantity = 1;
    const primaryPrice = await quoted(primaryCart, owner);
    const sell = { ...command, sale: { ...primaryCart, tender: "CARD", expectedMinor: primaryPrice.totalMinor } };
    const compete = await Promise.all([operate(sell, owner), operate(sell, owner)]);
    for (const outcome of compete) if (outcome.status === 200) orders.push(outcome.json.data.id);
    expect(compete.map(row => row.status).sort()).toEqual([200, 409]);
    expect(await db.inventory.findUnique({ where: { variantId: ids.small } })).toMatchObject({ onHand: 3, reserved: 3 });
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
    await db.localPosReturn.deleteMany({ where: { orderId: { in: orders } } });
    await db.localPosSale.deleteMany({ where: { orderId: { in: orders } } });
    const registers = await db.localPosRegister.findMany({ where: { OR: [{ siteId: ids.site }, { code: "TEST-" + ids.owner.slice(0, 8).toUpperCase() }] }, select: { id: true } });
    const registerIds = registers.map(row => row.id);
    await db.localPosCashMovement.deleteMany({ where: { shift: { registerId: { in: registerIds } } } });
    await db.localPosShift.deleteMany({ where: { registerId: { in: registerIds } } });
    await db.localPosRegister.deleteMany({ where: { id: { in: registerIds } } });
    await db.localPosOperation.deleteMany({ where: { userId: { in: accountIds } } });
    await db.auditLog.deleteMany({ where: { userId: { in: accountIds } } });
    await db.refund.deleteMany({ where: { payment: { orderId: { in: orders } } } });
    await db.payment.deleteMany({ where: { orderId: { in: orders } } });
    await db.order.deleteMany({ where: { id: { in: orders } } });
    await db.warehouseMovement.deleteMany({ where: { variantId: { in: [ids.small, ids.medium] } } });
    await db.warehouseStock.deleteMany({ where: { siteId: ids.site } });
    await db.warehouseSite.deleteMany({ where: { id: ids.site } });
    await db.inventoryMovement.deleteMany({ where: { inventory: { variantId: ids.small } } });
    await db.inventory.deleteMany({ where: { variantId: ids.small } });
    await db.productVariant.deleteMany({ where: { productId: ids.product } });
    await db.product.deleteMany({ where: { id: ids.product } });
    await db.category.deleteMany({ where: { id: ids.category } });
    await db.setting.deleteMany({ where: { key: { in: accountIds.map(id => `local-pos-pin:${id}`) } } });
    await db.setting.deleteMany({ where: { key: `local-pos-merchandise:${ids.site}` } });
    await db.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM WarehouseSite WHERE id = ${fixturePrimaryId} FOR UPDATE`;
      const row = await tx.setting.findUnique({ where: { key: primaryMerchandiseKey }, select: { value: true } });
      const state = row?.value as { revision: number; rules: { variantId: string }[] } | null;
      if (!state) return;
      const rules = state.rules.filter(rule => rule.variantId !== ids.small);
      if (!hadPrimaryMerchandise && !rules.length && state.revision <= 2) await tx.setting.delete({ where: { key: primaryMerchandiseKey } });
      else if (rules.length !== state.rules.length) await tx.setting.update({ where: { key: primaryMerchandiseKey }, data: { value: { ...state, rules } } });
    }, { isolationLevel: "ReadCommitted" });
    await db.user.deleteMany({ where: { id: { in: accountIds } } });
    await db.$disconnect();
  }
}, 45_000);
