import { randomUUID } from "node:crypto";
import { once } from "node:events";
import type { Server } from "node:http";
import { afterAll, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import type { AppConfig } from "../src/config.js";
import { runMerchantWorkflows } from "../src/merchant-workflows.js";
import type { PrismaClient } from "@prisma/client";
import { PrismaPersistence } from "../src/persistence.js";
import { signAccessToken } from "../src/security.js";
import { blankStoreTheme } from "../src/store-theme-contract.js";

const fixture = vi.hoisted(() => {
  const previous = process.env.STORE_ADMIN_EMAIL;
  const email = `workflow-owner-${Math.random().toString(16).slice(2)}@example.test`;
  process.env.STORE_ADMIN_EMAIL = email;
  return { previous, email };
});
afterAll(() => {
  if (fixture.previous === undefined) delete process.env.STORE_ADMIN_EMAIL;
  else process.env.STORE_ADMIN_EMAIL = fixture.previous;
});
const path = "/admin/workflow-approvals";
const notifications = "/admin/merchant-workflows";
const policyKey = "commerce:local-approval-policy";
const preferencesKey = "commerce:local-workflow-notifications";
const lockKey = "commerce:local-workflow-rule-lock";
const themeKey = "store-theme:v1";
const standardPermissions = ["workflow:approve", "products:create", "products:read", "products:update", "marketing:update", "content:read", "content:publish",
  "inventory:read", "inventory:update"];
const config: AppConfig = {
  NODE_ENV: "test", PORT: 0, DATABASE_URL: process.env.DATABASE_URL || "mysql://unused", USE_DATABASE: true,
  JWT_SECRET: "local-workflows-fixture-access-signing", JWT_REFRESH_SECRET: "local-workflows-fixture-refresh-signing",
  INTEGRATION_ENCRYPTION_KEY: "local-workflows-fixture-vault-signing", CORS_ORIGINS: "http://127.0.0.1", TRUST_PROXY: "",
  UPLOAD_DIR: "uploads", PUBLIC_UPLOAD_BASE_URL: "http://localhost:4020/uploads", LOCAL_STAFF_ACCESS: "true",
};
it.skipIf(process.env.RUN_DB_TESTS !== "1")("runs independent approvals across the normal write routes and schedules private notices without sending email", async () => {
  const persistence = new PrismaPersistence(), db = persistence.db;
  const actor = randomUUID(), reviewer = randomUUID(), buyer = randomUUID(), roleId = randomUUID(), reviewRole = randomUUID(), memberId = randomUUID();
  const tag = `test-workflow-${randomUUID().slice(0, 8)}`;
  const [orderId, paymentId, providerEventId] = [randomUUID(), randomUUID(), randomUUID()];
  const createdRules: string[] = [];
  let productId = "", campaignId = "";
  let server: Server | undefined;
  const originals = await db.setting.findMany({ where: { key: { in: [policyKey, preferencesKey, lockKey, themeKey] } } });
  try {
    const [wildcard, ...permissions] = await Promise.all(["*", ...standardPermissions].map(key => db.permission.upsert({ where: { key }, create: { key }, update: {} })));
    await db.user.createMany({ data: [
      { id: actor, role: "ADMIN", name: "Workflow test owner", email: fixture.email },
      { id: reviewer, role: "STAFF", name: "Workflow test reviewer", email: `${tag}-reviewer@example.test` },
      { id: buyer, role: "CUSTOMER", name: "Private fixture customer", email: `${tag}-buyer@example.test` },
    ] });
    await db.role.create({ data: { id: roleId, name: tag, assignments: { create: { userId: actor } }, permissions: { create: { permissionId: wildcard!.id } } } });
    await db.role.create({ data: { id: reviewRole, name: `Local workflow fixture ${tag}`, assignments: { create: { userId: reviewer } },
      permissions: { create: permissions.map(permission => ({ permissionId: permission.id })) } } });
    await db.localStaffMember.create({ data: { id: memberId, userId: reviewer, email: `${tag}-reviewer@example.test`, displayName: "Workflow fixture reviewer", status: "ACTIVE", roleId: reviewRole, department: "Local test", designation: "Reviewer" } });
    const requestProvider = vi.fn(async () => { throw new Error("Synthetic workflow must not call a provider"); });
    const { app } = await createApp({ config, persistence, providerRequest: requestProvider });
    server = app.listen(0, "127.0.0.1"); await once(server, "listening");
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/v1`;
    const familyId = randomUUID();
    await persistence.saveSession(randomUUID(), reviewer, Date.now() + 600_000, familyId, "Synthetic browser");
    const token = (user: string) => signAccessToken({ sub: user, role: user === actor ? "ADMIN" : user === reviewer ? "STAFF" : "CUSTOMER",
      permissions: user === actor ? ["*"] : user === reviewer ? standardPermissions : [],
      ...(user === reviewer && { sessionFamily: familyId, authTime: Math.floor(Date.now() / 1000) }) }, config.JWT_SECRET);
    async function call(url: string, method = "GET", body?: unknown, user = actor, headers: Record<string, string> = {}) {
      const response = await fetch(base + url, { method, headers: { authorization: `Bearer ${token(user)}`, "content-type": "application/json", ...headers },
        ...(body !== undefined && { body: JSON.stringify(body) }) });
      return { status: response.status, data: await response.json() };
    }
    expect((await call(path, "GET", undefined, buyer)).status).toBe(403);
    const policy = (await call(path + "/policy")).data.data;
    expect((await call(path + "/policy", "PUT", { revision: policy.revision, kinds: ["PRODUCT", "PRICE", "DISCOUNT", "INVENTORY", "CAMPAIGN", "CONTENT"] })).status).toBe(200);

    async function approve(url: string, method: string, body: object, headers: Record<string, string> = {}) {
      const requested = await call(url, method, body, actor, headers);
      expect(requested.data.error, JSON.stringify(requested.data)).toMatchObject({ code: "WORKFLOW_APPROVAL_REQUIRED", details: { status: "PENDING" } });
      const id: string = requested.data.error.details.id;
      const ownDecision = await call(`${path}/${id}/decision`, "POST", { action: "APPROVE", note: "Test review" });
      expect(ownDecision.status).toBe(403);
      expect((await call(`${path}/${id}`, "GET", undefined, reviewer)).data.data.body).toMatchObject(body);
      expect((await call(`${path}/${id}/decision`, "POST", { action: "APPROVE", note: "Checked synthetic request" }, reviewer)).status).toBe(200);
      const submittedHeaders = { ...headers, "x-workflow-approval": id };
      const approved = await call(url, method, body, actor, submittedHeaders);
      expect(approved.status, JSON.stringify(approved.data)).toBeGreaterThanOrEqual(200);
      expect(approved.status, JSON.stringify(approved.data)).toBeLessThan(300);
      await expect.poll(async () => (await db.commerceWorkflowApproval.findUniqueOrThrow({ where: { id } })).status).toBe("APPLIED");
      const replay = await call(url, method, body, actor, submittedHeaders);
      expect(replay.status).toBe(409);
      expect(["WORKFLOW_APPROVAL_STALE", "CATALOG_CHANGED"]).toContain(replay.data.error.code);
      return approved.data.data;
    }
    const variant = { title: "Local", sku: tag, price: 200, mrp: 220, stock: 6, weightGrams: 300, attributes: {} };
    const product = { name: "Workflow fixture Kurta", slug: tag, category: tag, description: "Synthetic local approval fixture.", status: "ACTIVE", taxRate: 0, variants: [variant] };
    const saved = await approve("/admin/products", "POST", product); productId = saved.id;
    const current = await db.product.findUniqueOrThrow({ where: { id: productId } });
    const price = { ...product, expectedUpdatedAt: current.updatedAt.toISOString(), variants: [{ ...variant, id: saved.variants[0].id, price: 210 }] };
    const editUrl = `/admin/products/${productId}`;
    await approve(editUrl, "PUT", price);
    expect(String((await db.productVariant.findUniqueOrThrow({ where: { id: saved.variants[0].id } })).price)).toBe("210");
    const expiresAt = new Date(Date.now() + 86_400_000).toISOString(), start = new Date(Date.now() - 30_000).toISOString();
    const couponCode = tag.toUpperCase();
    await approve("/admin/coupons", "PUT", { code: couponCode, type: "PERCENTAGE", value: 10, startsAt: start, endsAt: expiresAt });
    expect(await db.coupon.findUnique({ where: { code: couponCode } })).toMatchObject({ enabled: true });
    const variantId = saved.variants[0].id as string;
    const stock = { quantity: -2, reason: "Workflow test adjustment" };
    const inventoryUrl = `/admin/inventory/${variantId}`;
    const inventoryHeaders = { "idempotency-key": randomUUID() };
    const queued = await call(inventoryUrl, "PATCH", stock, actor, inventoryHeaders);
    const inventoryApproval = queued.data.error.details.id;
    expect((await call(`${path}/${inventoryApproval}/decision`, "POST", { action: "APPROVE", note: "Check exact quantity" }, reviewer)).status).toBe(200);
    const applyHeaders = { ...inventoryHeaders, "x-workflow-approval": inventoryApproval };
    expect((await call(inventoryUrl, "PATCH", { ...stock, quantity: -3 }, actor, applyHeaders)).data.error.code).toBe("WORKFLOW_APPROVAL_STALE");
    expect((await call(inventoryUrl, "PATCH", stock, actor, applyHeaders)).status).toBe(200);
    expect((await db.inventory.findUniqueOrThrow({ where: { variantId } })).onHand).toBe(4);
    const campaign = await call("/admin/campaigns", "POST", { name: "Local workflow campaign", kind: "PROMOTION", audience: "ALL_OPTED_IN", subject: "Synthetic test",
      body: "Synthetic body", callToAction: "View shop", destination: "/shop", source: "fixture", medium: "email", tag, partner: "",
      startsAt: new Date(Date.now() + 60_000).toISOString(), endsAt: expiresAt });
    expect(campaign.status, JSON.stringify(campaign.data)).toBe(201); campaignId = campaign.data.data.id;
    await approve(`/admin/campaigns/${campaignId}/state`, "POST", { action: "SCHEDULE", revision: campaign.data.data.revision });
    expect((await db.campaignPlan.findUniqueOrThrow({ where: { id: campaignId } })).state).toBe("SCHEDULED");
    const page = await call("/admin/content/pages", "POST", { slug: tag, title: "Synthetic page", body: "Check local publication" });
    expect(page.status).toBe(201);
    await approve(`/admin/content/pages/${tag}/publication`, "PATCH", { action: "publish", revision: page.data.data.revision });
    expect((await db.storePage.findUniqueOrThrow({ where: { slug: tag } })).publishedAt).toBeTruthy();
    const theme = (await call("/admin/content/theme")).data.data;
    const draft = await call("/admin/content/theme", "PUT", { revision: theme.revision, theme: blankStoreTheme });
    expect(draft.status, JSON.stringify(draft.data)).toBe(200);
    await approve("/admin/content/theme/publication", "PATCH", { action: "publish", revision: draft.data.data.revision });

    const settings = (await call(notifications)).data.data.preferences;
    const prepared = { ...settings, emailPreview: true, subject: "{{rule}} / {{event}}", body: "Fixture count {{quantity}}" };
    expect((await call(notifications + "/preview", "POST", { ...prepared, from: "store@customer.example.org" })).status).toBe(400);
    expect((await call(notifications + "/preview", "POST", prepared)).data.data.subject).toBe("Sample rule / LOW_STOCK");
    expect((await call(notifications + "/preferences", "PUT", prepared)).status).toBe(200);
    const rightNow = new Date();
    const clock = new Date(rightNow.getTime() + 330 * 60_000 + 120_000).toISOString().slice(11, 16);
    for (const rule of [
      { trigger: "ORDER", event: "CONFIRMED" }, { trigger: "CUSTOMER", event: "REGISTERED" },
      { trigger: "INVENTORY", event: "LOW_STOCK", minQuantity: 1 }, { trigger: "PAYMENT", event: "CAPTURE" },
      { trigger: "SCHEDULE", event: "DAILY", scheduleTime: clock },
    ]) {
      const result = await call(notifications + "/rules", "POST", { ...rule, enabled: true, channel: "BOTH", name: `${tag}-${rule.trigger}` });
      expect(result.status, JSON.stringify(result.data)).toBe(200); createdRules.push(result.data.data.id);
    }
    const created = new Date(rightNow.getTime() + 1500);
    await db.user.update({ where: { id: buyer }, data: { createdAt: created } });
    await db.order.create({ data: { id: orderId, number: `ORDER-${tag}`, idempotencyKey: tag, subtotal: 100, shipping: 0, tax: 0, total: 100, addressSnapshot: {}, status: "CONFIRMED", userId: buyer,
      history: { create: { createdAt: created, toStatus: "CONFIRMED", source: "fixture" } } } });
    await db.payment.create({ data: { id: paymentId, orderId, provider: "local-fixture", status: "CAPTURED", amount: 100, currency: "INR", idempotencyKey: tag,
      transactions: { create: { providerEventId, kind: "CAPTURED", amount: 100, createdAt: created, safePayload: {} } } } });
    const inv = await db.inventory.findUniqueOrThrow({ where: { variantId } });
    await db.inventoryMovement.create({ data: { inventoryId: inv.id, quantity: -1, reason: tag, idempotencyKey: tag, createdAt: created } });
    for (const id of createdRules) {
      const when = new Date(rightNow.getTime() + 180_000);
      const scans = await Promise.all([runMerchantWorkflows(db, when, id), runMerchantWorkflows(db, when, id)]);
      expect(scans[0].created + scans[1].created).toBe(1);
    }
    const notices = await db.merchantWorkflowEvent.findMany({ where: { ruleId: { in: createdRules } } });
    expect(notices).toHaveLength(5);
    expect(new Set(notices.map(notice => notice.trigger)).size).toBe(5);
    expect(JSON.stringify(notices)).not.toContain(`${tag}-buyer@example.test`);
    expect((await call(notifications, "GET", undefined, buyer)).status).toBe(403);
    expect((await call(notifications + "/scan", "POST")).status).toBe(200);
    expect((await call(notifications)).data.data.runs).toContainEqual(expect.objectContaining({ mode: "MANUAL", status: "SUCCEEDED", durationMs: expect.any(Number) }));
    expect(await db.notification.count({ where: { destination: prepared.recipient, payload: { path: "$.workflowFixture", equals: tag } } })).toBe(0);
    expect(requestProvider).not.toHaveBeenCalled();
  } finally {
    if (server) await new Promise<void>(resolve => server!.close(() => resolve()));
    await db.merchantWorkflowRule.deleteMany({ where: { id: { in: createdRules } } });
    await db.paymentTransaction.deleteMany({ where: { providerEventId } });
    await db.payment.deleteMany({ where: { id: paymentId } });
    await db.order.deleteMany({ where: { id: orderId } });
    if (productId) await db.inventoryMovement.deleteMany({ where: { inventory: { variant: { productId } } } });
    await db.product.deleteMany({ where: { slug: tag } });
    await db.category.deleteMany({ where: { slug: tag } });
    await db.coupon.deleteMany({ where: { code: tag.toUpperCase() } });
    if (campaignId) await db.campaignPlan.deleteMany({ where: { id: campaignId } });
    await db.storePage.deleteMany({ where: { slug: tag } });
    await db.commerceWorkflowApproval.deleteMany({ where: { requesterId: actor } });
    await db.setting.deleteMany({ where: { key: { in: [policyKey, preferencesKey, lockKey, themeKey] } } });
    for (const original of originals) await db.setting.create({ data: { ...original, value: JSON.parse(JSON.stringify(original.value)) } });
    await db.auditLog.deleteMany({ where: { userId: { in: [actor, reviewer, buyer] } } });
    await db.localStaffMember.deleteMany({ where: { id: memberId } });
    await db.role.deleteMany({ where: { id: { in: [roleId, reviewRole] } } });
    await db.user.deleteMany({ where: { id: { in: [actor, reviewer, buyer] } } });
    await persistence.disconnect();
  }
}, 60_000);

it("records a redacted workflow job error without serializing the underlying exception", async () => {
  const privateError = new Error("private connector information");
  const create = vi.fn().mockResolvedValue(undefined);
  const db = { merchantWorkflowRule: { findMany: vi.fn().mockRejectedValue(privateError) }, auditLog: { create } } as unknown as PrismaClient;
  await expect(runMerchantWorkflows(db)).rejects.toBe(privateError);
  expect(create).toHaveBeenCalledWith({ data: expect.objectContaining({ action: "workflow.scan_finished", after: expect.objectContaining({
    mode: "WORKER", status: "FAILED", code: "WORKFLOW_SCAN_FAILED",
  }) }) });
  expect(JSON.stringify(create.mock.calls)).not.toContain(privateError.message);
});
