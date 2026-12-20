import crypto from "node:crypto";
import type { Server } from "node:http";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import type { AppConfig } from "../src/config.js";
import type { GoogleClaims, PhoneClaims } from "../src/firebase-auth.js";
import { PrismaPersistence } from "../src/persistence.js";

describe.skipIf(process.env.RUN_DB_TESTS !== "1")("durable phone customer identities", () => {
  let db: PrismaPersistence;
  let phone: string, otherPhone: string, subject: string, email: string;
  const servers: Server[] = [];
  const config: AppConfig = { NODE_ENV: "test", PORT: 0, DATABASE_URL: process.env.DATABASE_URL || "mysql://unused", USE_DATABASE: true,
    JWT_SECRET: "phone-db-access-secret-at-least-32-characters", JWT_REFRESH_SECRET: "phone-db-refresh-secret-at-least-32-characters", INTEGRATION_ENCRYPTION_KEY: "phone-db-vault-secret-at-least-32-characters", CORS_ORIGINS: "http://localhost:5190", TRUST_PROXY: "", UPLOAD_DIR: "uploads", PUBLIC_UPLOAD_BASE_URL: "http://localhost:4020/uploads",
    FIREBASE_PROJECT_ID: "test-commerce", FIREBASE_API_KEY: "AIza" + "x".repeat(30), FIREBASE_AUTH_DOMAIN: "test-commerce.firebaseapp.com", MOBILE_OTP_ENABLED: "true" };
  async function client(verifiedPhone = phone, verifiedSubject = subject) {
    const now = () => Math.floor(Date.now() / 1000);
    const phoneVerifier = async (): Promise<PhoneClaims> => ({ sub: verifiedSubject, phone: verifiedPhone, aud: "test-commerce", iss: "https://securetoken.google.com/test-commerce", auth_time: now(), exp: now() + 3600 });
    const googleVerifier = async (): Promise<GoogleClaims> => ({ sub: "google-" + subject, email, email_verified: true, aud: "test-commerce", iss: "https://securetoken.google.com/test-commerce", auth_time: now(), exp: now() + 3600 });
    const { app } = await createApp({ config, persistence: db, phoneVerifier, googleVerifier });
    const server = app.listen(0); servers.push(server); await new Promise<void>(resolve => server.once("listening", resolve));
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    return async (path: string, body?: unknown, token?: string, method = body === undefined ? "GET" : "POST") => {
      const response = await fetch(base + path, { method, headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      return { status: response.status, body: await response.json() };
    };
  }
  beforeEach(() => {
    db = new PrismaPersistence(); subject = crypto.randomUUID(); email = `phone-${subject}@example.com`;
    const number = crypto.randomInt(10000000, 89999999).toString(); phone = `+9171${number}`; otherPhone = `+9172${number}`;
  });
  afterEach(async () => {
    await Promise.all(servers.splice(0).map(server => new Promise<void>(resolve => server.close(() => resolve()))));
    const users = await db.db.user.findMany({ where: { OR: [{ mobile: { in: [phone, otherPhone] } }, { email }] }, select: { id: true } });
    const ids = users.map(user => user.id);
    await db.db.auditLog.deleteMany({ where: { userId: { in: ids } } });
    await db.db.user.deleteMany({ where: { id: { in: ids } } });
    await db.disconnect();
  });
  it("serializes concurrent first sign-in and reloads the nullable-email identity in a fresh instance", async () => {
    const [first, second] = await Promise.all([client(), client()]);
    const results = await Promise.all([first("/api/v1/auth/mobile", { credential: "x".repeat(120) }), second("/api/v1/auth/mobile", { credential: "x".repeat(120) })]);
    expect(results.map(result => result.status)).toEqual([200, 200]);
    const id = results[0]!.body.data.user.id;
    expect(results[1]!.body.data.user).toMatchObject({ id, email: null, mobile: phone, role: "CUSTOMER" });
    expect(await db.db.user.count({ where: { mobile: phone } })).toBe(1);
    expect(await db.db.authIdentity.findUnique({ where: { provider_subject: { provider: "firebase-phone", subject: `test-commerce:${subject}` } } })).toMatchObject({ userId: id, mobile: phone, email: null, audience: "test-commerce" });
    const fresh = await client();
    expect((await fresh("/api/v1/auth/mobile", { credential: "x".repeat(120) })).body.data.user.id).toBe(id);
  });
  it("requires explicit linking for a pre-existing contact number and cannot attach another account's identity", async () => {
    const owner = await db.db.user.create({ data: { name: "Existing contact", email, mobile: phone } });
    const first = await client();
    expect((await first("/api/v1/auth/mobile", { credential: "x".repeat(120) })).status).toBe(409);
    const google = await first("/api/v1/auth/google", { credential: "x".repeat(120) });
    // Third-party emails are not silently migrated into Google identities.
    expect(google.status).toBe(409);
    const { signAccessToken } = await import("../src/security.js");
    const token = signAccessToken({ sub: owner.id, role: "CUSTOMER", permissions: [], authTime: Math.floor(Date.now() / 1000) }, config.JWT_SECRET);
    expect((await first("/api/v1/account/auth/mobile/link", { credential: "x".repeat(120) }, token)).status).toBe(200);
    const login = await first("/api/v1/auth/mobile", { credential: "x".repeat(120) });
    expect(login.body.data.user.id).toBe(owner.id);
    const attacker = await client(otherPhone, "attacker-" + subject);
    const attackerLogin = await attacker("/api/v1/auth/mobile", { credential: "x".repeat(120) });
    expect((await first("/api/v1/account/auth/mobile/link", { credential: "x".repeat(120) }, attackerLogin.body.data.accessToken)).status).toBe(409);
    expect(await db.db.authIdentity.count({ where: { userId: owner.id, provider: "firebase-phone" } })).toBe(1);
  });
  it("links Google to the same phone customer transactionally and rejects phone sessions after a staff role change", async () => {
    const first = await client();
    const login = await first("/api/v1/auth/mobile", { credential: "x".repeat(120) });
    const id = login.body.data.user.id;
    expect((await first("/api/v1/account/auth/google/link", { credential: "x".repeat(120) }, login.body.data.accessToken)).status).toBe(200);
    const fresh = await client();
    expect((await fresh("/api/v1/auth/google", { credential: "x".repeat(120) })).body.data.user.id).toBe(id);
    expect(await db.db.user.findUnique({ where: { id } })).toMatchObject({ email, mobile: phone, role: "CUSTOMER" });
    await db.db.user.update({ where: { id }, data: { role: "ADMIN" } });
    expect((await first("/api/v1/auth/mobile", { credential: "x".repeat(120) })).status).toBe(403);
    expect((await first("/api/v1/auth/me", undefined, login.body.data.accessToken)).status).toBe(401);
  });
});
