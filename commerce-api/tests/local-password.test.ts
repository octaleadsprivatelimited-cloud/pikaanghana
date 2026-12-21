import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import type { Request } from "express";
import jwt from "jsonwebtoken";
import { afterAll, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import type { AppConfig } from "../src/config.js";
import { localPasswordOwnerPath, localPasswordPath } from "../src/local-password-contract.js";
import { eraseLocalPassword, isLocalPasswordRequest, passwordEnrollment } from "../src/local-password.js";
import { PrismaPersistence } from "../src/persistence.js";
import { signAccessToken } from "../src/security.js";

const identity = vi.hoisted(() => {
  const previous = process.env.STORE_ADMIN_EMAIL;
  const owner = `local-password-owner-${Math.random().toString(16).slice(2)}@gmail.com`;
  process.env.STORE_ADMIN_EMAIL = owner;
  return { previous, owner };
});
afterAll(() => {
  if (identity.previous === undefined) delete process.env.STORE_ADMIN_EMAIL;
  else process.env.STORE_ADMIN_EMAIL = identity.previous;
});

const passwordA = "Synthetic alpha fixture 849";
const passwordB = "Synthetic bravo fixture 169";
const passwordC = "Synthetic charlie fixture 754";
const confirmed = true;
const appConfig: AppConfig = {
  NODE_ENV: "test", PORT: 0, DATABASE_URL: process.env.DATABASE_URL || "mysql://fixture@127.0.0.1/db", USE_DATABASE: true,
  JWT_SECRET: "synthetic-password-test-signing-key-000001", JWT_REFRESH_SECRET: "synthetic-password-test-refresh-key-000001",
  LOCAL_PASSWORD_AUTH: "true", LOCAL_STAFF_ACCESS: "true", CORS_ORIGINS: "http://localhost:5190", TRUST_PROXY: "",
  INTEGRATION_ENCRYPTION_KEY: "synthetic-password-test-vault-000001", UPLOAD_DIR: "uploads",
  PUBLIC_UPLOAD_BASE_URL: "http://localhost:5190/uploads", MOBILE_OTP_ENABLED: "false", GOOGLE_AUTH_ENABLED: "false",
};
const passwordToken = (at: string) => jwt.decode(at) as { authMethod: string; sessionFamily: string; authVersion: number };
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const ownerGoogleTime = () => Math.floor(Date.now() / 1000);

it("keeps local fixture credentials behind a direct loopback and password policy", () => {
  const req = { socket: { remoteAddress: "127.0.0.1" }, get: (field: string) => field === "host" ? "localhost:5190" : "http://localhost:5190" } as unknown as Request;
  expect(isLocalPasswordRequest(appConfig, req)).toBe(true);
  expect(isLocalPasswordRequest({ ...appConfig, NODE_ENV: "production" }, req)).toBe(false);
  expect(isLocalPasswordRequest({ ...appConfig, LOCAL_PASSWORD_AUTH: "false" }, req)).toBe(false);
  expect(isLocalPasswordRequest({ ...appConfig, DATABASE_URL: "mysql://fixture@store.example.test/db" }, req)).toBe(false);
  expect(passwordEnrollment.safeParse({ password: "Password123456!", confirmed }).success).toBe(false);
  expect(passwordEnrollment.safeParse({ password: passwordA, confirmed }).success).toBe(true);
});

it.skipIf(process.env.RUN_DB_TESTS !== "1")("registers synthetic customer credentials and verifies isolated login, secure outbox, reset and session revocation", async () => {
  const persistence = new PrismaPersistence(), { db } = persistence;
  const ownerId = randomUUID(), roleId = randomUUID(), tag = ownerId.slice(0, 10);
  const email = `store-fixture-${tag}@example.test`, notRegistered = `unregistered-${tag}@example.test`;
  const userIds: string[] = [ownerId], attemptSettings: string[] = [];
  let server: ReturnType<Awaited<ReturnType<typeof createApp>>["app"]["listen"]> | undefined;
  let disabledServer: typeof server;
  try {
    await db.user.create({ data: { id: ownerId, role: "ADMIN", email: identity.owner, name: "Synthetic owner", authVersion: 0 } });
    const wildcard = await db.permission.upsert({ where: { key: "*" }, update: {}, create: { key: "*" } });
    await db.role.create({ data: { id: roleId, name: `Local password test owner ${tag}`, assignments: { create: { userId: ownerId } },
      permissions: { create: { permissionId: wildcard.id } } } });
    const family = randomUUID();
    await db.session.create({ data: { userId: ownerId, familyId: family, tokenHash: randomUUID(), expiresAt: new Date(Date.now() + 300_000) } });
    const owner = signAccessToken({ sub: ownerId, role: "ADMIN", permissions: ["*"], authTime: ownerGoogleTime(), authMethod: "GOOGLE", sessionFamily: family }, appConfig.JWT_SECRET);
    const passwordOwner = signAccessToken({ sub: ownerId, role: "ADMIN", permissions: ["*"], authTime: ownerGoogleTime(), authMethod: "PASSWORD", sessionFamily: family }, appConfig.JWT_SECRET);
    const active = await createApp({ config: appConfig, persistence });
    const disabled = await createApp({ config: { ...appConfig, LOCAL_PASSWORD_AUTH: "false" }, persistence });
    server = active.app.listen(0, "127.0.0.1");
    disabledServer = disabled.app.listen(0, "127.0.0.1");
    await Promise.all([once(server, "listening"), once(disabledServer, "listening")]);
    async function call(path: string, method = "GET", body?: object, params: { bearer?: string; cookie?: string; disabled?: boolean } = {}) {
      const port = ((params.disabled ? disabledServer : server)!.address() as { port: number }).port;
      const response = await fetch(`http://127.0.0.1:${port}${path}`, { method, headers: {
        "content-type": "application/json", ...(params.bearer && { authorization: `Bearer ${params.bearer}` }),
        ...(params.cookie && { cookie: params.cookie }),
      }, ...(body && { body: JSON.stringify(body) }) });
      return { status: response.status, body: await response.json(), private: response.headers.get("cache-control"),
        cookie: response.headers.get("set-cookie")?.split(";")[0] };
    }
    async function takeLink(purpose: "REGISTER" | "RECOVER") {
      const queue = await call(localPasswordOwnerPath, "GET", undefined, { bearer: owner });
      expect(queue.status, JSON.stringify(queue.body)).toBe(200);
      const message = queue.body.data.find((row: { email: string; purpose: string }) => row.email === email && row.purpose === purpose);
      expect(message).toBeTruthy();
      const encrypted = await db.setting.findUniqueOrThrow({ where: { key: `local-password:delivery:${message.id}` }, select: { value: true, encrypted: true } });
      expect(encrypted.encrypted).toBe(true);
      const revealed = await call(`${localPasswordOwnerPath}/reveal`, "POST", { id: message.id, confirmed }, { bearer: owner });
      expect(revealed.status, JSON.stringify(revealed.body)).toBe(200);
      const token: string = revealed.body.data.token;
      expect(revealed.private).toBe("private, no-store");
      expect(JSON.stringify(encrypted.value)).not.toContain(token);
      expect((await call(`${localPasswordOwnerPath}/reveal`, "POST", { id: message.id, confirmed }, { bearer: owner })).status).toBe(409);
      attemptSettings.push(`local-password:challenge:${hash(token)}`, `local-password:delivery:${message.id}`);
      return { token, row: message };
    }
    const login = (password: string, at = email) => call(`${localPasswordPath}/login`, "POST", { email: at, password });
    expect((await call("/api/v1/auth/providers")).body.data.password.enabled).toBe(true);
    expect((await call("/api/v1/auth/providers", "GET", undefined, { disabled: true })).body.data.password?.enabled ?? false).toBe(false);
    expect((await call(`${localPasswordPath}/register/request`, "POST", { email, confirmed }, { disabled: true })).status).toBe(404);
    expect((await call(localPasswordOwnerPath)).status).toBe(401);
    expect((await call(localPasswordOwnerPath, "GET", undefined, { bearer: passwordOwner })).status).toBe(403);
    const request = await call(`${localPasswordPath}/register/request`, "POST", { email, confirmed });
    expect(request).toMatchObject({ status: 202, body: { data: { accepted: true } }, private: "private, no-store" });
    expect(await db.user.findUnique({ where: { email } })).toBeNull();
    const registration = await takeLink("REGISTER");
    const placed = await call(`${localPasswordPath}/register/confirm`, "POST", {
      token: registration.token, password: passwordA, displayName: "Synthetic shopper", confirmed,
    });
    expect(placed.status, JSON.stringify(placed.body)).toBe(201);
    const account = await db.user.findUniqueOrThrow({ where: { email }, select: { id: true, authVersion: true, role: true } });
    userIds.push(account.id);
    expect(account.role).toBe("CUSTOMER");
    const hashRecord = await db.setting.findUniqueOrThrow({ where: { key: `local-password:credential:${account.id}` } });
    expect(hashRecord.value).toMatchObject({ version: 1, digest: expect.stringMatching(/^[a-f0-9]{64}$/), salt: expect.stringMatching(/^[a-f0-9]{32}$/) });
    expect(JSON.stringify(hashRecord.value)).not.toContain(passwordA);
    expect((await call(`${localPasswordPath}/register/confirm`, "POST", {
      token: registration.token, password: passwordA, displayName: "Synthetic shopper", confirmed,
    })).status).toBe(409);
    expect((await login(passwordB)).status).toBe(401);
    const signed = await login(passwordA);
    expect(signed.status, JSON.stringify(signed.body)).toBe(200);
    const access = signed.body.data.accessToken;
    expect(passwordToken(access).authMethod).toBe("PASSWORD");
    expect((await call("/api/v1/auth/me", "GET", undefined, { bearer: access })).body.data.id).toBe(account.id);
    expect((await call("/api/v1/auth/me", "GET", undefined, { bearer: access, disabled: true })).status).toBe(401);
    const rotated = await call("/api/v1/auth/refresh", "POST", undefined, { cookie: signed.cookie });
    expect(rotated.status, JSON.stringify(rotated.body)).toBe(200);
    expect(passwordToken(rotated.body.data.accessToken)).toMatchObject({ authMethod: "PASSWORD", sessionFamily: passwordToken(access).sessionFamily });
    const changed = await call(`${localPasswordPath}/change`, "POST", { currentPassword: passwordA, newPassword: passwordB, confirmed }, { bearer: rotated.body.data.accessToken });
    expect(changed.status, JSON.stringify(changed.body)).toBe(200);
    expect((await call("/api/v1/auth/me", "GET", undefined, { bearer: access })).status).toBe(401);
    expect((await call("/api/v1/auth/refresh", "POST", undefined, { cookie: rotated.cookie })).status).toBe(401);
    const current = await login(passwordB);
    expect(current.status, JSON.stringify(current.body)).toBe(200);
    const found = await call(`${localPasswordPath}/recovery/request`, "POST", { email, confirmed });
    const absent = await call(`${localPasswordPath}/recovery/request`, "POST", { email: notRegistered, confirmed });
    expect(found).toEqual(absent);
    const recovery = await takeLink("RECOVER");
    const recoveryResults = await Promise.all([1, 2].map(() => call(`${localPasswordPath}/recovery/confirm`, "POST",
      { token: recovery.token, password: passwordC, confirmed })));
    expect(recoveryResults.map(row => row.status).sort(), JSON.stringify(recoveryResults)).toEqual([200, 409]);
    expect((await call("/api/v1/auth/refresh", "POST", undefined, { cookie: current.cookie })).status).toBe(401);
    expect((await login(passwordB)).status).toBe(401);
    expect((await login(passwordC)).status).toBe(200);
    expect((await db.user.findUniqueOrThrow({ where: { id: account.id }, select: { authVersion: true } })).authVersion).toBe(3);
    expect(await db.authIdentity.count({ where: { userId: account.id } })).toBe(0);
    const remaining = await db.setting.findUnique({ where: { key: `local-password:delivery:${recovery.row.id}` } });
    expect(remaining).toBeNull();
    await db.$transaction(tx => eraseLocalPassword(tx, { id: account.id, email }));
    expect(await db.setting.findUnique({ where: { key: `local-password:credential:${account.id}` } })).toBeNull();
  } finally {
    for (const running of [server, disabledServer]) if (running) await new Promise<void>(resolve => running.close(() => resolve()));
    const fixture = await db.user.findUnique({ where: { email }, select: { id: true } });
    if (fixture) userIds.push(fixture.id);
    for (const id of [...new Set(userIds)]) {
      await db.$transaction(tx => eraseLocalPassword(tx, { id, email: id === ownerId ? identity.owner : email }));
    }
    await db.setting.deleteMany({ where: { key: { in: attemptSettings } } });
    await db.auditLog.deleteMany({ where: { userId: { in: userIds } } });
    await db.role.deleteMany({ where: { id: roleId } });
    await db.user.deleteMany({ where: { id: { in: userIds } } });
    await persistence.disconnect();
  }
}, 35_000);
