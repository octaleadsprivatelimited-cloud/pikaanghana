import express from "express";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { it, expect } from "vitest";
import { createLocalOperationsMonitor } from "../src/local-operations-monitor.js";
import { applyLocalRetention, registerLocalRetention } from "../src/local-retention.js";
import { authenticate, signAccessToken } from "../src/security.js";
import { errorHandler } from "../src/errors.js";

const secret = "synthetic-local-ops-retention-test-signing-key";
const driver = { environment: "test", databaseUrl: process.env.DATABASE_URL || "" };

it.skipIf(process.env.RUN_DB_TESTS !== "1")("reports database and queue health, and records failures by route without request details", async () => {
  const db = new PrismaClient();
  const app = express(), monitor = createLocalOperationsMonitor({ ...driver, db });
  const backup = await db.setting.findUnique({ where: { key: "operations:local-health" } });
  app.use(monitor.middleware);
  app.get("/api/test-danger/:value", (_req, res) => res.sendStatus(503));
  monitor.register(app, authenticate(secret), () => (_req, _res, next) => next());
  app.use(errorHandler);
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const header = (permissions: string[]) => ({ authorization: "Bearer " + signAccessToken({ sub: randomUUID(), role: "ADMIN", permissions }, secret) });
  try {
    await monitor.check();
    await fetch(origin + "/api/test-danger/private-fixture?data=concealed");
    expect((await fetch(origin + "/api/v1/admin/local-operations", { headers: header(["settings:read"]) })).status).toBe(403);
    const response = await fetch(origin + "/api/v1/admin/local-operations", { headers: header(["settings:read", "audit:read"]) });
    expect(response.status).toBe(200);
    const data = (await response.json()).data;
    expect(data.health.checkedAt).toBeTruthy();
    expect(data.alerts).toContain("RECENT_API_FAILURE");
    expect(data.recent).toContainEqual(expect.objectContaining({ route: "/api/test-danger/:value", status: 503 }));
    expect(JSON.stringify(data)).not.toMatch(/private-fixture|concealed/);
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
    if (backup) await db.setting.update({ where: { key: backup.key }, data: { value: backup.value!, encrypted: backup.encrypted } });
    else await db.setting.deleteMany({ where: { key: "operations:local-health" } });
    await db.$disconnect();
  }
});

it.skipIf(process.env.RUN_DB_TESTS !== "1")("lets the owner preview and apply the local privacy policy, preserving current and financial records", async () => {
  const db = new PrismaClient();
  const id = randomUUID(), previewId = randomUUID(), currentId = randomUUID(), orderId = randomUUID();
  const configKey = "privacy:local-retention";
  const backup = await db.setting.findUnique({ where: { key: configKey } });
  const app = express();
  app.use(express.json());
  registerLocalRetention(app, { ...driver, db, auth: authenticate(secret), limiter: () => (_req, _res, next) => next() });
  app.use(errorHandler);
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const path = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/v1/admin/local-retention`;
  const token = "Bearer " + signAccessToken({ sub: id, role: "ADMIN", permissions: ["*"] }, secret);
  const send = (body: object, suffix = "", method = "PUT") => fetch(path + suffix, { method,
    headers: { authorization: token, "content-type": "application/json" }, body: JSON.stringify(body) });
  try {
    await db.setting.deleteMany({ where: { key: configKey } });
    await db.user.create({ data: { id, name: "Synthetic retention owner", role: "ADMIN" } });
    await db.notification.createMany({ data: [previewId, currentId].map((key, index) => ({ id: key, userId: id,
      channel: "EMAIL", template: "test", destination: "retention@example.test", status: "LOCAL_PREVIEW", payload: {},
      createdAt: new Date(index ? "2001-05-05T00:00:00Z" : "2000-01-01T00:00:00Z") })) });
    await db.order.create({ data: { id: orderId, number: orderId, userId: id, idempotencyKey: orderId, addressSnapshot: {},
      subtotal: 10, tax: 0, shipping: 0, total: 10, createdAt: new Date("2000-01-01T00:00:00Z") } });
    expect(await applyLocalRetention(db, new Date("2000-07-01T00:00:00Z"))).toBeNull();
    const input = { enabled: true, revision: 0, analyticsDays: 90, sessionDays: 30, previewDays: 30 };
    expect((await fetch(path)).status).toBe(401);
    expect((await send(input)).status).toBe(200);
    expect((await send(input)).status).toBe(409);
    const result = await applyLocalRetention(db, new Date("2000-07-01T00:00:00Z"), 1, id);
    expect(result?.previews).toBeGreaterThanOrEqual(1);
    expect(await db.notification.findUnique({ where: { id: previewId } })).toBeNull();
    expect(await db.notification.findUnique({ where: { id: currentId } })).not.toBeNull();
    expect(await db.order.count({ where: { id: orderId } })).toBe(1);
    expect(await db.auditLog.count({ where: { userId: id, action: "privacy.local_retention_applied" } })).toBe(1);
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
    if (backup) await db.setting.update({ where: { key: backup.key }, data: { value: backup.value!, encrypted: backup.encrypted } });
    else await db.setting.deleteMany({ where: { key: configKey } });
    await db.auditLog.deleteMany({ where: { userId: id } });
    await db.notification.deleteMany({ where: { userId: id } });
    await db.order.deleteMany({ where: { id: orderId } });
    await db.user.deleteMany({ where: { id } });
    await db.$disconnect();
  }
});

it.skipIf(process.env.RUN_DB_TESTS !== "1")("keeps support delivery previews private and records just one customer reply on retry", async () => {
  const { PrismaPersistence } = await import("../src/persistence.js");
  const db = new PrismaClient(), persistence = new PrismaPersistence(db);
  const customer = randomUUID(), owner = randomUUID(), key = randomUUID(), otherKey = randomUUID();
  try {
    await db.user.createMany({ data: [{ id: customer, name: "Synthetic support customer", email: "support-preview@example.test", role: "CUSTOMER" },
      { id: owner, name: "Synthetic support staff", role: "ADMIN" }] });
    const ticket = await persistence.createSupportTicket(customer, { subject: "Fixture enquiry", message: "I need help", priority: "NORMAL" });
    const delivery = { requestKey: key, channel: "WHATSAPP" } as const;
    const send = () => persistence.replySupportTicket(ticket.id, owner, "We found your order.", "WAITING_CUSTOMER", undefined, false, delivery);
    await Promise.all([send(), send()]);
    await expect(persistence.replySupportTicket(ticket.id, owner, "Different reply", "WAITING_CUSTOMER", undefined, false, delivery)).rejects.toMatchObject({ status: 409 });
    await persistence.replySupportTicket(ticket.id, owner, "Email update", undefined, undefined, false, { channel: "EMAIL", requestKey: otherKey });
    const admin = await persistence.getAdminSupportDetail(ticket.id, true);
    const customerView = (await persistence.listSupportTickets(customer)).find(row => row.id === ticket.id);
    expect(admin.messages).toHaveLength(3);
    expect(admin.messages).toEqual(expect.arrayContaining([
      expect.objectContaining({ body: "We found your order.", localDelivery: "WHATSAPP" }),
      expect.objectContaining({ body: "Email update", localDelivery: "EMAIL" }),
    ]));
    expect(customerView?.messages).toHaveLength(3);
    expect(JSON.stringify(customerView)).not.toMatch(/localDelivery|synthetic-recipient/);
    expect(await db.notification.count({ where: { userId: customer, template: "support.reply", status: "LOCAL_PREVIEW" } })).toBe(2);
    expect(await db.notification.count({ where: { userId: customer, template: "support.reply", status: "QUEUED" } })).toBe(0);
  } finally {
    await db.supportTicket.deleteMany({ where: { userId: customer } });
    await db.auditLog.deleteMany({ where: { userId: { in: [owner, customer] } } });
    await db.user.deleteMany({ where: { id: { in: [owner, customer] } } });
    await db.$disconnect();
  }
});

it.skipIf(process.env.RUN_DB_TESTS !== "1")("scopes and audits webhook receipts without exposing saved payloads or provider identifiers", async () => {
  const { registerLocalWebhookEvidence } = await import("../src/local-webhook-evidence.js");
  const db = new PrismaClient(), id = randomUUID();
  const provider = "fixture-" + id.slice(0, 20), sample = "sensitive-synthetic-webhook-field";
  const app = express();
  registerLocalWebhookEvidence(app, { ...driver, db, auth: authenticate(secret), limiter: () => (_req, _res, next) => next() });
  app.use(errorHandler);
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const path = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/v1/admin/local-webhooks`;
  const headers = (permissions: string[]) => ({ authorization: "Bearer " + signAccessToken({ sub: id, role: "STAFF", permissions }, secret) });
  try {
    await db.user.create({ data: { id, name: "Synthetic webhook reviewer", role: "STAFF" } });
    const date = new Date();
    await db.webhookEvent.createMany({ data: Array.from({ length: 26 }, (_, index) => ({
      provider, externalId: `${sample}-${index}`, payloadHash: sample, status: "PROCESSED", signatureValid: true, receivedAt: date,
      safePayload: { value: sample }, processedAt: date,
    })) });
    expect((await fetch(path, { headers: headers(["audit:read"]) })).status).toBe(403);
    const auth = headers(["audit:read", "settings:read"]);
    const page = (await (await fetch(path + "?" + new URLSearchParams({ provider }), { headers: auth })).json()).data;
    expect(page.items).toHaveLength(25);
    expect(JSON.stringify(page)).not.toContain(sample);
    const last = (await (await fetch(path + "?" + new URLSearchParams({ provider, ...page.next }), { headers: auth })).json()).data;
    expect(last.items).toHaveLength(1);
    expect(new Set([...page.items, ...last.items].map(row => row.id)).size).toBe(26);
    expect(await db.auditLog.count({ where: { userId: id, action: "webhook.local_evidence_viewed" } })).toBe(2);
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
    await db.webhookEvent.deleteMany({ where: { provider } });
    await db.auditLog.deleteMany({ where: { userId: id } });
    await db.user.deleteMany({ where: { id } });
    await db.$disconnect();
  }
});
