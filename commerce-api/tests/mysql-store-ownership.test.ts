import { expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { SINGLE_ADMIN_EMAIL } from "../src/auth-policy.js";
import { PrismaPersistence } from "../src/persistence.js";

// This test changes the store-wide singleton. Use a fresh, disposable database only.
it.skipIf(
  !/^mysql:\/\/owner_test:[^@]+@127\.0\.0\.1:\d+\/owner_test$/.test(
    process.env.DATABASE_URL ?? "",
  ),
)(
  "requires two Google identities, cancels, expires and atomically transfers the sole admin role",
  async () => {
    const persistence = new PrismaPersistence();
    const db = persistence.db;
    const project = "test-commerce";
    const owner = SINGLE_ADMIN_EMAIL;
    const next = "next-owner@gmail.com";
    const credential = (email: string) => email.padEnd(125, "_");
    const { app } = await createApp({
      persistence,
      config: {
        NODE_ENV: "test",
        PORT: 0,
        USE_DATABASE: true,
        DATABASE_URL: process.env.DATABASE_URL!,
        JWT_SECRET: "a".repeat(40),
        JWT_REFRESH_SECRET: "b".repeat(40),
        INTEGRATION_ENCRYPTION_KEY: "c".repeat(40),
        CORS_ORIGINS: "http://localhost:5190",
        TRUST_PROXY: "",
        UPLOAD_DIR: "uploads",
        PUBLIC_UPLOAD_BASE_URL: "http://localhost:4020/uploads",
        FIREBASE_PROJECT_ID: project,
        FIREBASE_API_KEY: "AIza" + "x".repeat(30),
        FIREBASE_AUTH_DOMAIN: project + ".firebaseapp.com",
      },
      googleVerifier: async (token) => {
        const email = token.split("_")[0]!;
        return {
          sub: email,
          email,
          email_verified: true,
          aud: project,
          iss: "fixture",
          exp: Date.now() / 1000 + 300,
          auth_time: Math.floor(Date.now() / 1000),
        };
      },
    });
    const server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server.once("listening", resolve));
    async function request(
      token: string,
      body?: object,
      path = "account/ownership",
    ) {
      const response = await fetch(
        "http://127.0.0.1:" +
          (server.address() as { port: number }).port +
          "/api/v1/" +
          path,
        {
          method: body ? "POST" : "GET",
          headers: {
            "content-type": "application/json",
            ...(token && { authorization: "Bearer " + token }),
          },
          body: JSON.stringify(body),
        },
      );
      return { code: response.status, ...(await response.json()) };
    }
    async function login(email: string) {
      const result = await request(
        "",
        { credential: credential(email) },
        "auth/google",
      );
      expect(result.code, JSON.stringify(result.error)).toBe(200);
      return result.data;
    }
    try {
      expect(await db.user.count()).toBe(0);
      const original = await login(owner);
      expect(original.user.role).toBe("ADMIN");
      const a = original.accessToken;
      const b = (await login(next)).accessToken;
      const invite = {
        action: "invite",
        email: next,
        credential: credential(owner),
      };
      expect(
        (await request(b, { ...invite, credential: credential(next) })).code,
      ).toBe(403);
      expect(
        (await request(a, { ...invite, credential: credential(next) })).code,
      ).toBe(403);
      expect((await request(a, invite)).code).toBe(200);
      const pending = async () =>
        (await request(b)).data.status.pending.invitationId;
      const first = await pending();
      expect(
        (
          await request(a, {
            action: "cancel",
            invitationId: first,
            credential: credential(owner),
          })
        ).code,
      ).toBe(200);
      expect((await request(b)).data.status).toBeNull();
      expect((await request(a, invite)).code).toBe(200);
      const accept = {
        action: "accept",
        credential: credential(next),
        invitationId: await pending(),
      };
      await db.storeOwnership.update({
        where: { id: 1 },
        data: { expiresAt: new Date(0) },
      });
      expect((await request(b, accept)).code).toBe(409);
      expect((await request(a, invite)).code).toBe(200);
      expect((await request(b, accept)).code).toBe(409);
      accept.invitationId = await pending();
      const results = await Promise.all([
        request(b, accept),
        request(b, accept),
      ]);
      expect(results.filter((result) => result.data?.transferred)).toHaveLength(
        1,
      );
      expect(
        results.some((result) => [401, 403, 409].includes(result.code)),
      ).toBe(true);
      expect((await request(a)).code).toBe(401);
      expect((await request(b)).code).toBe(401);
      expect((await login(owner)).user.role).toBe("CUSTOMER");
      expect((await login(next)).user.role).toBe("ADMIN");
      expect(await db.user.count({ where: { role: "ADMIN" } })).toBe(1);
      expect(
        await db.auditLog.count({ where: { action: "ownership.accept" } }),
      ).toBe(1);
    } finally {
      server.close();
      await persistence.disconnect();
    }
  },
);
