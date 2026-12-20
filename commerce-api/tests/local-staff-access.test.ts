import { randomUUID } from "node:crypto";
import { once } from "node:events";
import sharp from "sharp";
import { afterAll, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import type { AppConfig } from "../src/config.js";
import { PrismaPersistence } from "../src/persistence.js";
import { AppError } from "../src/errors.js";
import { signAccessToken } from "../src/security.js";
import { staffPresets } from "../src/local-staff-contract.js";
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
const creds: Record<string, { email: string; sub: string }> = {
  ["a".repeat(120)]: { email: financeEmail, sub: `fixture-finance-${tagged}` },
  ["b".repeat(120)]: { email: otherEmail, sub: `fixture-other-${tagged}` },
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
  expect(Object.keys(staffPresets)).toHaveLength(13);
  expect(Object.values(staffPresets).every(permissions => !(permissions as readonly string[]).includes("*"))).toBe(true);
});

describe.skipIf(process.env.RUN_DB_TESTS !== "1")("local staff invitations", () => {
  it("tests invites, distinct verified sign-in, scope restrictions, profile history, logout, revocation and owner-only lifecycle", async () => {
    const persistence = new PrismaPersistence(), { db } = persistence;
    const ownerId = randomUUID(), customer = randomUUID(), roleId = randomUUID(), orderId = randomUUID();
    const fixtureEmail = `staff-customer-${tagged}@example.test`;
    const users = [ownerId, customer];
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
      async function call(path: string, method = "GET", token?: string, body?: unknown, options: { cookie?: string; origin?: string; disabled?: boolean; key?: string } = {}) {
        const host = (options.disabled ? disabledServer : server)!.address() as { port: number };
        const result = await fetch(`http://127.0.0.1:${host.port}/api/v1${path}`, {
          method, headers: {
            "content-type": "application/json", ...(options.origin && { origin: options.origin }),
            ...(token && { authorization: `Bearer ${token}` }), ...(options.cookie && { cookie: options.cookie }),
            ...(options.key && { "Idempotency-Key": options.key }),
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

      const invite = await call(directory, "POST", owner, { ...fields, email: financeEmail, role: { preset: "Finance Staff" } });
      expect(invite.status, JSON.stringify(invite.body)).toBe(201);
      expect(invite.body.data.status).toBe("INVITED");
      const customKeys = ["orders:read", "orders:refund", "workflow:approve"];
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

      await db.order.create({ data: { id: orderId, number: `STAFF-${tagged}`, userId: customer, idempotencyKey: orderId, status: "PAID", currency: "INR",
        subtotal: 100, tax: 0, shipping: 0, total: 100, addressSnapshot: {}, payments: { create: { provider: "cashfree", status: "CAPTURED", amount: 100,
          currency: "INR", externalId: orderId, idempotencyKey: orderId, gatewayTransactionId: orderId, verifiedAt: new Date() } },
      } });
      const requestPath = `/admin/orders/${orderId}/approvals`;
      const approval = await call(requestPath, "POST", staffToken, { type: "REFUND", reason: "Synthetic refund review", amountMinor: 3500 }, { key: randomUUID() });
      expect(approval.status, JSON.stringify(approval.body)).toBe(201);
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
      const removed = await call(path, "PATCH", owner, { ...patch, revision: activated.body.data.revision, status: "REMOVED" });
      expect(removed.status).toBe(200);
      expect(removed.body.data).toMatchObject({ status: "REMOVED", displayName: "Former staff", phone: null });
      expect((await call("/auth/me", "GET", managerToken)).status).toBe(401);
      expect((await call(auth, "POST", undefined, { credential: "a".repeat(120) })).status).toBe(403);
    } finally {
      for (const running of [server, disabledServer]) if (running) await new Promise<void>(resolve => running.close(() => resolve()));
      const fixtureMembers = await db.localStaffMember.findMany({ where: { email: { in: [financeEmail, otherEmail] } }, select: { id: true, userId: true } });
      const ids = [...new Set([...users, ...fixtureMembers.flatMap(item => item.userId ? [item.userId] : [])])];
      await db.auditLog.deleteMany({ where: { OR: [{ userId: { in: ids } }, { resourceId: { in: fixtureMembers.map(item => item.id) } }] } });
      await db.localSigninEvent.deleteMany({ where: { userId: { in: ids } } });
      await db.localStaffMember.deleteMany({ where: { email: { in: [financeEmail, otherEmail] } } });
      await db.orderApproval.deleteMany({ where: { orderId } });
      await db.payment.deleteMany({ where: { orderId } });
      await db.order.deleteMany({ where: { id: orderId } });
      await db.role.deleteMany({ where: { OR: [{ id: roleId }, { name: `Local custom staff · Reference reader ${tagged}` }] } });
      await db.user.deleteMany({ where: { id: { in: ids } } });
      await persistence.disconnect();
    }
  }, 60000);
});
