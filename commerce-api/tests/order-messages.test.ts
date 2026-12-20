import { randomUUID } from "node:crypto";
import { afterAll, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import type { AppConfig } from "../src/config.js";
import { PrismaPersistence } from "../src/persistence.js";
import { signAccessToken } from "../src/security.js";

const fixture = vi.hoisted(() => {
  const previous = process.env.STORE_ADMIN_EMAIL;
  const admin = `order-email-${Math.random().toString(16).slice(2)}@example.test`;
  process.env.STORE_ADMIN_EMAIL = admin;
  return { previous, admin };
});
afterAll(() => {
  if (fixture.previous === undefined) delete process.env.STORE_ADMIN_EMAIL;
  else process.env.STORE_ADMIN_EMAIL = fixture.previous;
});
const config: AppConfig = {
  NODE_ENV: "test", PORT: 0, DATABASE_URL: process.env.DATABASE_URL || "mysql://unused", USE_DATABASE: false,
  JWT_SECRET: "local-order-email-test-access-key-0001", JWT_REFRESH_SECRET: "local-order-email-test-refresh-key-0001",
  INTEGRATION_ENCRYPTION_KEY: "local-order-email-test-vault-key-0001", CORS_ORIGINS: "http://localhost:5190", TRUST_PROXY: "",
  UPLOAD_DIR: "uploads", PUBLIC_UPLOAD_BASE_URL: "http://localhost:4020/uploads",
};
async function open(app: Awaited<ReturnType<typeof createApp>>["app"]) {
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  return { base: `http://127.0.0.1:${(server.address() as { port: number }).port}/api/v1/admin/orders`, close: () => new Promise<void>(resolve => server.close(() => resolve())) };
}
const auth = (id: string) => ({ "content-type": "application/json", authorization: `Bearer ${signAccessToken({ sub: id, role: "ADMIN", permissions: ["*"] }, config.JWT_SECRET)}` });

it("requires an independent order message permission and rejects recipient overrides", async () => {
  const { app, store } = await createApp({ config, persistence: null });
  const admin = store.createUser({ name: "Local order email reviewer", email: fixture.admin, role: "ADMIN", permissions: ["orders:read"] });
  const api = await open(app);
  try {
    const url = `${api.base}/${randomUUID()}/email`;
    const input = { kind: "INVOICE", requestId: randomUUID() };
    const post = (body = input) => fetch(url, { method: "POST", headers: auth(admin.id), body: JSON.stringify(body) });
    expect((await post()).status).toBe(403);
    admin.permissions.push("orders:notify");
    expect((await post({ ...input, destination: "outside@example.test" } as typeof input)).status).toBe(400);
    expect((await post()).status).toBe(503);
  } finally { await api.close(); }
});

it.skipIf(process.env.RUN_DB_TESTS !== "1")("creates one local preview per request, protects attachments and rejects a redacted order", async () => {
  const persistence = new PrismaPersistence();
  const { db } = persistence;
  const actorId = randomUUID(), roleId = randomUUID(), orderId = randomUUID(), productId = randomUUID(), categoryId = randomUUID();
  const tag = `mail-fixture-${orderId}`;
  const email = `${tag}@example.test`;
  const providerRequest = vi.fn<typeof fetch>(async () => { throw new Error("No provider call is expected"); });
  let api: Awaited<ReturnType<typeof open>> | undefined;
  try {
    await db.user.create({ data: { id: actorId, email: fixture.admin, role: "ADMIN", name: "Local mail tester" } });
    const permission = await db.permission.upsert({ where: { key: "*" }, create: { key: "*" }, update: {} });
    await db.role.create({ data: { id: roleId, name: tag, assignments: { create: { userId: actorId } }, permissions: { create: { permissionId: permission.id } } } });
    const variant = await db.productVariant.create({ data: { sku: tag, title: "Fixture variant", price: 100, mrp: 100, weightGrams: 100, attributes: {},
      product: { create: { id: productId, name: "Fixture product", description: "", slug: tag, category: { create: { id: categoryId, slug: tag, name: tag } } } },
    } });
    await db.order.create({ data: { id: orderId, number: tag, idempotencyKey: tag, status: "CONFIRMED", currency: "INR", subtotal: 100, total: 100, tax: 0, shipping: 0,
      addressSnapshot: { paymentMethod: "cod", contact: { email, name: "Sample buyer" }, shipping: { line1: "Synthetic street" }, billing: { line1: "Synthetic billing" } },
      items: { create: { variantId: variant.id, name: "Fixture item", sku: tag, attributes: {}, unitPrice: 100, quantity: 1, tax: 0 } },
    } });
    const app = await createApp({ config: { ...config, USE_DATABASE: true }, persistence, providerRequest });
    api = await open(app.app);
    const url = `${api.base}/${orderId}/email`;
    const headers = auth(actorId);
    const post = (kind: string, requestId = randomUUID(), message?: string) => fetch(url, { method: "POST", headers, body: JSON.stringify({ kind, requestId, ...(message !== undefined && { message }) }) });
    const requestId = randomUUID();
    const attempts = await Promise.all([post("INVOICE", requestId), post("INVOICE", requestId)]);
    expect(attempts.map(response => response.status).sort()).toEqual([200, 201]);
    const records = await Promise.all(attempts.map(response => response.json()));
    const invoice = records[0].data.id;
    expect(records[1].data.id).toBe(invoice);
    expect(records[0].data.status).toBe("LOCAL_PREVIEW");
    expect((await post("CONFIRMATION", requestId)).status).toBe(409);
    const confirmation = await (await post("CONFIRMATION")).json();
    expect(confirmation.data.status).toBe("LOCAL_PREVIEW");
    const contactKey = randomUUID(), contactBody = "Please confirm your delivery instructions with customer care.";
    const contact = await post("CONTACT", contactKey, contactBody);
    expect(contact.status).toBe(201);
    const recorded = (await contact.json()).data;
    expect((await post("CONTACT", contactKey, contactBody)).status).toBe(200);
    expect((await post("CONTACT", contactKey, "Different customer update.")).status).toBe(409);
    const messagePreview = await fetch(`${url}/${recorded.id}`, { headers });
    expect(await messagePreview.json()).toMatchObject({ data: { subject: expect.stringContaining(tag), text: expect.stringContaining(contactBody), attachment: null } });
    const preview = await fetch(`${url}/${invoice}`, { headers });
    expect(preview.headers.get("cache-control")).toBe("private, no-store");
    expect(await preview.json()).toMatchObject({ data: { subject: expect.stringContaining(tag), attachment: `invoice-${tag}.pdf` } });
    const pdfUrl = `${url}/${invoice}/attachment`;
    expect((await fetch(pdfUrl)).status).toBe(401);
    const pdf = await fetch(pdfUrl, { headers });
    expect(pdf.headers.get("content-type")).toContain("application/pdf");
    expect(Buffer.from(await pdf.arrayBuffer()).subarray(0, 5).toString()).toBe("%PDF-");
    const saved = await db.notification.findMany({ where: { destination: email } });
    expect(saved.map(row => row.status)).toEqual(["LOCAL_PREVIEW", "LOCAL_PREVIEW", "LOCAL_PREVIEW"]);
    const audit = JSON.stringify(await db.auditLog.findMany({ where: { resourceId: orderId } }));
    expect(audit).not.toContain(email);
    expect(audit).not.toContain(contactBody);
    await db.order.update({ where: { id: orderId }, data: { addressSnapshot: { redacted: true } } });
    expect((await fetch(pdfUrl, { headers })).status).toBe(404);
    expect((await post("CONFIRMATION")).status).toBe(409);
    expect(providerRequest).not.toHaveBeenCalled();
  } finally {
    await api?.close();
    await db.notification.deleteMany({ where: { destination: email } });
    await db.auditLog.deleteMany({ where: { resourceId: orderId } });
    await db.order.deleteMany({ where: { id: orderId } });
    await db.product.deleteMany({ where: { id: productId } });
    await db.category.deleteMany({ where: { id: categoryId } });
    await db.role.deleteMany({ where: { id: roleId } });
    await db.user.deleteMany({ where: { id: actorId } });
    await persistence.disconnect();
  }
});
