import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import sharp from "sharp";
import { afterAll, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import type { AppConfig } from "../src/config.js";
import { PrismaPersistence } from "../src/persistence.js";
import { AppError } from "../src/errors.js";
import { signAccessToken } from "../src/security.js";
import { staffCsvColumns, staffPresets } from "../src/local-staff-contract.js";
import { acceptLocalStaffGoogle } from "../src/local-staff.js";
import { warehousePath } from "../src/warehouse-contract.js";
import { staffPeerAllowed, staffCidrs } from "../src/local-staff-network.js";
import { localStaffSessionExpiry } from "../src/local-staff-session.js";
import { calendarDay } from "../src/local-staff-tasks.js";

const identity = vi.hoisted(() => {
  const prior = process.env.STORE_ADMIN_EMAIL;
  const owner = `staff-owner-${Math.random().toString(16).slice(2)}@gmail.com`;
  process.env.STORE_ADMIN_EMAIL = owner;
  return { prior, owner };
});
afterAll(() => {
  if (identity.prior === undefined) delete process.env.STORE_ADMIN_EMAIL;
  else process.env.STORE_ADMIN_EMAIL = identity.prior;
});

const project = "staff-fixture-local", tagged = randomUUID().slice(0, 12);
const financeEmail = `staff-money-${tagged}@example.test`, otherEmail = `staff-warehouse-${tagged}@example.test`;
const config: AppConfig = {
  NODE_ENV: "test", PORT: 0, DATABASE_URL: process.env.DATABASE_URL || "mysql://unused", USE_DATABASE: true,
  JWT_SECRET: "synthetic-staff-local-access-signing-fixture-key", JWT_REFRESH_SECRET: "synthetic-staff-local-refresh-signing-fixture-key",
  INTEGRATION_ENCRYPTION_KEY: "synthetic-staff-local-vault-signing-fixture-key", CORS_ORIGINS: "http://localhost:5190,https://store.example.test",
  TRUST_PROXY: "", UPLOAD_DIR: "uploads", PUBLIC_UPLOAD_BASE_URL: "http://localhost:4020/uploads",
  LOCAL_STAFF_ACCESS: "true", FIREBASE_PROJECT_ID: project, FIREBASE_API_KEY: "AIzaFixtureVerificationOnlyLocal123456",
  FIREBASE_AUTH_DOMAIN: `${project}.firebaseapp.com`, MOBILE_OTP_ENABLED: "false",
};
const importedEmails = [`invite-a-${tagged}@example.test`, `invite-b-${tagged}@example.test`, `invite-c-${tagged}@example.test`, `invite-d-${tagged}@example.test`];
const cashierEmail = `staff-cashier-${tagged}@example.test`;
const creds: Record<string, { email: string; sub: string }> = {
  ["a".repeat(120)]: { email: financeEmail, sub: `fixture-finance-${tagged}` },
  ["b".repeat(120)]: { email: otherEmail, sub: `fixture-other-${tagged}` },
  ["e".repeat(120)]: { email: cashierEmail, sub: `fixture-cashier-${tagged}` },
  ["c".repeat(120)]: { email: financeEmail, sub: `fixture-wrong-subject-${tagged}` },
};
const googleVerifier = async (credential: string, audience: string) => {
  const id = creds[credential];
  if (!id) throw new AppError(401, "INVALID_GOOGLE_TOKEN", "Fixture identity could not be verified");
  const auth_time = Math.floor(Date.now() / 1000);
  return { ...id, name: "Synthetic Google identity", iss: `https://securetoken.google.com/${audience}`, aud: audience, auth_time, exp: auth_time + 120, email_verified: true };
};

it("keeps predefined role permissions distinct and excludes wildcard escalation", () => {
  expect(staffPresets["Warehouse Staff"]).toEqual(["warehouse:read", "warehouse:update"]);
  expect(staffPresets["Analyst"]).toEqual(["analytics:read", "analytics:export"]);
  expect(staffPresets["Finance Staff"]).toContain("orders:refund");
  expect(staffPresets["Order Manager"]).not.toContain("orders:refund");
  expect(staffPresets["POS Cashier"]).toEqual(["pos:read", "pos:sell", "pos:customer", "orders:assigned"]);
  expect(staffPresets["Assigned Customer Support"]).toEqual(["customers:assigned", "returns:assigned", "orders:assigned"]);
  expect(Object.keys(staffPresets)).toHaveLength(15);
  expect(Object.values(staffPresets).every(permissions => !(permissions as readonly string[]).includes("*"))).toBe(true);
});

it("enforces exact dual-stack peer CIDRs and an absolute staff session limit", () => {
  expect(staffPeerAllowed(["127.0.0.0/24"], "::ffff:127.0.0.1")).toBe(true);
  expect(staffPeerAllowed(["::1"], "::1")).toBe(true);
  expect(staffPeerAllowed(["127.0.0.2"], "127.0.0.1")).toBe(false);
  expect(staffPeerAllowed(["127.0.0.1"])).toBe(false);
  expect(staffCidrs.safeParse(["0.0.0.0/0"]).success).toBe(false);
  expect(staffCidrs.safeParse(["::/0"]).success).toBe(false);
  const now = 1_800_000_000_000;
  expect(localStaffSessionExpiry(now / 1000, now)).toBe(now + 30 * 60_000);
  expect(localStaffSessionExpiry((now - 12 * 60 * 60 * 1000 + 10_000) / 1000, now)).toBe(now + 10_000);
  expect(localStaffSessionExpiry(undefined, now)).toBe(now);
});

describe.skipIf(process.env.RUN_DB_TESTS !== "1")("local staff invitations", () => {
  it("tests invites, distinct verified sign-in, scope restrictions, profile history, logout, revocation and owner-only lifecycle", async () => {
    const persistence = new PrismaPersistence(), { db } = persistence;
    const ownerId = randomUUID(), customer = randomUUID(), roleId = randomUUID(), orderId = randomUUID(), hiddenOrder = randomUUID();
    const returnFixtures = { allowed: randomUUID(), hidden: randomUUID(), racing: randomUUID(), raceOrder: randomUUID() };
    const site = { assigned: randomUUID(), other: randomUUID() };
    const catalog = { category: randomUUID(), product: randomUUID(), variant: randomUUID(), sku: `TASK-FIX-${tagged}` };
    const fixtureEmail = `staff-customer-${tagged}@example.test`;
    const users = [ownerId, customer];
    const previews: string[] = [];
    let server: ReturnType<Awaited<ReturnType<typeof createApp>>["app"]["listen"]> | undefined;
    let disabledServer: typeof server;
    let staleOwner = "";
    try {
      await db.user.createMany({ data: [
        { id: ownerId, role: "ADMIN", name: "Synthetic store owner", email: identity.owner },
        { id: customer, role: "CUSTOMER", name: "Synthetic customer", email: fixtureEmail },
      ] });
      const wildcard = await db.permission.upsert({ where: { key: "*" }, update: {}, create: { key: "*" } });
      await db.role.create({ data: { id: roleId, name: `Staff fixture owner ${tagged}`, assignments: { create: { userId: ownerId } }, permissions: { create: { permissionId: wildcard.id } } } });
      const now = Math.floor(Date.now() / 1000);
      const owner = signAccessToken({ sub: ownerId, role: "ADMIN", permissions: ["*"], authTime: now }, config.JWT_SECRET);
      staleOwner = signAccessToken({ sub: ownerId, role: "ADMIN", permissions: ["*"], authTime: now - 900 }, config.JWT_SECRET);
      const shopper = signAccessToken({ sub: customer, role: "CUSTOMER", permissions: ["*"] }, config.JWT_SECRET);
      const local = await createApp({ config, persistence, googleVerifier });
      server = local.app.listen(0, "127.0.0.1");
      await once(server, "listening");
      const disabled = await createApp({ config: { ...config, LOCAL_STAFF_ACCESS: "false" }, persistence, googleVerifier });
      disabledServer = disabled.app.listen(0, "127.0.0.1");
      await once(disabledServer, "listening");
      async function call(path: string, method = "GET", token?: string, body?: unknown, options: { cookie?: string; origin?: string; disabled?: boolean; key?: string; forwarded?: string } = {}) {
        const host = (options.disabled ? disabledServer : server)!.address() as { port: number };
        const result = await fetch(`http://127.0.0.1:${host.port}/api/v1${path}`, {
          method, headers: {
            "content-type": "application/json", ...(options.origin && { origin: options.origin }),
            ...(token && { authorization: `Bearer ${token}` }), ...(options.cookie && { cookie: options.cookie }),
            ...(options.key && { "Idempotency-Key": options.key }), ...(options.forwarded && { "x-forwarded-for": options.forwarded, "x-real-ip": options.forwarded }),
          }, ...(body !== undefined && { body: JSON.stringify(body) }),
        });
        return { status: result.status, body: await result.json(), cookie: result.headers.get("set-cookie")?.split(";")[0] };
      }
      const directory = "/admin/staff/directory";
      const fields = { displayName: "Local Finance Fixture", department: "Finance", designation: "Reviewer", phone: "+919876543210", confirmed: true };
      expect((await call(directory)).status).toBe(401);
      expect((await call(directory, "GET", shopper)).status).toBe(403);
      expect((await call(directory, "GET", owner, undefined, { origin: "https://store.example.test" })).status).toBe(404);
      expect((await call(directory, "GET", owner, undefined, { disabled: true })).status).toBe(404);
      expect((await call("/admin/staff/roles", "POST", owner, { name: "Wildcard", permissions: ["*"], confirmed: true })).status).toBe(400);
      expect((await call(directory, "POST", staleOwner, { ...fields, email: financeEmail, role: { preset: "Finance Staff" } })).body.error.code).toBe("REAUTHENTICATION_REQUIRED");
      expect((await call(directory, "POST", owner, { ...fields, email: identity.owner, role: { preset: "Finance Staff" } })).status).toBe(422);
      expect((await call(directory, "POST", owner, { ...fields, email: fixtureEmail, role: { preset: "Finance Staff" } })).status).toBe(409);

      const csv = (...addresses: string[]) => staffCsvColumns.join(",") + "\r\n" + addresses.map(email =>
        `${email},"Synthetic, staff",Operations,Reviewer,,POS Cashier,${new Date(Date.now() + 3_600_000).toISOString()},127.0.0.0/24,true`).join("\r\n");
      const batch = csv(importedEmails[0]!, importedEmails[1]!);
      const previewPath = "/admin/staff/import/preview", applyPath = "/admin/staff/import/apply";
      expect((await call(previewPath, "POST", staleOwner, { csv: batch })).status).toBe(401);
      expect((await call(previewPath, "POST", owner, { csv: batch }, { disabled: true })).status).toBe(404);
      const bad = await call(previewPath, "POST", owner, { csv: csv(identity.owner, importedEmails[0]!, importedEmails[0]!) });
      expect(bad.body.data).toMatchObject({ previewId: null, issues: [expect.objectContaining({ row: 2 }), expect.objectContaining({ row: 4 })] });
      const preview = await call(previewPath, "POST", owner, { csv: batch });
      expect(preview.status, JSON.stringify(preview.body)).toBe(200);
      expect(preview.body.data.rows).toHaveLength(2);
      expect(await db.localStaffMember.count({ where: { email: { in: importedEmails } } })).toBe(0);
      const previewId: string = preview.body.data.previewId;
      previews.push(previewId);
      expect((await call(applyPath, "POST", owner, { csv: batch + "\r\n", previewId, confirmed: true })).status).toBe(409);
      const applied = await Promise.all(Array.from({ length: 2 }, () => call(applyPath, "POST", owner, { csv: batch, previewId, confirmed: true })));
      expect(applied.map(row => row.status).sort(), JSON.stringify(applied)).toEqual([200, 201]);
      expect(applied[0]!.body.data.invitationIds).toEqual(applied[1]!.body.data.invitationIds);
      expect(await db.localStaffMember.count({ where: { email: { in: importedEmails }, status: "INVITED", requirePasskey: true } })).toBe(2);
      const staleBatch = csv(importedEmails[2]!, importedEmails[3]!);
      const candidate = await call(previewPath, "POST", owner, { csv: staleBatch });
      expect(candidate.status).toBe(200);
      const stalePreview: string = candidate.body.data.previewId;
      previews.push(stalePreview);
      expect((await call(directory, "POST", owner, { ...fields, email: importedEmails[3]!, role: { preset: "POS Cashier" } })).status).toBe(201);
      expect((await call(applyPath, "POST", owner, { csv: staleBatch, previewId: stalePreview, confirmed: true })).body.error.code).toBe("STAFF_IMPORT_CHANGED");
      expect(await db.localStaffMember.count({ where: { email: importedEmails[2]! } })).toBe(0);

      const invite = await call(directory, "POST", owner, { ...fields, email: financeEmail, role: { preset: "Finance Staff" } });
      expect(invite.status, JSON.stringify(invite.body)).toBe(201);
      expect(invite.body.data.status).toBe("INVITED");
      const customKeys = ["customers:assigned", "orders:read", "orders:refund", "returns:assigned", "warehouse:read", "warehouse:update", "workflow:approve"];
      const role = await call("/admin/staff/roles", "POST", owner, { name: `Reference reader ${tagged}`, permissions: customKeys, confirmed: true });
      expect(role.status, JSON.stringify(role.body)).toBe(201);
      const other = await call(directory, "POST", owner, { ...fields, email: otherEmail, role: { id: role.body.data.id }, displayName: "Other Staff Fixture" });
      expect(other.status).toBe(201);

      const auth = "/auth/google", financeLogin = await call(auth, "POST", undefined, { credential: "a".repeat(120) });
      expect(financeLogin.status, JSON.stringify(financeLogin.body)).toBe(200);
      expect(financeLogin.body.data.user.role).toBe("STAFF");
      const staffId = financeLogin.body.data.user.id; users.push(staffId);
      const staffToken = financeLogin.body.data.accessToken;
      const otherLogin = await call(auth, "POST", undefined, { credential: "b".repeat(120) });
      expect(otherLogin.status).toBe(200);
      const otherId = otherLogin.body.data.user.id, otherToken = otherLogin.body.data.accessToken; users.push(otherId);
      expect((await call(auth, "POST", undefined, { credential: "c".repeat(120) })).status).toBe(403);
      expect((await call(auth, "POST", undefined, { credential: "a".repeat(120) }, { disabled: true })).status).toBe(403);
      const fake = signAccessToken({ sub: staffId, role: "STAFF", permissions: ["*"], authVersion: 1, authTime: now }, config.JWT_SECRET);
      expect((await call("/auth/me", "GET", fake)).status).toBe(401);
      expect((await call("/auth/me", "GET", staffToken, undefined, { disabled: true })).status).toBe(401);
      const initial = await db.localStaffMember.findUniqueOrThrow({ where: { email: financeEmail }, select: { expiresAt: true, allowedCidrs: true } });
      expect(initial).toEqual({ expiresAt: null, allowedCidrs: null });
      const family = await db.session.findFirstOrThrow({ where: { userId: staffId, revokedAt: null }, select: { id: true, expiresAt: true } });
      expect(family.expiresAt.getTime() - Date.now()).toBeLessThanOrEqual(30 * 60_000);
      await db.session.update({ where: { id: family.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
      expect((await call("/auth/me", "GET", staffToken)).status).toBe(401);
      expect((await call("/auth/refresh", "POST", undefined, undefined, { cookie: financeLogin.cookie })).status).toBe(401);
      await db.session.update({ where: { id: family.id }, data: { expiresAt: family.expiresAt } });
      const finance = await call("/staff/me", "GET", staffToken);
      expect(finance.body.data.permissions).toContain("orders:refund");
      expect(finance.body.data.permissions).not.toContain("*");
      expect((await call("/staff/me", "GET", otherToken)).body.data.permissions.sort()).toEqual(customKeys);
      expect((await call("/admin/payments", "GET", staffToken)).status).toBe(200);
      expect((await call("/admin/payments", "GET", otherToken)).status).toBe(403);
      expect((await call("/admin/customers", "GET", staffToken)).status).toBe(403);
      expect((await call("/admin/products", "GET", staffToken)).status).toBe(403);
      expect((await call(directory, "GET", staffToken)).status).toBe(403);

      const due = calendarDay();
      const task = await call(`${directory}/${invite.body.data.id}/tasks`, "POST", owner, { title: "Confirm report evidence", dueOn: due });
      expect(task.status, JSON.stringify(task.body)).toBe(201);
      const taskPath = `/staff/tasks/${task.body.data.id}`;
      expect((await call("/staff/tasks", "GET", staffToken)).body.data.pending).toEqual([expect.objectContaining({ dueOn: due, title: "Confirm report evidence" })]);
      expect((await call("/staff/tasks", "GET", otherToken)).body.data.pending).toEqual([]);
      expect((await call(taskPath, "PATCH", otherToken)).status).toBe(404);
      expect((await call(taskPath, "PATCH", staffToken)).status).toBe(200);
      expect((await call(taskPath, "PATCH", staffToken)).status).toBe(200);
      expect((await call("/staff/tasks", "GET", staffToken)).body.data.completed).toHaveLength(1);

      await db.product.create({ data: { id: catalog.product, status: "ACTIVE", slug: `staff-fixture-${tagged}`, name: "Synthetic assigned blouse", description: "Local staff fixture",
        category: { create: { id: catalog.category, name: "Staff test fixture", slug: `staff-fixture-${tagged}` } },
        variants: { create: { id: catalog.variant, sku: catalog.sku, title: "Small", price: 100, mrp: 100, weightGrams: 60, attributes: {}, inventory: { create: { onHand: 3, reserved: 0 } } } },
      } });
      await db.warehouseSite.createMany({ data: [
        { id: site.assigned, label: "Staff fixture store", code: `STAFF-${tagged}`, kind: "STORE", address: "Synthetic store fixture" },
        { id: site.other, label: "Other fixture store", code: `OTHER-${tagged}`, kind: "STORE", address: "Synthetic store fixture" },
      ] });
      await db.warehouseStock.createMany({ data: [
        { siteId: site.assigned, variantId: catalog.variant, onHand: 4 }, { siteId: site.other, variantId: catalog.variant, onHand: 3 },
      ] });
      const locationPath = `${directory}/${other.body.data.id}/locations`;
      const warehouseRoute = warehousePath.slice("/api/v1".length);
      expect((await call(locationPath, "PATCH", staleOwner, { siteId: site.assigned, enabled: true })).status).toBe(401);
      expect((await call(locationPath, "PATCH", otherToken, { siteId: site.assigned, enabled: true })).status).toBe(403);
      expect((await call("/staff/locations", "GET", otherToken)).body.data).toEqual([]);
      const grantLocation = await call(locationPath, "PATCH", owner, { siteId: site.assigned, enabled: true });
      expect(grantLocation.status, JSON.stringify(grantLocation.body)).toBe(200);
      expect(grantLocation.body.data.assigned).toEqual([expect.objectContaining({ id: site.assigned })]);
      const visibleStock = await call(`${warehouseRoute}?siteId=${site.assigned}&search=${catalog.sku}`, "GET", otherToken);
      expect(visibleStock.status, JSON.stringify(visibleStock.body)).toBe(200);
      expect(visibleStock.body.data.stock).toEqual([expect.objectContaining({ available: 4, onHand: 4 })]);
      expect((await call(`${warehouseRoute}?siteId=${site.other}&search=${catalog.sku}`, "GET", otherToken)).status).toBe(404);
      const adjust = (siteId: string) => call(`${warehouseRoute}/actions`, "POST", otherToken, { requestKey: randomUUID(), action: "ADJUST",
        siteId, variantId: catalog.variant, kind: "DAMAGED", quantity: 1, note: "Local location permission fixture" });
      expect((await adjust(site.other)).status).toBe(404);
      expect((await adjust(site.assigned)).status).toBe(201);
      expect((await call(locationPath, "PATCH", owner, { siteId: site.assigned, enabled: false })).status).toBe(200);
      expect((await call("/staff/locations", "GET", otherToken)).body.data).toEqual([]);
      expect((await adjust(site.assigned)).status).toBe(404);
      expect(await db.warehouseStock.findUnique({ where: { siteId_variantId: { siteId: site.other, variantId: catalog.variant } } })).toMatchObject({ onHand: 3 });

      await db.order.create({ data: { id: orderId, number: `STAFF-${tagged}`, userId: customer, idempotencyKey: orderId, status: "PAID", currency: "INR",
        subtotal: 100, tax: 0, shipping: 0, total: 100, addressSnapshot: { contact: { email: fixtureEmail } },
        items: { create: { variantId: catalog.variant, name: "Synthetic assigned blouse", sku: catalog.sku, attributes: {}, unitPrice: 100, quantity: 1, tax: 0 } },
        payments: { create: { provider: "cashfree", status: "CAPTURED", amount: 100,
          currency: "INR", externalId: orderId, idempotencyKey: orderId, gatewayTransactionId: orderId, verifiedAt: new Date() } },
      } });
      await db.order.create({ data: { id: hiddenOrder, number: `UNASSIGNED-${tagged}`, userId: customer, idempotencyKey: hiddenOrder,
        status: "DELIVERED", currency: "INR", subtotal: 100, tax: 0, shipping: 0, total: 100, addressSnapshot: {} } });
      const assignmentPath = `${directory}/${other.body.data.id}/tasks`;
      const linked = await call(assignmentPath, "POST", owner, { title: "Inspect assigned order", dueOn: due, orderNumber: `STAFF-${tagged}` });
      expect(linked.status, JSON.stringify(linked.body)).toBe(201);
      const assigned = "/staff/assigned-orders";
      const cashierInvite = await call(directory, "POST", owner, { ...fields, email: cashierEmail, role: { preset: "POS Cashier" }, displayName: "Cashier Fixture" });
      expect(cashierInvite.status).toBe(201);
      const cashierLogin = await call(auth, "POST", undefined, { credential: "e".repeat(120) });
      expect(cashierLogin.status).toBe(200);
      users.push(cashierLogin.body.data.user.id);
      const cashierToken = cashierLogin.body.data.accessToken;
      const cashierTask = await call(`${directory}/${cashierInvite.body.data.id}/tasks`, "POST", owner, { title: "Verify assigned sale", dueOn: due, orderNumber: `STAFF-${tagged}` });
      expect(cashierTask.status).toBe(201);
      expect((await call(assigned, "GET", cashierToken)).body.data.orders).toEqual([expect.objectContaining({ id: orderId, customer: null })]);
      expect((await call(`/admin/orders/${orderId}`, "GET", cashierToken)).status).toBe(403);
      const linkedCustomer = `/staff/assigned-customer?customerId=${customer}`;
      expect((await call(assigned, "GET", shopper)).status).toBe(403);
      expect((await call(assigned, "GET", staffToken)).body.data.orders).toHaveLength(0);
      const list = await call(assigned, "GET", otherToken);
      expect(list.status, JSON.stringify(list.body)).toBe(200);
      expect(list.body.data.orders).toEqual([expect.objectContaining({ id: orderId, customer: { id: customer, name: "Synthetic customer" }, status: "PAID" })]);
      expect((await call(`${assigned}?search=${tagged}&status=PAID`, "GET", otherToken)).body.data.count).toBe(1);
      expect((await call(`${assigned}?search=${catalog.sku}`, "GET", otherToken)).body.data.count).toBe(1);
      const overview = await call("/staff/assignment-overview", "GET", otherToken);
      expect(overview.body.data).toEqual({ customerCount: 1, customers: [{ id: customer, name: "Synthetic customer" }], productCount: 1,
        products: [{ id: catalog.variant, sku: catalog.sku, name: "Synthetic assigned blouse", title: "Small" }] });
      expect((await call("/staff/assignment-overview", "GET", staffToken)).body.data).toEqual({ customerCount: null, customers: [], productCount: 0, products: [] });
      expect((await call(`${assigned}?status=DELIVERED`, "GET", otherToken)).body.data.count).toBe(0);
      expect((await call(`${assigned}?search=UNASSIGNED`, "GET", otherToken)).body.data.count).toBe(0);
      const linkedProfile = await call(linkedCustomer, "GET", otherToken);
      expect(linkedProfile.status, JSON.stringify(linkedProfile.body)).toBe(200);
      expect(linkedProfile.body.data).toMatchObject({ id: customer, email: fixtureEmail, orders: [{ id: orderId, status: "PAID" }] });
      expect((await call(linkedCustomer, "GET", staffToken)).status).toBe(403);
      const performance = `/staff/performance?from=${due}&through=${due}`;
      expect((await call(performance, "GET", otherToken)).body.data).toMatchObject({ assigned: 1, completed: 0, pending: 1, onTime: 0 });
      expect((await call(performance, "GET", staffToken)).body.data).toMatchObject({ assigned: 1, completed: 1, pending: 0, onTime: 1 });
      expect((await call(`/staff/tasks/${linked.body.data.id}`, "PATCH", otherToken)).status).toBe(200);
      expect((await call(performance, "GET", otherToken)).body.data).toMatchObject({ assigned: 1, completed: 1, pending: 0, onTime: 1, late: 0 });

      const requestPath = `/admin/orders/${orderId}/approvals`;
      const approval = await call(requestPath, "POST", staffToken, { type: "REFUND", reason: "Synthetic refund review", amountMinor: 3500 }, { key: randomUUID() });
      expect(approval.status, JSON.stringify(approval.body)).toBe(201);
      const sourceLine = await db.orderItem.findFirstOrThrow({ where: { orderId }, select: { id: true } });
      await db.order.update({ where: { id: orderId }, data: { status: "RETURN_REQUESTED" } });
      await db.returnRequest.create({ data: { id: returnFixtures.allowed, orderId, reason: "Same item replacement fixture", userId: customer,
        items: { create: { orderItemId: sourceLine.id, quantity: 1 } },
        exchange: { create: { replacementVariantId: catalog.variant, replacementName: "Synthetic assigned blouse", replacementSku: catalog.sku, quantity: 1 } },
      } });
      await db.returnRequest.create({ data: { id: returnFixtures.hidden, orderId: hiddenOrder, reason: "Unassigned fixture", userId: customer } });
      const returnsPath = "/staff/assigned-returns";
      const decision = (status: "APPROVED" | "RECEIVED" | "REJECTED") => ({ action: "DECIDE", decision: { status, replacementShippingCostMinor: 0 } });
      const requests = await call(returnsPath, "GET", otherToken);
      expect(requests.body.data.entries).toEqual([expect.objectContaining({ id: returnFixtures.allowed, exchange: expect.objectContaining({ status: "REQUESTED" }) })]);
      expect((await call(returnsPath, "GET", staffToken)).status).toBe(403);
      expect((await call("/admin/support", "GET", otherToken)).status).toBe(403);
      expect((await call(`${returnsPath}/${returnFixtures.hidden}`, "PATCH", otherToken, decision("REJECTED"))).status).toBe(404);
      expect((await call(`/admin/returns/${returnFixtures.allowed}`, "PATCH", otherToken, { status: "APPROVED" })).status).toBe(403);
      const returnPath = `${returnsPath}/${returnFixtures.allowed}`;
      const approvedExchange = await call(returnPath, "PATCH", otherToken, decision("APPROVED"));
      expect(approvedExchange.status, JSON.stringify(approvedExchange.body)).toBe(200);
      expect(await db.inventory.findUnique({ where: { variantId: catalog.variant } })).toMatchObject({ onHand: 3, reserved: 1 });
      expect((await call(returnPath, "PATCH", otherToken, decision("RECEIVED"))).status).toBe(200);
      const dispatched = await call(returnPath, "PATCH", otherToken, { action: "DISPATCH", dispatch: { courier: "Fixture carrier", trackingNumber: "TEST-222", confirmedDifferenceMinor: 0 } });
      expect(dispatched.status, JSON.stringify(dispatched.body)).toBe(200);
      expect((await call(returnPath, "PATCH", otherToken, { action: "DELIVER" })).body.data.status).toBe("DELIVERED");
      expect(await db.inventory.findUnique({ where: { variantId: catalog.variant } })).toMatchObject({ onHand: 2, reserved: 0 });
      const notifications = await db.notification.findMany({ where: { userId: customer, template: { startsWith: "return." } }, select: { status: true } });
      expect(notifications).toHaveLength(5);
      expect(notifications.every(record => record.status === "LOCAL_PREVIEW")).toBe(true);
      // Restore the isolated fixture's order for the independent refund approval assertions below.
      await db.order.update({ where: { id: orderId }, data: { status: "PAID" } });

      await db.order.create({ data: { id: returnFixtures.raceOrder, number: `RACE-${tagged}`, userId: customer, idempotencyKey: returnFixtures.raceOrder,
        status: "RETURN_REQUESTED", currency: "INR", subtotal: 100, tax: 0, shipping: 0, total: 100, addressSnapshot: {} } });
      await db.returnRequest.create({ data: { id: returnFixtures.racing, orderId: returnFixtures.raceOrder, reason: "Concurrent scope fixture", userId: customer } });
      const raceAssignment = await call(assignmentPath, "POST", owner, { title: "Revocable return work", dueOn: due, orderNumber: `RACE-${tagged}` });
      expect(raceAssignment.status).toBe(201);
      let assignedDeletion: () => void = () => undefined;
      const deletionStaged = new Promise<void>(resolve => { assignedDeletion = resolve; });
      let commitDeletion: () => void = () => undefined;
      const deletionGate = new Promise<void>(resolve => { commitDeletion = resolve; });
      const retiring = db.$transaction(async tx => {
        await tx.$queryRaw`SELECT id FROM \`Order\` WHERE id = ${returnFixtures.raceOrder} FOR UPDATE`;
        await tx.localStaffTask.delete({ where: { id: raceAssignment.body.data.id } });
        assignedDeletion();
        await deletionGate;
      });
      const waitingForDeletion = Promise.race([deletionStaged, retiring]);
      await waitingForDeletion;
      const concurrentReturn = call(`${returnsPath}/${returnFixtures.racing}`, "PATCH", otherToken, decision("REJECTED"));
      try { await delay(30); } finally { commitDeletion(); }
      await retiring;
      expect((await concurrentReturn).status).toBe(404);
      expect(await db.returnRequest.findUnique({ where: { id: returnFixtures.racing }, select: { status: true } })).toEqual({ status: "REQUESTED" });

      const approvalPath = `${requestPath}/${approval.body.data.id}`;
      // A preconfigured two-review policy would write global settings shared by unrelated test files. Seed the policy result on this fixture alone.
      await db.orderApproval.update({ where: { id: approval.body.data.id }, data: { minimumReviews: 2 } });
      const approve = (reviewer: string, revision: number) => call(approvalPath, "PATCH", reviewer, { revision, decision: "APPROVE", comment: "Synthetic reviewer confirmed" });
      expect((await approve(staffToken, 0)).body.error.code).toBe("DISTINCT_REVIEWER_REQUIRED");
      const first = await approve(otherToken, 0);
      expect(first.body.data).toMatchObject({ status: "REQUESTED", minimumReviews: 2, revision: 1 });
      expect((await approve(otherToken, 1)).body.error.code).toBe("DISTINCT_REVIEWER_REQUIRED");
      const second = await approve(owner, 1);
      expect(second.body.data).toMatchObject({ status: "APPROVED", minimumReviews: 2, revision: 2 });

      const photoData = await sharp({ create: { width: 8, height: 8, channels: 3, background: "#622f2e" } }).png().toBuffer();
      const photo = `data:image/png;base64,${photoData.toString("base64")}`;
      const edited = await call("/staff/me", "PATCH", staffToken, { displayName: "Updated staff fixture", department: fields.department,
        designation: fields.designation, phone: "", photo, revision: finance.body.data.profile.revision });
      expect(edited.status, JSON.stringify(edited.body)).toBe(200);
      expect(edited.body.data.profile.photo).toMatch(/^data:image\/webp;base64,/);
      expect((await call("/staff/activity", "GET", staffToken)).body.data.activity.map((item: { action: string }) => item.action)).toContain("staff.profile_updated");
      const activity = await call("/staff/activity", "GET", otherToken);
      expect(JSON.stringify(activity.body)).not.toContain("staff.profile_updated");
      expect(JSON.stringify(activity.body)).not.toContain(financeEmail);
      expect((await call("/admin/staff/activity", "GET", otherToken)).status).toBe(403);
      for (let attempt = 0; attempt < 4; attempt++)
        expect((await call(auth, "POST", undefined, { credential: "d".repeat(120) })).status).toBe(401);
      expect((await call("/admin/staff/activity", "GET", owner)).body.data.rapidFailures).toBeGreaterThanOrEqual(5);

      expect((await call("/auth/logout", "POST", undefined, undefined, { cookie: otherLogin.cookie })).status).toBe(200);
      expect((await call("/auth/me", "GET", otherToken)).status).toBe(401);
      const memberId = invite.body.data.id, path = `${directory}/${memberId}`;
      const patch = { ...fields, role: { preset: "Inventory Manager" }, revision: edited.body.data.profile.revision };
      const suspended = await call(path, "PATCH", owner, { ...patch, status: "SUSPENDED" });
      expect(suspended.status, JSON.stringify(suspended.body)).toBe(200);
      expect((await call("/auth/me", "GET", staffToken)).status).toBe(401);
      expect((await call("/auth/refresh", "POST", undefined, undefined, { cookie: financeLogin.cookie })).status).toBe(401);
      expect((await call(path, "PATCH", owner, { ...patch, status: "ENABLED" })).status).toBe(409);
      const activated = await call(path, "PATCH", owner, { ...patch, revision: suspended.body.data.revision, status: "ENABLED" });
      expect(activated.status).toBe(200);
      const manager = await call(auth, "POST", undefined, { credential: "a".repeat(120) });
      expect(manager.status).toBe(200);
      const managerToken = manager.body.data.accessToken;
      expect((await call("/staff/me", "GET", managerToken)).body.data.permissions).toContain("warehouse:manage");
      expect((await call("/admin/payments", "GET", managerToken)).status).toBe(403);
      const expiresAt = new Date(Date.now() + 3_600_000).toISOString();
      const restricted = await call(path, "PATCH", owner, { ...patch, revision: activated.body.data.revision, status: "ENABLED", expiresAt,
        allowedCidrs: ["127.0.0.0/24"] });
      expect(restricted.status, JSON.stringify(restricted.body)).toBe(200);
      expect(restricted.body.data).toMatchObject({ expiresAt, allowedCidrs: ["127.0.0.0/24"] });
      expect((await call("/auth/me", "GET", managerToken)).status).toBe(401);
      const afterRestriction = await call(auth, "POST", undefined, { credential: "a".repeat(120) });
      expect(afterRestriction.status).toBe(200);
      const restrictedToken = afterRestriction.body.data.accessToken;
      await db.localStaffMember.update({ where: { id: memberId }, data: { allowedCidrs: ["127.0.0.2"] } });
      expect((await call("/auth/me", "GET", restrictedToken, undefined, { forwarded: "127.0.0.2" })).status).toBe(401);
      await db.localStaffMember.update({ where: { id: memberId }, data: { allowedCidrs: ["127.0.0.1"], expiresAt: new Date(Date.now() - 1000) } });
      expect((await call("/auth/me", "GET", restrictedToken)).status).toBe(401);
      expect((await call("/auth/refresh", "POST", undefined, undefined, { cookie: afterRestriction.cookie })).status).toBe(401);
      const fixtureClaims = await googleVerifier("a".repeat(120), project);
      await expect(acceptLocalStaffGoogle(db, financeEmail, fixtureClaims.sub, project, fixtureClaims, "127.0.0.1"))
        .rejects.toMatchObject({ code: "STAFF_ACCESS_UNAVAILABLE" });
      const removed = await call(path, "PATCH", owner, { ...patch, revision: restricted.body.data.revision, status: "REMOVED" });
      expect(removed.status).toBe(200);
      expect(removed.body.data).toMatchObject({ status: "REMOVED", displayName: "Former staff", phone: null });
      expect((await call("/auth/me", "GET", managerToken)).status).toBe(401);
    } finally {
      for (const running of [server, disabledServer]) if (running) await new Promise<void>(resolve => running.close(() => resolve()));
      await db.setting.deleteMany({ where: { key: { in: previews.map(id => `staff-import-preview:${id}`) } } });
      const fixtureMembers = await db.localStaffMember.findMany({ where: { email: { in: [financeEmail, otherEmail, cashierEmail, ...importedEmails] } }, select: { id: true, userId: true } });
      const ids = [...new Set([...users, ...fixtureMembers.flatMap(item => item.userId ? [item.userId] : [])])];
      await db.auditLog.deleteMany({ where: { OR: [{ userId: { in: ids } }, { resourceId: { in: fixtureMembers.map(item => item.id) } }] } });
      await db.localSigninEvent.deleteMany({ where: { userId: { in: ids } } });
      await db.localStaffMember.deleteMany({ where: { email: { in: [financeEmail, otherEmail, cashierEmail, ...importedEmails] } } });
      await db.returnRequest.deleteMany({ where: { id: { in: [returnFixtures.allowed, returnFixtures.hidden, returnFixtures.racing] } } });
      await db.inventoryMovement.deleteMany({ where: { inventory: { variantId: catalog.variant } } });
      await db.inventory.deleteMany({ where: { variantId: catalog.variant } });
      await db.orderApproval.deleteMany({ where: { orderId } });
      await db.payment.deleteMany({ where: { orderId } });
      await db.order.deleteMany({ where: { id: { in: [orderId, hiddenOrder, returnFixtures.raceOrder] } } });
      await db.warehouseAction.deleteMany({ where: { actorId: { in: ids } } });
      await db.warehouseMovement.deleteMany({ where: { siteId: { in: Object.values(site) } } });
      await db.warehouseStock.deleteMany({ where: { siteId: { in: Object.values(site) } } });
      await db.warehouseSite.deleteMany({ where: { id: { in: Object.values(site) } } });
      await db.productVariant.deleteMany({ where: { id: catalog.variant } });
      await db.product.deleteMany({ where: { id: catalog.product } });
      await db.category.deleteMany({ where: { id: catalog.category } });
      await db.role.deleteMany({ where: { OR: [{ id: roleId }, { name: `Local custom staff · Reference reader ${tagged}` }] } });
      await db.user.deleteMany({ where: { id: { in: ids } } });
      await persistence.disconnect();
    }
  }, 60000);
});
