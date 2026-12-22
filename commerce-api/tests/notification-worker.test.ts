import { describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@prisma/client";
import type { AppConfig } from "../src/config.js";
import { SecretVault } from "../src/security.js";
import { processNotificationBatch } from "../src/notification-worker.js";
import { emailTemplateCatalog, transactionalEmailTemplates } from "../src/email-templates.js";
const config = { NODE_ENV: "test", INTEGRATION_ENCRYPTION_KEY: "x".repeat(32) } as AppConfig;
function fixture(configured = true, firstAttemptAt?: Date) {
  const notification = { id: "notification-1", template: "order.confirmed", channel: "EMAIL", destination: "buyer@example.com", payload: { ...emailTemplateCatalog.find(item => item.id === "order.confirmed")!.samplePayload, orderNumber: "PG-1" } as Record<string, unknown>, attempts: 0, firstAttemptAt };
  const update = vi.fn(async () => ({}));
  const query = vi.fn<(sql: TemplateStringsArray, ...values: unknown[]) => Promise<Array<{ id: string }>>>().mockResolvedValue([{ id: notification.id }]);
  const tx = { $queryRaw: query, notification: { updateMany: vi.fn(async () => ({ count: 1 })), findMany: vi.fn(async () => [notification]) } };
  const encrypted = Buffer.from(new SecretVault(config.INTEGRATION_ENCRYPTION_KEY).encrypt({ apiKey: "test-secret" }), "base64");
  const order = vi.fn(async () => ({ status: "CONFIRMED", addressSnapshot: { contact: { email: "buyer@example.com" } } }));
  const db = { $transaction: async (fn: (client: typeof tx) => unknown) => fn(tx), notification: { update }, order: { findUnique: order }, integrationConfig: { findFirst: vi.fn(async () => configured ? { encryptedCredentials: encrypted, publicConfig: { fromEmail: "orders@example.com", fromName: "Store" } } : null) } };
  return { db: db as unknown as PrismaClient, update, query, notification, tx, order, integration: db.integrationConfig.findFirst };
}
describe("notification delivery", () => {
  it("attaches a saved invoice to an eligible message and refuses to deliver a local preview", async () => {
    const f = fixture();
    f.notification.template = "order.invoice";
    const invoiceAttachment = Buffer.from("%PDF-1.3\nfixture").toString("base64");
    f.notification.payload = { manualOrderMessage: true, localPreview: false, orderId: "fixture-order", orderNumber: "PG-1", invoiceAttachment };
    const request = vi.fn<typeof fetch>(async () => new Response('{"id":"resend-id"}'));
    expect(await processNotificationBatch({ ...f, config, request })).toMatchObject({ sent: 1 });
    expect(JSON.parse(String(request.mock.calls[0]![1]?.body))).toMatchObject({ attachments: [{ filename: "invoice-PG-1.pdf", content: invoiceAttachment }] });
    f.notification.payload.localPreview = true;
    request.mockClear();
    expect(await processNotificationBatch({ ...f, config, request })).toMatchObject({ sent: 0, failed: 1 });
    expect(request).not.toHaveBeenCalled();
  });
  it("claims MySQL rows and sends a stable Resend idempotency key before marking SENT", async () => {
    const f = fixture(); const request = vi.fn(async () => new Response(JSON.stringify({ id: "resend-id" }), { status: 200 }));
    f.notification.payload.guestCheckout = true;
    expect(await processNotificationBatch({ ...f, config, request })).toMatchObject({ processed: 1, sent: 1 });
    expect(f.query.mock.calls[0]?.[0].join(" ")).toContain("`Notification`");
    const call = request.mock.calls[0] as unknown as [string, RequestInit];
    expect(call[0]).toBe("https://api.resend.com/emails");
    expect(call[1].headers).toMatchObject({ "idempotency-key": "notification-1" });
    const message = JSON.parse(String(call[1].body));
    expect(message).toMatchObject({ to: "buyer@example.com", subject: expect.stringContaining("PG-1") });
    expect(message.html).toContain("#622F2E");
    for (const part of [message.html, message.text]) {
      expect(part).toContain("PG-1");
      expect(part).toContain("Grand total");
      expect(part).toContain("sign in with your checkout email");
    }
    expect(f.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: "SENT", providerMessageId: "resend-id" }) }));
  });
  it("defers missing credentials without exhausting attempts or pretending mail was sent", async () => {
    const f = fixture(false); const request = vi.fn();
    expect(await processNotificationBatch({ ...f, config, request })).toMatchObject({ sent: 0, deferred: 1 });
    expect(request).not.toHaveBeenCalled();
    expect(f.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: "QUEUED", attempts: 0 }) }));
  });
  it("defers configured but unreadable credentials without leaking them or exhausting attempts", async () => {
    const f = fixture();
    f.integration.mockResolvedValue({ encryptedCredentials: Buffer.from("PRIVATE-INVALID-ENCRYPTED-CREDENTIALS"), publicConfig: { fromEmail: "orders@example.com", fromName: "Store" } });
    const request = vi.fn();
    expect(await processNotificationBatch({ ...f, config, request })).toMatchObject({ deferred: 1, sent: 0 });
    expect(request).not.toHaveBeenCalled();
    expect(f.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: "QUEUED", attempts: 0, error: "Email integration credentials require configuration review" }) }));
  });
  it("defers provider authorization errors for configuration review without spending delivery attempts", async () => {
    const f = fixture();
    expect(await processNotificationBatch({ ...f, config, request: async () => new Response('{"error":"PRIVATE-PROVIDER-DETAIL"}', { status: 403 }) })).toMatchObject({ deferred: 1, sent: 0 });
    expect(f.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: "QUEUED", attempts: 0, error: "Resend authorization or sender configuration requires attention" }) }));
  });
  it("does not resend an uncertain delivery after the provider idempotency window", async () => {
    const f = fixture(true, new Date(Date.now() - 24 * 60 * 60_000)); const request = vi.fn();
    expect(await processNotificationBatch({ ...f, config, request })).toMatchObject({ sent: 0, failed: 1 });
    expect(request).not.toHaveBeenCalled();
    expect(f.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: "FAILED", error: expect.stringContaining("safe idempotency window") }) }));
  });
  it.each([new Response("{}", { status: 500 }), new Response("{}", { status: 200 })])("retries provider failure or missing acknowledgment without marking SENT", async response => {
    const f = fixture();
    expect(await processNotificationBatch({ ...f, config, request: async () => response })).toMatchObject({ sent: 0, retried: 1 });
    expect(f.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: "QUEUED", attempts: 1 }) }));
  });

  it("claims and recovers only the explicit transactional email allowlist", async () => {
    const f = fixture();
    await processNotificationBatch({ ...f, config, request: async () => new Response('{"id":"resend-id"}') });
    expect(f.query.mock.calls[0]![0].join(" ")).toContain("`template` IN (");
    expect(f.query.mock.calls[0]![1]).toMatchObject({ values: transactionalEmailTemplates });
    expect(f.tx.notification.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ status: "PROCESSING", channel: "EMAIL", template: { in: transactionalEmailTemplates }, lockedAt: { lt: expect.any(Date) } }), data: { status: "QUEUED", lockedAt: null } }));
    expect(transactionalEmailTemplates).not.toContain("auth.mobile_otp");
  });

  it.each(["account.registered", "refund.pending", "support.reply"])("delivers an allowed %s template with the same stable message key", async template => {
    const f = fixture(); f.notification.template = template;
    f.notification.payload = structuredClone(emailTemplateCatalog.find(item => item.id === template)!.samplePayload);
    const request = vi.fn(async () => new Response('{"id":"resend-id"}'));
    expect(await processNotificationBatch({ ...f, config, request })).toMatchObject({ sent: 1 });
    expect((request.mock.calls[0] as unknown as [string, RequestInit])[1].headers).toMatchObject({ "idempotency-key": "notification-1" });
  });

  it.each(["unknown.template", "auth.mobile_otp"])("rejects a non-allowlisted %s row without calling an email provider", async template => {
    const f = fixture(); f.notification.template = template;
    const request = vi.fn();
    expect(await processNotificationBatch({ ...f, config, request })).toMatchObject({ sent: 0, failed: 1 });
    expect(request).not.toHaveBeenCalled(); expect(f.integration).not.toHaveBeenCalled();
  });

  it.each(["buyer@example.com\r\nBcc:hidden@example.com", "not-an-email"])("rejects unsafe recipient headers before any provider request", async destination => {
    const f = fixture(); f.notification.destination = destination;
    const request = vi.fn();
    expect(await processNotificationBatch({ ...f, config, request })).toMatchObject({ sent: 0, failed: 1 });
    expect(request).not.toHaveBeenCalled();
    expect(f.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: "FAILED", error: "Notification recipient or message identifier is invalid" }) }));
  });

  it("fails malformed template payloads instead of emailing fabricated zero charges", async () => {
    const f = fixture(); f.notification.payload = { orderNumber: "PG-1" };
    const request = vi.fn();
    expect(await processNotificationBatch({ ...f, config, request })).toMatchObject({ sent: 0, failed: 1 });
    expect(request).not.toHaveBeenCalled();
  });

  it("keeps network exception details and credentials out of persisted delivery errors", async () => {
    const f = fixture();
    expect(await processNotificationBatch({ ...f, config, request: async () => { throw new Error("Bearer PRIVATE-KEY buyer@example.com"); } })).toMatchObject({ retried: 1 });
    const errors = f.update.mock.calls.map(call => JSON.stringify(call));
    expect(errors.join("")).not.toMatch(/PRIVATE-KEY|buyer@example.com/);
    expect(f.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: "QUEUED", attempts: 1 }) }));
  });
});
