import crypto from "node:crypto";
import { afterAll, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import type { AppConfig } from "../src/config.js";
import { signAccessToken } from "../src/security.js";

const environment = vi.hoisted(() => {
  const previous = process.env.STORE_ADMIN_EMAIL;
  const email = "return-reports@example.test";
  process.env.STORE_ADMIN_EMAIL = email;
  return { previous, email };
});
afterAll(() => {
  if (environment.previous === undefined) delete process.env.STORE_ADMIN_EMAIL;
  else process.env.STORE_ADMIN_EMAIL = environment.previous;
});

const config: AppConfig = {
  NODE_ENV: "test", PORT: 0, DATABASE_URL: "mysql://unused", USE_DATABASE: false,
  JWT_SECRET: "test-return-report-access-secret-at-least-32-characters",
  JWT_REFRESH_SECRET: "test-return-report-refresh-secret-at-least-32-characters",
  INTEGRATION_ENCRYPTION_KEY: "test-return-report-vault-secret-at-least-32-characters",
  CORS_ORIGINS: "http://localhost:5190", TRUST_PROXY: "", UPLOAD_DIR: "uploads",
  PUBLIC_UPLOAD_BASE_URL: "http://localhost:4020/uploads",
};

it("counts return requests in India time and guards CSV downloads without returning customer or order details", async () => {
  const { app, store } = await createApp({ config, persistence: null });
  const admin = store.createUser({ name: "Return reports admin", email: environment.email, role: "ADMIN", permissions: ["returns:read"] });
  const customer = store.createUser({ name: "Private buyer", email: "private-buyer@example.test", role: "CUSTOMER", permissions: [] });
  const auth = (user: typeof admin | typeof customer) => signAccessToken({ sub: user.id, role: user.role, permissions: ["*"] }, config.JWT_SECRET);
  const from = "2041-01-01T18:30:00.000Z", last = "2041-01-02T18:29:59.999Z", after = "2041-01-02T18:30:00.000Z";
  for (const [status, createdAt] of [["REQUESTED", from], ["REQUESTED", last], ["REFUNDED", last], ["REJECTED", after], ["=PRIVATE-UNKNOWN-STATUS", last]] as const) {
    const id = crypto.randomUUID();
    store.returns.set(id, { id, orderId: "PRIVATE-ORDER-ID", userId: customer.id, reason: "PRIVATE-DESCRIPTION", notes: "PRIVATE-NOTES", status, createdAt });
  }
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const reportUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/v1/admin/returns/report`;
  const dates = "from=2041-01-02&to=2041-01-02";
  const request = (actor?: typeof admin | typeof customer, query = dates, csv = false) => fetch(`${reportUrl}${csv ? "/export" : ""}?${query}`, { headers: actor ? { authorization: `Bearer ${auth(actor)}` } : {} });
  try {
    expect((await request()).status).toBe(401);
    expect((await request(customer)).status).toBe(403);
    expect((await request(admin, dates, true)).status).toBe(403);
    expect((await request(admin, "from=2041-01-01&to=2041-04-04")).status).toBe(400);
    expect((await request(admin, `${dates}&status=DELIVERED`)).status).toBe(400);
    const response = await request(admin);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    const text = await response.text();
    expect(text).not.toContain("PRIVATE-");
    expect(text).not.toContain(customer.id);
    expect(JSON.parse(text).data).toMatchObject({ total: 4, states: expect.arrayContaining([
      expect.objectContaining({ state: "REQUESTED", count: 2 }), expect.objectContaining({ state: "REFUNDED", count: 1 }),
      expect.objectContaining({ state: "REJECTED", count: 0 }), expect.objectContaining({ state: "OTHER", count: 1 }),
    ]) });

    admin.permissions.push("returns:export");
    const csv = await request(admin, `${dates}&status=REFUNDED`, true);
    expect(csv.status).toBe(200);
    expect(csv.headers.get("content-disposition")).toContain("pikaanghana-returns-report.csv");
    expect((await csv.text()).trim().split("\r\n")).toEqual([
      "Requested from (IST),Requested through (IST),Current status,Return requests",
      "2041-01-02,2041-01-02,Refunded,1",
    ]);
    expect(store.auditLogs[0]).toMatchObject({ actor: admin.id, action: "returns.report_exported", after: { status: "REFUNDED", count: 1 } });
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});
