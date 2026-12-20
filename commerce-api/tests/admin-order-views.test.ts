import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import type { AppConfig } from "../src/config.js";
import { PrismaPersistence } from "../src/persistence.js";
import { signAccessToken } from "../src/security.js";
import { orderWorkspace } from "../src/order-workspace.js";
import type { StoredOrder } from "../src/store.js";

const adminEmail = vi.hoisted(() => {
  process.env.STORE_ADMIN_EMAIL = `order-view-${Math.random().toString(16).slice(2)}@example.test`;
  return process.env.STORE_ADMIN_EMAIL;
});
const config: AppConfig = {
  NODE_ENV: "test", PORT: 0, DATABASE_URL: process.env.DATABASE_URL || "mysql://unused", USE_DATABASE: false,
  JWT_SECRET: "admin-order-filter-test-at-least-32-characters", JWT_REFRESH_SECRET: "admin-order-filter-test-refresh-at-least-32-characters",
  INTEGRATION_ENCRYPTION_KEY: "admin-order-filter-test-vault-at-least-32-characters", CORS_ORIGINS: "http://localhost:5190", TRUST_PROXY: "",
  UPLOAD_DIR: "uploads", PUBLIC_UPLOAD_BASE_URL: "http://localhost:4020/uploads",
};
const placed = new Date("2025-06-08T18:30:00.000Z");
const withTag = { tags: ["priority"], internalNote: "", customerNote: "", fields: [] };
const contact = { name: "Local order filter fixture", email: "local_view@example.test" };
const path = "/api/v1/admin/orders";
const onlineKey = () => `${randomUUID().replaceAll("-", "").repeat(2)}.${"a".repeat(64)}`;

it("filters and labels orders in the admin API without persistent fixtures", async () => {
  const { app, store } = await createApp({ config, persistence: null });
  const admin = store.createUser({ name: "Order viewer", email: adminEmail, role: "ADMIN", permissions: ["orders:read"] });
  const token = signAccessToken({ sub: admin.id, role: admin.role, permissions: [] }, config.JWT_SECRET);
  const make = (status: string): StoredOrder => {
    const order = store.createOrder({ idempotencyKey: onlineKey(), status,
      lines: [{ variantId: "fixture", name: "Fixture item", sku: "FILTER-SKU", quantity: 3, unitPrice: 30, tax: 0 }],
      subtotal: 90, tax: 0, shipping: 10, discount: 0, total: 100, invoiceSnapshot: { contact },
    });
    order.createdAt = placed.toISOString();
    return order;
  };
  const partial = make("PACKED");
  partial.payment = { status: "CAPTURED", currency: "INR", amount: 33.33 };
  partial.parcels = [{ id: "parcel", createdAt: partial.createdAt, status: "SHIPPED", provider: "manual", events: [], items: [{ orderItemId: "line", name: "Fixture item", sku: "FILTER-SKU", quantity: 1 }] }];
  partial.workspace = orderWorkspace(withTag);
  const draft = make("CONFIRMED");
  draft.idempotencyKey = "older-draft";
  draft.history[0]!.source = "ADMIN_DRAFT";
  draft.payment = { status: "AUTHORIZED", currency: "INR", amount: 100 };
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}${path}`;
  const request = (query: string, authorization = `Bearer ${token}`) => fetch(`${base}?${query}`, { headers: { authorization } });
  try {
    const filters = "payment=PARTIALLY_PAID&fulfilment=PARTIALLY_FULFILLED&channel=ONLINE_STORE&tag=priority&customer=local_view%40example.test&from=2025-06-09&to=2025-06-09&search=FILTER-SKU";
    expect((await request(filters, "")).status).toBe(401);
    const matched = await request(filters);
    expect(matched.status).toBe(200);
    expect(matched.headers.get("cache-control")).toBe("private, no-store");
    expect((await matched.json()).data).toMatchObject({ pagination: { total: 1 }, items: [{ id: partial.id,
      orderView: { payment: "PARTIALLY_PAID", fulfilment: "PARTIALLY_FULFILLED", channel: "ONLINE_STORE" },
    }] });
    const fresh = await (await request("queue=new&channel=DRAFT_ORDER&payment=UNPAID&fulfilment=UNFULFILLED")).json();
    expect(fresh.data.items.map(({ id }: { id: string }) => id)).toEqual([draft.id]);
    expect((await request("payment=BOGUS")).status).toBe(400);
    expect((await request("fulfilment=FULFILLED&fulfilment=UNFULFILLED")).status).toBe(400);
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
});

it.skipIf(process.env.RUN_DB_TESTS !== "1")("applies all new views before paging with durable gateway, parcel and draft evidence", async () => {
  const persistence = new PrismaPersistence();
  const { db } = persistence;
  const prefix = `order-view-${randomUUID()}`;
  const productId = randomUUID();
  const categoryId = randomUUID();
  const input = { page: 1, pageSize: 1, search: prefix, archive: "all" as const, sort: "oldest" as const };
  const rows = (query: Partial<Parameters<typeof persistence.listAdminOrdersPage>[0]>) => persistence.listAdminOrdersPage({ ...input, ...query });
  try {
    const variant = await db.productVariant.create({ data: { sku: prefix, title: "Synthetic variant", price: 30, mrp: 30, weightGrams: 500, attributes: {},
      product: { create: { id: productId, slug: prefix, name: prefix, description: "", category: { create: { id: categoryId, name: prefix, slug: prefix } } } },
    } });
    const create = (suffix: string, status: "CONFIRMED" | "PACKED" | "DELIVERED", at = placed, archivedAt?: Date) => db.order.create({ data: {
      idempotencyKey: suffix === "one" || suffix === "two" ? onlineKey() : `${prefix}-${suffix}`, number: `${prefix}-${suffix}`, status, createdAt: at,
      subtotal: 90, tax: 0, shipping: 10, total: 100, archivedAt, addressSnapshot: { contact, paymentMethod: suffix === "cod" ? "cod" : "cashfree" }, workspace: withTag,
      items: { create: { variantId: variant.id, sku: prefix, name: prefix, quantity: 3, unitPrice: 30, tax: 0, attributes: {} } },
    }, include: { items: true } });
    const first = await create("one", "PACKED");
    const second = await create("two", "PACKED", new Date(placed.getTime() + 1000));
    const draft = await create("draft", "CONFIRMED");
    const delivered = await create("cod", "DELIVERED", placed, new Date());
    await db.draftOrder.create({ data: { status: "CONVERTED", placedOrderId: draft.id } });
    const pay = (orderId: string, status: "CAPTURED" | "AUTHORIZED", amount: number, gatewayTransactionId?: string) => db.payment.create({ data: {
      orderId, status, amount, currency: "INR", provider: "cashfree", idempotencyKey: randomUUID(), gatewayTransactionId,
    } });
    await Promise.all([pay(first.id, "CAPTURED", 33.33), pay(second.id, "CAPTURED", 60, "CAPTURE-1"), pay(second.id, "CAPTURED", 60, "CAPTURE-1"), pay(first.id, "AUTHORIZED", 100)]);
    const parcel = (order: typeof first, status: string, quantity: number) => db.shipment.create({ data: {
      orderId: order.id, provider: "manual", status, idempotencyKey: `parcel:${randomUUID()}`,
      allocations: { create: { orderItemId: order.items[0]!.id, quantity } },
    } });
    await Promise.all([parcel(first, "SHIPPED", 1), parcel(second, "DELIVERED", 2)]);
    const filters = { payment: "PARTIALLY_PAID", fulfilment: "PARTIALLY_FULFILLED", channel: "ONLINE_STORE", archive: "active", tag: "priority",
      from: placed, until: new Date(placed.getTime() + 86_400_000), customer: "local_view@example.test",
    } as const;
    const page1 = await rows(filters);
    const page2 = await rows({ ...filters, page: 2 });
    expect(page1.filteredTotal).toBe(2);
    expect(page1.orders.map(order => order.id)).toEqual([first.id]);
    expect(page2.orders.map(order => order.id)).toEqual([second.id]);
    expect(page1.views.get(first.id)).toEqual({ payment: "PARTIALLY_PAID", fulfilment: "PARTIALLY_FULFILLED", channel: "ONLINE_STORE" });
    expect((await rows({ ...filters, customer: "local%view@example.test" })).filteredTotal).toBe(0);
    expect((await rows({ queue: "new", channel: "DRAFT_ORDER", payment: "UNPAID", fulfilment: "UNFULFILLED" })).orders.map(order => order.id)).toEqual([draft.id]);
    expect((await rows({ archive: "archived", channel: "UNKNOWN", fulfilment: "FULFILLED" })).orders.map(order => order.id)).toEqual([delivered.id]);
    const shipped = await db.shipment.create({ data: { orderId: delivered.id, provider: "manual", status: "DELIVERED", idempotencyKey: `ship:${delivered.id}` } });
    await db.codRemittance.create({ data: { courier: "Fixture courier", courierKey: "fixture courier", reference: prefix, remittedDate: placed,
      sourceHash: "f".repeat(64), receivedMinor: 9500n, reconciledAt: placed, entries: { create: {
        awb: prefix, position: 0, collectedMinor: 10000n, feeMinor: 500n, orderId: delivered.id, shipmentId: shipped.id,
      } },
    } });
    expect(await persistence.readAdminOrderView(delivered.id)).toEqual({ payment: "PAID", fulfilment: "FULFILLED", channel: "UNKNOWN" });
  } finally {
    await db.codRemittance.deleteMany({ where: { reference: prefix } });
    await db.draftOrder.deleteMany({ where: { placedOrder: { number: { startsWith: prefix } } } });
    await db.shipment.deleteMany({ where: { order: { number: { startsWith: prefix } } } });
    await db.payment.deleteMany({ where: { order: { number: { startsWith: prefix } } } });
    await db.order.deleteMany({ where: { number: { startsWith: prefix } } });
    await db.product.deleteMany({ where: { id: productId } });
    await db.category.deleteMany({ where: { id: categoryId } });
    await persistence.disconnect();
  }
});
