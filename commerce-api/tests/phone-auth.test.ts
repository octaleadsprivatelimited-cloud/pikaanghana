import type { Server } from "node:http";
import type { DecodedIdToken } from "firebase-admin/auth";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import { SINGLE_ADMIN_EMAIL } from "../src/auth-policy.js";
import type { AppConfig } from "../src/config.js";
import { createFirebasePhoneVerifier, type GoogleClaims, type PhoneClaims } from "../src/firebase-auth.js";
import { signAccessToken } from "../src/security.js";
import { CommerceStore } from "../src/store.js";

const config: AppConfig = {
  NODE_ENV: "test", PORT: 0, DATABASE_URL: "mysql://unused", USE_DATABASE: false,
  JWT_SECRET: "phone-test-access-secret-at-least-32-characters", JWT_REFRESH_SECRET: "phone-test-refresh-secret-at-least-32-characters", INTEGRATION_ENCRYPTION_KEY: "phone-test-vault-secret-at-least-32-characters",
  CORS_ORIGINS: "http://localhost:5190", TRUST_PROXY: "", UPLOAD_DIR: "uploads", PUBLIC_UPLOAD_BASE_URL: "http://localhost:4020/uploads",
  FIREBASE_PROJECT_ID: "test-commerce", FIREBASE_API_KEY: "AIza" + "x".repeat(30), FIREBASE_AUTH_DOMAIN: "test-commerce.firebaseapp.com", MOBILE_OTP_ENABLED: "true",
};
const now = () => Math.floor(Date.now() / 1000);
const phoneClaims = (sub = "phone-owner", phone = "+919876543210"): PhoneClaims => ({ sub, phone, aud: "test-commerce", iss: "https://securetoken.google.com/test-commerce", exp: now() + 3600, auth_time: now() });
const googleClaims = (email = "phone-customer@gmail.com", subject = "google-owner"): GoogleClaims => ({ sub: subject, email, email_verified: true, aud: "test-commerce", iss: "https://securetoken.google.com/test-commerce", exp: now() + 3600, auth_time: now() });
const decodedPhone = (): DecodedIdToken => ({ uid: "phone-owner", sub: "phone-owner", aud: "test-commerce", iss: "https://securetoken.google.com/test-commerce", exp: now() + 3600, iat: now(), auth_time: now(), phone_number: "+919876543210", firebase: { sign_in_provider: "phone", identities: { phone: ["+919876543210"] } } });
const servers: Server[] = [];
async function fixture(options: { config?: AppConfig; phoneVerifier?: (token: string, project: string) => Promise<PhoneClaims>; googleVerifier?: (token: string, project: string) => Promise<GoogleClaims>; store?: CommerceStore } = {}) {
  const store = options.store || new CommerceStore();
  const created = await createApp({ config: options.config || config, persistence: null, store, phoneVerifier: options.phoneVerifier || (async () => phoneClaims()), googleVerifier: options.googleVerifier || (async () => googleClaims()) });
  const server = created.app.listen(0); servers.push(server); await new Promise<void>(resolve => server.once("listening", resolve));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const call = async (path: string, body?: unknown, token?: string, method = body === undefined ? "GET" : "POST", cookie?: string) => {
    const response = await fetch(base + path, { method, headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}), ...(cookie ? { cookie } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    return { status: response.status, headers: response.headers, body: await response.json() };
  };
  return { store, call };
}
afterEach(async () => { vi.restoreAllMocks(); vi.unstubAllEnvs(); await Promise.all(servers.splice(0).map(server => new Promise<void>(resolve => server.close(() => resolve())))); });

describe("Firebase Phone verification", () => {
  it("accepts only the verified Phone provider identity and fresh authentication", async () => {
    const result = await createFirebasePhoneVerifier(async () => decodedPhone())("token", "test-commerce");
    expect(result).toMatchObject({ sub: "phone-owner", phone: "+919876543210", aud: "test-commerce" });
    expect(result).not.toHaveProperty("email");
  });
  it.each([
    (claim: DecodedIdToken) => ({ ...claim, aud: "other-project" }),
    (claim: DecodedIdToken) => ({ ...claim, iss: "https://attacker.example" }),
    (claim: DecodedIdToken) => ({ ...claim, uid: "another-user" }),
    (claim: DecodedIdToken) => ({ ...claim, sub: " " }),
    (claim: DecodedIdToken) => ({ ...claim, phone_number: "+15551234567" }),
    (claim: DecodedIdToken) => ({ ...claim, exp: now() - 1 }),
    (claim: DecodedIdToken) => ({ ...claim, iat: now() + 300 }),
    (claim: DecodedIdToken) => ({ ...claim, auth_time: now() - 301 }),
    (claim: DecodedIdToken) => ({ ...claim, auth_time: now() + 300 }),
    (claim: DecodedIdToken) => ({ ...claim, firebase: { ...claim.firebase, sign_in_provider: "google.com" } }),
    (claim: DecodedIdToken) => ({ ...claim, firebase: { ...claim.firebase, identities: { phone: ["+919999999999"] } } }),
  ])("rejects wrong provider, project, subject, number and freshness assertions", async change => {
    await expect(createFirebasePhoneVerifier(async () => change(decodedPhone()))("token", "test-commerce")).rejects.toMatchObject({ status: 401, code: "INVALID_MOBILE_TOKEN" });
  });
  it("rejects SDK signature failure and emulator bypass without exposing tokens", async () => {
    await expect(createFirebasePhoneVerifier(async () => { throw new Error("private token"); })("secret", "test-commerce")).rejects.toMatchObject({ code: "INVALID_MOBILE_TOKEN" });
    vi.stubEnv("FIREBASE_AUTH_EMULATOR_HOST", "localhost:9099");
    const verify = vi.fn(async () => decodedPhone());
    await expect(createFirebasePhoneVerifier(verify)("secret", "test-commerce")).rejects.toMatchObject({ status: 503 });
    expect(verify).not.toHaveBeenCalled();
  });
});

describe("provider-ready mobile and linked Google sessions", () => {
  it("keeps incomplete/disabled providers unavailable and never accepts a raw OTP", async () => {
    const verify = vi.fn(async () => phoneClaims());
    const { call } = await fixture({ config: { ...config, MOBILE_OTP_ENABLED: "false" }, phoneVerifier: verify });
    expect((await call("/api/v1/auth/providers")).body.data.mobileOtp).toMatchObject({ enabled: false, reason: "MOBILE_OTP_DISABLED" });
    expect((await call("/api/v1/auth/mobile", { credential: "x".repeat(120) })).status).toBe(503);
    expect((await call("/api/v1/auth/mobile", { mobile: "+919876543210", code: "123456" })).status).toBe(400);
    expect((await call("/api/v1/auth/mobile/request", { mobile: "+919876543210" })).status).toBe(404);
    expect(verify).not.toHaveBeenCalled();
    const missing = await fixture({ config: { ...config, FIREBASE_API_KEY: "" } });
    expect((await missing.call("/api/v1/auth/providers")).body.data.mobileOtp).toMatchObject({ enabled: false, reason: "FIREBASE_NOT_CONFIGURED" });
  });
  it("creates and reloads a phone-only customer without inventing an email and preserves session rotation", async () => {
    const { call, store } = await fixture();
    const login = await call("/api/v1/auth/mobile", { credential: "x".repeat(120) });
    expect(login.status).toBe(200);
    expect(login.body.data.user).toMatchObject({ email: null, mobile: "+919876543210", role: "CUSTOMER" });
    const again = await call("/api/v1/auth/mobile", { credential: "x".repeat(120) });
    expect(again.body.data.user.id).toBe(login.body.data.user.id); expect(store.users.size).toBe(1);
    const methods = await call("/api/v1/account/auth-methods", undefined, login.body.data.accessToken);
    expect(methods.body.data.mobileOtp).toMatchObject({ linked: true, enabled: true, mobile: "+919876543210" });
    const cookie = login.headers.get("set-cookie")!.split(";")[0]!;
    expect((await call("/api/v1/auth/refresh", {}, undefined, "POST", cookie)).status).toBe(200);
    expect((await call("/api/v1/auth/refresh", {}, undefined, "POST", cookie)).status).toBe(401);
  });
  it("never turns an existing profile contact into a sign-in identity without explicit linking", async () => {
    const store = new CommerceStore();
    const owner = store.createUser({ email: "original@example.com", name: "Original customer", mobile: "+919876543210", role: "CUSTOMER", permissions: [] });
    const { call } = await fixture({ store });
    expect((await call("/api/v1/auth/mobile", { credential: "x".repeat(120) })).body.error.code).toBe("MOBILE_ACCOUNT_LINK_REQUIRED");
    const token = signAccessToken({ sub: owner.id, role: "CUSTOMER", permissions: [], authTime: now() }, config.JWT_SECRET);
    const linked = await call("/api/v1/account/auth/mobile/link", { credential: "x".repeat(120) }, token);
    expect(linked.status).toBe(200); expect(linked.body.data.mobileOtp.linked).toBe(true);
    expect((await call("/api/v1/auth/mobile", { credential: "x".repeat(120) })).body.data.user.id).toBe(owner.id);
  });
  it("connects fresh Google explicitly to the phone account without creating or merging another account", async () => {
    const { call, store } = await fixture();
    const login = await call("/api/v1/auth/mobile", { credential: "x".repeat(120) });
    const connected = await call("/api/v1/account/auth/google/link", { credential: "y".repeat(120) }, login.body.data.accessToken);
    expect(connected.status).toBe(200); expect(connected.body.data.google.linked).toBe(true);
    const google = await call("/api/v1/auth/google", { credential: "y".repeat(120) });
    expect(google.body.data.user.id).toBe(login.body.data.user.id); expect(store.users.size).toBe(1);
    expect(google.body.data.user.email).toBe("phone-customer@gmail.com");
  });
  it("rejects a different account's Google identity and the designated administrator during customer linking", async () => {
    let email = "other-customer@gmail.com";
    const store = new CommerceStore(); store.createUser({ name: "Other", email, role: "CUSTOMER", permissions: [] });
    const { call } = await fixture({ store, googleVerifier: async () => googleClaims(email) });
    const login = await call("/api/v1/auth/mobile", { credential: "x".repeat(120) });
    expect((await call("/api/v1/account/auth/google/link", { credential: "y".repeat(120) }, login.body.data.accessToken)).status).toBe(409);
    email = SINGLE_ADMIN_EMAIL;
    expect((await call("/api/v1/account/auth/google/link", { credential: "y".repeat(120) }, login.body.data.accessToken)).body.error.code).toBe("ADMIN_GOOGLE_LOGIN_REQUIRED");
    expect(store.users.get(login.body.data.user.id)!.role).toBe("CUSTOMER");
  });
  it("rejects stale Google linking and keeps phone sessions out of administrator access after a role change", async () => {
    const { call, store } = await fixture({ googleVerifier: async () => ({ ...googleClaims(), auth_time: now() - 301 }) });
    const login = await call("/api/v1/auth/mobile", { credential: "x".repeat(120) });
    expect((await call("/api/v1/account/auth/google/link", { credential: "y".repeat(120) }, login.body.data.accessToken)).status).toBe(401);
    const user = store.users.get(login.body.data.user.id)!; user.role = "ADMIN"; user.email = SINGLE_ADMIN_EMAIL; user.permissions = ["*"];
    expect((await call("/api/v1/auth/me", undefined, login.body.data.accessToken)).status).toBe(401);
    expect((await call("/api/v1/auth/mobile", { credential: "x".repeat(120) })).status).toBe(403);
    const cookie = login.headers.get("set-cookie")!.split(";")[0]!;
    expect((await call("/api/v1/auth/refresh", {}, undefined, "POST", cookie)).status).toBe(401);
  });
  it("preserves original provider authentication time on refresh and rejects stale-source method linking", async () => {
    const { call } = await fixture();
    const login = await call("/api/v1/auth/mobile", { credential: "x".repeat(120) });
    const authenticatedAt = JSON.parse(Buffer.from(login.body.data.accessToken.split(".")[1], "base64url").toString()).authTime;
    vi.spyOn(Date, "now").mockReturnValue((authenticatedAt + 301) * 1000);
    const cookie = login.headers.get("set-cookie")!.split(";")[0]!;
    const refreshed = await call("/api/v1/auth/refresh", {}, undefined, "POST", cookie);
    expect(refreshed.status).toBe(200);
    const access = JSON.parse(Buffer.from(refreshed.body.data.accessToken.split(".")[1], "base64url").toString());
    expect(access.authTime).toBe(authenticatedAt);
    expect(access.iat).toBeGreaterThan(access.authTime);
    for (const method of ["google", "mobile"])
      expect((await call(`/api/v1/account/auth/${method}/link`, { credential: "y".repeat(120) }, refreshed.body.data.accessToken)).body.error.code).toBe("REAUTHENTICATION_REQUIRED");
  });
  it.each([undefined, now() + 1000])("rejects missing/future original source authentication time %s", async authTime => {
    const store = new CommerceStore(); const user = store.createUser({ name: "Customer", email: null, role: "CUSTOMER", permissions: [] });
    const { call } = await fixture({ store });
    const token = signAccessToken({ sub: user.id, role: "CUSTOMER", permissions: [], ...(authTime === undefined ? {} : { authTime }) }, config.JWT_SECRET);
    for (const method of ["google", "mobile"])
      expect((await call(`/api/v1/account/auth/${method}/link`, { credential: "y".repeat(120) }, token)).status).toBe(401);
  });
  it.each(["google", "mobile"])("rechecks revocation after external %s verification before linking", async method => {
    const store = new CommerceStore(); const user = store.createUser({ name: "Customer", email: null, role: "CUSTOMER", permissions: [] });
    const { call } = await fixture({ store,
      phoneVerifier: async () => { user.authVersion = 1; return phoneClaims(); },
      googleVerifier: async () => { user.authVersion = 1; return googleClaims(); },
    });
    const token = signAccessToken({ sub: user.id, role: "CUSTOMER", permissions: [], authTime: now(), authVersion: 0 }, config.JWT_SECRET);
    expect((await call(`/api/v1/account/auth/${method}/link`, { credential: "y".repeat(120) }, token)).status).toBe(401);
    expect(store.auditLogs.some(event => event.action === `auth.${method}_linked`)).toBe(false);
  });
  it.each(["stale", "missing", "future", "audience"])("rejects %s Google destructive reauthentication", async scenario => {
    let authTime: number | undefined = now();
    const cfg = { ...config };
    const { call } = await fixture({ config: cfg, googleVerifier: async () => ({ ...googleClaims(), auth_time: authTime }) });
    const login = await call("/api/v1/auth/google", { credential: "x".repeat(120) });
    if (scenario === "stale") authTime = now() - 301;
    if (scenario === "missing") authTime = undefined;
    if (scenario === "future") authTime = now() + 300;
    if (scenario === "audience") cfg.FIREBASE_PROJECT_ID = "other-commerce";
    expect((await call("/api/v1/account", { confirmation: "DELETE", googleCredential: "y".repeat(120) }, login.body.data.accessToken, "DELETE")).body.error.code).toBe("REAUTHENTICATION_REQUIRED");
  });
  it("rejects disabled accounts and requires the linked fresh phone credential for deletion", async () => {
    let subject = "phone-owner";
    const { call, store } = await fixture({ phoneVerifier: async () => phoneClaims(subject) });
    const login = await call("/api/v1/auth/mobile", { credential: "x".repeat(120) });
    const user = store.users.get(login.body.data.user.id)!; user.disabledAt = new Date().toISOString();
    expect((await call("/api/v1/auth/mobile", { credential: "x".repeat(120) })).status).toBe(403);
    user.disabledAt = undefined; subject = "attacker";
    expect((await call("/api/v1/account", { confirmation: "DELETE", mobileCredential: "x".repeat(120) }, login.body.data.accessToken, "DELETE")).status).toBe(401);
    subject = "phone-owner";
    expect((await call("/api/v1/account", { confirmation: "DELETE", mobileCredential: "x".repeat(120) }, login.body.data.accessToken, "DELETE")).status).toBe(200);
    expect((await call("/api/v1/auth/me", undefined, login.body.data.accessToken)).status).toBe(401);
  });
  it("exposes only safe sample email previews to authorized staff", async () => {
    const store = new CommerceStore();
    const user = store.createUser({ name: "Staff", email: SINGLE_ADMIN_EMAIL, role: "ADMIN", permissions: ["settings:read"] });
    const { call } = await fixture({ store });
    expect((await call("/api/v1/admin/email/templates")).status).toBe(401);
    const token = signAccessToken({ sub: user.id, role: "ADMIN", permissions: ["settings:read"] }, config.JWT_SECRET);
    const previews = await call("/api/v1/admin/email/templates", undefined, token);
    expect(previews.status).toBe(200);
    expect(previews.body.data.items).toEqual(expect.arrayContaining([expect.objectContaining({ id: "return.exchange_updated" })]));
    expect(previews.body.data.items[0]).toMatchObject({ subject: expect.any(String), text: expect.any(String), html: expect.any(String) });
    expect(JSON.stringify(previews.body)).not.toContain(SINGLE_ADMIN_EMAIL);
  });
});
