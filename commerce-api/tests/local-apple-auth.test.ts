import { randomUUID } from "node:crypto";
import { once } from "node:events";
import type { DecodedIdToken } from "firebase-admin/auth";
import { expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { createFirebaseSocialVerifier } from "../src/firebase-auth.js";
import { PrismaPersistence } from "../src/persistence.js";

const fixtureProject = "pikaanghana-auth-fixture";
for (const provider of ["apple", "microsoft", "facebook"] as const) {
  const providerId = provider + ".com";
  const method = provider.toUpperCase();
  const emailFor = (id: string) => provider + "-fixture-" + id + "@example.test";
  const modelClaims = (email: string, subject: string, overrides: Partial<DecodedIdToken> = {}) => ({
    aud: fixtureProject, iss: "https://securetoken.google.com/" + fixtureProject,
    sub: "firebase-app-test-user", uid: "firebase-app-test-user", auth_time: Math.floor(Date.now() / 1000),
    iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 3600, email, email_verified: true,
    name: "Sample customer", firebase: { sign_in_provider: providerId, identities: { [providerId]: [subject] } },
    ...overrides,
  } satisfies DecodedIdToken);

  it(`checks provider, project audience, freshness and issuer before accepting a ${provider} identity`, async () => {
    const claims = modelClaims("synthetic@example.test", "social-user-1");
    const verify = (overrides: Partial<DecodedIdToken>) => createFirebaseSocialVerifier(provider, async () => ({ ...claims, ...overrides }))("fixture", fixtureProject);
    await expect(verify({})).resolves.toMatchObject({ subject: "social-user-1", email: "synthetic@example.test" });
    for (const variant of [{ email_verified: false }, { aud: "unrelated-project" }, { exp: 0 }, { auth_time: 0 },
      { firebase: { sign_in_provider: "google.com", identities: { [providerId]: ["social-user-1"] } } }]) {
      await expect(verify(variant)).rejects.toMatchObject({ code: `INVALID_${method}_TOKEN` });
    }
  });

  it.skipIf(process.env.RUN_DB_TESTS !== "1")(`registers and deletes a verified local ${provider} account, keeps identities separate, and rotates the store session`, async () => {
    const persistence = new PrismaPersistence();
    const { db } = persistence;
    const id = randomUUID(), purchaser = emailFor(id), collision = emailFor(id + "-separate"), original = randomUUID();
    const config = loadConfig({ NODE_ENV: "test", USE_DATABASE: "true", DATABASE_URL: process.env.DATABASE_URL,
      JWT_SECRET: "apple-fixture-jwt-secret-000000000000000", JWT_REFRESH_SECRET: "apple-fixture-jwt-refresh-00000000000",
      INTEGRATION_ENCRYPTION_KEY: "apple-fixture-vault-key-0000000000000", FIREBASE_PROJECT_ID: fixtureProject,
      FIREBASE_API_KEY: "AIzaZZZZZZZZZZZZZZZZZZZZZZZZZ", FIREBASE_AUTH_DOMAIN: fixtureProject + ".firebaseapp.com",
      GOOGLE_AUTH_ENABLED: "false", [`${method}_AUTH_ENABLED`]: "true", MOBILE_OTP_ENABLED: "false" });
    const credential = "first_".padEnd(120, "a"), conflictCredential = "other_".padEnd(120, "a");
    const verifier = createFirebaseSocialVerifier(provider, async token => token === credential
      ? modelClaims(purchaser, "apple-" + id) : modelClaims(collision, "apple-" + id + "-separate"));
    await db.user.create({ data: { id: original, email: collision, name: "Separate fixture" } });
    const { app } = await createApp({ config, persistence, [`${provider}Verifier`]: verifier });
    const server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    const path = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/v1`;
    const call = (resource: string, method = "GET", body?: object, headers?: Record<string, string>) => fetch(path + resource, {
      method, ...(body && { body: JSON.stringify(body) }), headers: { "content-type": "application/json", ...headers },
    });
    try {
      expect((await (await call("/auth/providers")).json()).data).toMatchObject({ [provider]: { enabled: true }, google: { enabled: false }, mobileOtp: { enabled: false } });
      expect((await call(`/auth/${provider}`, "POST", { credential }, { "sec-fetch-site": "cross-site" })).status).toBe(404);
      expect((await call(`/auth/${provider}`, "POST", { credential: conflictCredential })).status).toBe(409);
      const signed = await call(`/auth/${provider}`, "POST", { credential });
      expect(signed.status).toBe(200);
      const session = (await signed.json()).data;
      expect(session.user).toMatchObject({ email: purchaser, role: "CUSTOMER" });
      const second = await call(`/auth/${provider}`, "POST", { credential });
      expect((await second.json()).data.user.id).toBe(session.user.id);
      expect(await db.authIdentity.count({ where: { userId: session.user.id, provider } })).toBe(1);
      const refreshed = await call("/auth/refresh", "POST", undefined, { cookie: signed.headers.getSetCookie()[0]!.split(";")[0]! });
      expect(refreshed.status).toBe(200);
      const headers = { authorization: "Bearer " + (await refreshed.json()).data.accessToken };
      expect((await (await call("/account/auth-methods", "GET", undefined, headers)).json()).data).toMatchObject({ [provider]: { enabled: true, linked: true } });
      expect((await call("/account", "DELETE", { confirmation: "DELETE", [`${provider}Credential`]: conflictCredential }, headers)).status).toBe(401);
      const removed = await call("/account", "DELETE", { confirmation: "DELETE", [`${provider}Credential`]: credential }, headers);
      expect(removed.status).toBe(200);
      expect(await db.user.findUnique({ where: { id: session.user.id } })).toBeNull();
    } finally {
      await new Promise<void>(resolve => server.close(() => resolve()));
      await db.user.deleteMany({ where: { email: { in: [purchaser, collision] } } });
      await db.$disconnect();
    }
  });
}
