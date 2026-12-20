import crypto from "node:crypto";
import type { Server } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import type { AppConfig } from "../src/config.js";
import { manualReimbursementSource, noReimbursementCompletionSource } from "../src/manual-reimbursements.js";
import { signAccessToken } from "../src/security.js";
import { CommerceStore } from "../src/store.js";

const config: AppConfig = {
  NODE_ENV: "test", PORT: 4020, DATABASE_URL: "mysql://unused",
  JWT_SECRET: "test-reimbursement-access-secret-at-least-32-characters",
  JWT_REFRESH_SECRET: "test-reimbursement-refresh-secret-at-least-32-characters",
  INTEGRATION_ENCRYPTION_KEY: "test-reimbursement-encryption-key-at-least-32-characters",
  CORS_ORIGINS: "http://localhost:5190", TRUST_PROXY: "", USE_DATABASE: false,
  UPLOAD_DIR: "uploads", PUBLIC_UPLOAD_BASE_URL: "http://localhost:4020/uploads",
};
const servers: Server[] = [];
afterEach(async () => { await Promise.all(servers.splice(0).map(server => new Promise<void>(resolve => server.close(() => resolve())))); });

async function fixture() {
  const store = new CommerceStore(), providerRequest = vi.fn(async () => { throw new Error("No external operation is permitted in this flow"); });
  const { app } = await createApp({ config, store, persistence: null, providerRequest });
  const admin = store.createUser({ email: "pikaanghana.admin.fixture@gmail.com", name: "Returns admin", role: "ADMIN", permissions: ["*"] });
  const owner = store.createUser({ email: "return-owner@example.com", name: "Return owner", role: "CUSTOMER", permissions: [] });
  const other = store.createUser({ email: "other-return-owner@example.com", name: "Other buyer", role: "CUSTOMER", permissions: [] });
  const variant = store.listProducts()[0]!.variants[0]!;
  const order = store.createOrder({ userId: owner.id, status: "DELIVERED", lines: [{ variantId: variant.id, name: "Returned kurta", sku: variant.sku, quantity: 2, unitPrice: 100, tax: 10 }],
    subtotal: 200, tax: 10, shipping: 20, discount: 20, total: 210, idempotencyKey: crypto.randomUUID(), payment: null,
    invoiceSnapshot: { paymentMethod: "cod", contact: { email: owner.email } } });
  const tokens = Object.fromEntries([admin, owner, other].map(user => [user.id, signAccessToken({ sub: user.id, role: user.role, permissions: user.permissions }, config.JWT_SECRET)]));
  const server = app.listen(0); servers.push(server); await new Promise<void>(resolve => server.once("listening", resolve));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const call = async (path: string, method = "GET", body?: unknown, actor: typeof owner | null = owner, key = crypto.randomUUID()) => {
    const response = await fetch(base + path, { method, headers: { "content-type": "application/json", "idempotency-key": key, ...(actor ? { authorization: `Bearer ${tokens[actor.id]}` } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const text = await response.text(); return { status: response.status, body: JSON.parse(text) as any, text };
  };
  const receive = async (quantity?: number) => {
    const created = await call("/api/v1/account/returns", "POST", { orderId: order.id, reason: "The selected garment has a defect", ...(quantity === undefined ? {} : { items: [{ variantId: variant.id, quantity }] }) });
    expect(created.status).toBe(201);
    const id = created.body.data.id;
    expect((await call(`/api/v1/admin/returns/${id}`, "PATCH", { status: "APPROVED" }, admin)).status).toBe(200);
    expect((await call(`/api/v1/admin/returns/${id}`, "PATCH", { status: "RECEIVED" }, admin)).status).toBe(200);
    return id as string;
  };
  return { store, admin, owner, other, variant, order, providerRequest, call, receive };
}

describe("manual COD reimbursement records", () => {
  it("records partial external reimbursements, preserves delivery charges, replays safely and permits the remaining purchased units", async () => {
    const { store, admin, order, variant, providerRequest, call, receive } = await fixture();
    const id = await receive(1), path = `/api/v1/admin/returns/${id}/reimbursements`;
    expect((await call(`/api/v1/admin/returns/${id}/complete-without-reimbursement`, "POST", { reason: "A positive reimbursement is still due", confirmedNoReimbursementDue: true }, admin)).status).toBe(409);
    const detail = await call(`/api/v1/admin/returns/${id}`, "GET", undefined, admin);
    expect(detail.body.data.manualReimbursement).toMatchObject({ available: true, eligibleAmount: 95, remainingAmount: 95, recordedAmount: 0 });
    const input = { amount: 40, reference: "PRIVATE-BANK-REFERENCE-1", reason: "PRIVATE-ADMIN-REIMBURSEMENT-NOTE", confirmedReimbursed: true };
    const key = crypto.randomUUID(), first = await call(path, "POST", input, admin, key);
    expect(first.status).toBe(201);
    expect(first.body.data).toMatchObject({ status: "RECEIVED", manualReimbursement: { recordedAmount: 40, remainingAmount: 55 } });
    const repeat = await call(path, "POST", input, admin, key);
    expect(repeat.status).toBe(200); expect(repeat.body.data.manualReimbursement.records).toHaveLength(1);
    expect((await call(path, "POST", { ...input, amount: 41 }, admin, key)).body.error.code).toBe("IDEMPOTENCY_CONFLICT");
    expect((await call(path, "POST", { ...input, amount: 56, reference: "new-reference" }, admin)).status).toBe(422);
    expect((await call(path, "POST", { ...input, amount: 1 }, admin)).body.error.code).toBe("REIMBURSEMENT_REFERENCE_EXISTS");
    const completed = await call(path, "POST", { ...input, amount: 55, reference: "PRIVATE-BANK-REFERENCE-2" }, admin);
    expect(completed.body.data).toMatchObject({ status: "REFUNDED", manualReimbursement: { recordedAmount: 95, remainingAmount: 0 } });
    expect(order.payment).toBeNull(); expect(order.status).toBe("RETURNED");
    const ownerView = await call("/api/v1/account/returns");
    expect(ownerView.body.data[0].reimbursement).toMatchObject({ method: "MANUAL_COD", amount: 95, status: "RECORDED" });
    expect(ownerView.text).not.toMatch(/PRIVATE-BANK|PRIVATE-ADMIN|operationKey|bodyHash|recordedBy/);
    const orders = await call("/api/v1/account/orders");
    expect(orders.body.data[0].returnEligibility).toMatchObject({ eligible: true, remainingItems: [{ variantId: variant.id, quantity: 1 }] });
    expect((await call("/api/v1/account/returns", "POST", { orderId: order.id, reason: "Exceeds remaining quantity", items: [{ variantId: variant.id, quantity: 2 }] })).status).toBe(422);
    const secondId = await receive();
    expect(store.returns.get(secondId)!.items![0]!.quantity).toBe(1);
    expect((await call(`/api/v1/admin/returns/${secondId}/reimbursements`, "POST", { ...input, amount: 95, reference: "PRIVATE-BANK-REFERENCE-3" }, admin)).status).toBe(201);
    expect((await call("/api/v1/account/orders")).body.data[0].returnEligibility).toMatchObject({ eligible: false, remainingItems: [] });
    expect(store.orders.get(order.id)!.history.filter(event => event.source === manualReimbursementSource)).toHaveLength(3);
    expect(providerRequest).not.toHaveBeenCalled();
  });

  it("requires staff refund permission, explicit confirmation, a received COD return and correct customer ownership", async () => {
    const { admin, other, order, call, receive, providerRequest } = await fixture();
    expect((await call("/api/v1/account/returns", "POST", { orderId: order.id, reason: "Another buyer's private order" }, other)).status).toBe(404);
    const id = await receive(1), path = `/api/v1/admin/returns/${id}/reimbursements`;
    const input = { amount: 95, reference: "REFUND-OWNERSHIP-TEST", reason: "Completed external reimbursement", confirmedReimbursed: true };
    expect((await call(path, "POST", input, null)).status).toBe(401);
    expect((await call(path, "POST", input)).status).toBe(403);
    admin.permissions = ["returns:update"];
    expect((await call(path, "POST", input, admin)).status).toBe(403);
    admin.permissions = ["*"];
    expect((await call(path, "POST", { ...input, confirmedReimbursed: false }, admin)).status).toBe(400);
    expect((await call(path, "POST", { ...input, amount: 1.001 }, admin)).status).toBe(400);
    const historyBefore = order.history.length;
    for (const amount of [1e-10, 1e-8, 0.001, Number.MIN_VALUE]) expect((await call(path, "POST", { ...input, amount }, admin)).status).toBe(400);
    expect(order.history).toHaveLength(historyBefore);
    expect(order.invoiceSnapshot!.manualReimbursement).toBeUndefined();
    order.payment = { provider: "cashfree", status: "CAPTURED", externalId: "online-reference", amount: 210, currency: "INR" };
    expect((await call(path, "POST", input, admin)).status).toBe(409);
    expect((await call("/api/v1/account/returns", "GET", undefined, other)).body.data).toEqual([]);
    expect(providerRequest).not.toHaveBeenCalled();
  });

  it("allocates the final cent remainder across split returns without reimbursing any delivery charge", async () => {
    const { order, admin, call, receive } = await fixture();
    Object.assign(order, { subtotal: 0.15, discount: 0.01, tax: 0, shipping: 1, total: 1.14 });
    Object.assign(order.lines[0]!, { quantity: 3, unitPrice: 0.05, tax: 0 });
    let recorded = 0;
    for (const amount of [0.05, 0.05, 0.04]) {
      const id = await receive(1);
      const before = await call(`/api/v1/admin/returns/${id}`, "GET", undefined, admin);
      expect(before.body.data.manualReimbursement.remainingAmount).toBe(amount);
      const result = await call(`/api/v1/admin/returns/${id}/reimbursements`, "POST", { amount, reference: crypto.randomUUID(), reason: "Previously completed external reimbursement", confirmedReimbursed: true }, admin);
      expect(result.status).toBe(201); expect(result.body.data.status).toBe("REFUNDED");
      recorded = Math.round((recorded + amount) * 100) / 100;
    }
    expect(recorded).toBe(0.14);
    expect(order.invoiceSnapshot!.manualReimbursement).toMatchObject({ amount: 0.14 });
    expect(order.shipping).toBe(1);
  });

  it("explicitly completes zero-due returns without a zero money record and unblocks remaining units", async () => {
    const { store, order, admin, call, receive, providerRequest } = await fixture();
    Object.assign(order, { discount: 200, tax: 0, total: 20 }); order.lines[0]!.tax = 0;
    const firstId = await receive(1), path = `/api/v1/admin/returns/${firstId}/complete-without-reimbursement`;
    expect((await call(`/api/v1/admin/returns/${firstId}`, "GET", undefined, admin)).body.data.manualReimbursement).toMatchObject({ canCompleteWithoutReimbursement: true, eligibleAmount: 0, remainingAmount: 0, recordedAmount: 0 });
    const input = { reason: "PRIVATE-ZERO-DUE-CLOSURE-REASON", confirmedNoReimbursementDue: true }, key = crypto.randomUUID();
    expect((await call(path, "POST", input)).status).toBe(403);
    expect((await call(path, "POST", { ...input, confirmedNoReimbursementDue: false }, admin)).status).toBe(400);
    expect((await call(path, "POST", { ...input, amount: 0 }, admin)).status).toBe(400);
    expect((await call(path, "POST", input, admin, key)).body.data.status).toBe("COMPLETED");
    expect((await call(path, "POST", input, admin, key)).status).toBe(200);
    expect((await call(path, "POST", { ...input, reason: "Changed completion details" }, admin, key)).status).toBe(409);
    expect(order.payment).toBeNull(); expect(order.invoiceSnapshot!.manualReimbursement).toBeUndefined();
    const owner = await call("/api/v1/account/returns");
    expect(owner.body.data[0]).toMatchObject({ status: "COMPLETED", reimbursement: null });
    expect(owner.text).not.toContain(input.reason);
    expect((await call("/api/v1/account/orders")).body.data[0].returnEligibility).toMatchObject({ eligible: true, remainingItems: [{ variantId: order.lines[0]!.variantId, quantity: 1 }] });
    const secondId = await receive(1);
    expect((await call(`/api/v1/admin/returns/${secondId}/complete-without-reimbursement`, "POST", input, admin)).status).toBe(201);
    const history = store.orders.get(order.id)!.history;
    expect(history.filter(event => event.source === manualReimbursementSource)).toHaveLength(0);
    expect(history.filter(event => event.source === noReimbursementCompletionSource)).toHaveLength(2);
    expect((await call("/api/v1/account/orders")).body.data[0].returnEligibility).toMatchObject({ eligible: false, remainingItems: [] });
    expect(providerRequest).not.toHaveBeenCalled();
  });
});
