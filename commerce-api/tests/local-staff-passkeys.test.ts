import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import type { AppConfig } from "../src/config.js";
import { AppError } from "../src/errors.js";
import { localPasswordPath } from "../src/local-password-contract.js";
import { eraseLocalPassword } from "../src/local-password.js";
import { passkeyLocalOrigin } from "../src/local-staff-passkeys.js";
import { PrismaPersistence } from "../src/persistence.js";
import { signAccessToken } from "../src/security.js";

const identity = vi.hoisted(() => {
  const owner = `staff-passkey-owner-${Math.random().toString(16).slice(2)}@gmail.com`;
  process.env.STORE_ADMIN_EMAIL = owner;
  return { owner };
});
const testing = process.env.RUN_DB_TESTS === "1" && process.env.RUN_WEB_AUTHN_TESTS === "1";
const chromeBinary = process.env.WEB_AUTHN_CHROME || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const passkeys = "/api/v1/staff/passkeys";

it("restricts passkey ceremonies to a configured exact localhost origin", () => {
  expect(passkeyLocalOrigin("http://localhost:5190", "http://localhost:5190")).toBe("http://localhost:5190");
  expect(() => passkeyLocalOrigin("http://localhost:5191", "http://localhost:5190")).toThrow(AppError);
  expect(() => passkeyLocalOrigin("http://127.0.0.1:5190", "http://127.0.0.1:5190")).toThrow(AppError);
});

async function openDebuggingFile(filePath: string, child: ReturnType<typeof spawn>) {
  for (let attempt = 0; attempt < 80; attempt++) {
    if (child.exitCode !== null || child.signalCode !== null) throw new Error("The local Chromium fixture stopped.");
    try {
      const [port, endpoint] = (await readFile(filePath, "utf8")).split("\n");
      if (port && endpoint) return `ws://127.0.0.1:${port}${endpoint}`;
    } catch { /* Chromium is still starting */ }
    await delay(100);
  }
  throw new Error("Chromium did not expose its temporary fixture session.");
}

async function devTools(address: string) {
  const connection = new WebSocket(address);
  await new Promise<void>((resolve, reject) => {
    connection.addEventListener("open", () => resolve(), { once: true });
    connection.addEventListener("error", () => reject(new Error("Could not connect to fixture Chromium.")), { once: true });
  });
  let next = 1;
  const send = (method: string, params: object = {}, sessionId?: string) => new Promise<any>((resolve, reject) => {
    const id = next++;
    const receive = (event: MessageEvent<string>) => {
      const result = JSON.parse(event.data);
      if (result.id !== id) return;
      clearTimeout(timer);
      connection.removeEventListener("message", receive);
      if (result.error) reject(new Error(`${method}: ${result.error.message}`));
      else resolve(result.result);
    };
    const timer = setTimeout(() => { connection.removeEventListener("message", receive); reject(new Error(`Timed out on ${method}`)); }, 12_000);
    connection.addEventListener("message", receive);
    connection.send(JSON.stringify({ id, method, params, ...(sessionId && { sessionId }) }));
  });
  return { send, close: () => connection.close() };
}

it.skipIf(!testing)("enrolls and requires a real virtual authenticator for each local staff session, with replay and recovery checks", async () => {
  const persistence = new PrismaPersistence(), { db } = persistence;
  const ownerId = randomUUID(), roleId = randomUUID(), tag = ownerId.slice(0, 10);
  const staffEmail = `mfa-staff-${tag}@example.test`;
  const userIds: string[] = [ownerId];
  const families: string[] = [];
  const credentialIds: string[] = [];
  const userDataDir = await mkdtemp(join(tmpdir(), "pikaanghana-passkey-test-"));
  const browser = spawn(chromeBinary, ["--headless", "--no-first-run", "--disable-sync", "--disable-background-networking", "--no-default-browser-check",
    "--remote-debugging-port=0", "--remote-debugging-address=127.0.0.1", `--user-data-dir=${userDataDir}`, "about:blank"], { stdio: "ignore" });
  browser.on("error", () => undefined);
  let cdp: Awaited<ReturnType<typeof devTools>> | undefined;
  let server: ReturnType<Awaited<ReturnType<typeof createApp>>["app"]["listen"]> | undefined;
  const projectId = "local-passkey-fixture";
  let origin = "";
  const sessionPorts = await import("node:net");
  const portProbe = sessionPorts.createServer();
  portProbe.listen(0, "127.0.0.1");
  await once(portProbe, "listening");
  const port = (portProbe.address() as { port: number }).port;
  await new Promise<void>(resolve => portProbe.close(() => resolve()));
  origin = `http://localhost:${port}`;
  const config: AppConfig = {
    NODE_ENV: "test", PORT: port, DATABASE_URL: process.env.DATABASE_URL || "", USE_DATABASE: true,
    JWT_SECRET: "synthetic-staff-passkey-signing-fixture-key", JWT_REFRESH_SECRET: "synthetic-staff-passkey-refresh-fixture-key",
    INTEGRATION_ENCRYPTION_KEY: "synthetic-staff-passkey-integration-fixture-key", CORS_ORIGINS: origin,
    LOCAL_PASSWORD_AUTH: "true", TRUST_PROXY: "", UPLOAD_DIR: "uploads", PUBLIC_UPLOAD_BASE_URL: `${origin}/uploads`, LOCAL_STAFF_ACCESS: "true",
    FIREBASE_PROJECT_ID: projectId, FIREBASE_API_KEY: "AIzaFixtureVerificationOnlyLocal123456",
    FIREBASE_AUTH_DOMAIN: `${projectId}.firebaseapp.com`, MOBILE_OTP_ENABLED: "false",
  };
  try {
    await db.user.create({ data: { id: ownerId, email: identity.owner, name: "Fixture store owner", role: "ADMIN" } });
    const wildcard = await db.permission.upsert({ where: { key: "*" }, update: {}, create: { key: "*" } });
    await db.role.create({ data: { id: roleId, name: `Passkey fixture owner ${tag}`, assignments: { create: { userId: ownerId } }, permissions: { create: { permissionId: wildcard.id } } } });
    const verification = async (_token: string, audience: string) => {
      const now = Math.floor(Date.now() / 1000);
      return { email: staffEmail, email_verified: true, sub: `fixture-passkey-${tag}`, name: "Synthetic staff", aud: audience,
        iss: `https://securetoken.google.com/${audience}`, auth_time: now, exp: now + 180 };
    };
    const api = await createApp({ config, persistence, googleVerifier: verification });
    const { default: express } = await import("express");
    const app = express();
    app.get("/fixture", (_req, res) => res.type("html").send("<!doctype html><title>Local staff passkey fixture</title>"));
    app.use(api.app);
    server = app.listen(port, "127.0.0.1");
    await once(server, "listening");
    const send = async (path: string, method = "GET", token?: string, body?: unknown, cookie?: string) => {
      const reply = await fetch(origin + path, { method, headers: { origin, "content-type": "application/json",
        ...(token && { authorization: `Bearer ${token}` }), ...(cookie && { cookie }) }, ...(body !== undefined && { body: JSON.stringify(body) }) });
      return { status: reply.status, body: await reply.json(), cookie: reply.headers.get("set-cookie")?.split(";")[0] };
    };
    const owner = signAccessToken({ sub: ownerId, role: "ADMIN", permissions: ["*"], authTime: Math.floor(Date.now() / 1000) }, config.JWT_SECRET);
    const invitation = await send("/api/v1/admin/staff/directory", "POST", owner, {
      displayName: "Fixture staff", department: "Operations", designation: "Reviewer", phone: "",
      email: staffEmail, role: { preset: "POS Cashier" }, requirePasskey: true, confirmed: true,
    });
    expect(invitation.status, JSON.stringify(invitation.body)).toBe(201);
    const login = async () => {
      const outcome = await send("/api/v1/auth/google", "POST", undefined, { credential: "f".repeat(120) });
      expect(outcome.status, JSON.stringify(outcome.body)).toBe(200);
      const token = outcome.body.data.accessToken as string;
      const family = JSON.parse(Buffer.from(token.split(".")[1]!, "base64url").toString()).sessionFamily as string;
      families.push(family);
      return { token, cookie: outcome.cookie, user: outcome.body.data.user.id as string };
    };
    const first = await login();
    userIds.push(first.user);
    expect((await send("/api/v1/auth/me", "GET", first.token)).body.error.code).toBe("STAFF_PASSKEY_ENROLLMENT_REQUIRED");
    expect((await send("/api/v1/staff/me", "GET", first.token)).status).toBe(403);
    expect((await send(passkeys, "GET", first.token)).body.data).toMatchObject({ required: true, enrolled: false, verified: false });
    const bootstrapRenewed = await send("/api/v1/auth/refresh", "POST", undefined, undefined, first.cookie);
    expect(bootstrapRenewed.status).toBe(200);
    expect((await send("/api/v1/auth/me", "GET", bootstrapRenewed.body.data.accessToken)).body.error.code).toBe("STAFF_PASSKEY_ENROLLMENT_REQUIRED");
    cdp = await devTools(await openDebuggingFile(join(userDataDir, "DevToolsActivePort"), browser));
    const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank" });
    const { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
    const command = (method: string, params?: object) => cdp!.send(method, params, sessionId);
    await command("Runtime.enable");
    await command("WebAuthn.enable");
    const virtual = async () => command("WebAuthn.addVirtualAuthenticator", { options: {
      protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true,
    } });
    const localPassword = "Synthetic staff passphrase 411";
    const keyOne = await virtual();
    await command("Page.navigate", { url: `${origin}/fixture` });
    for (let attempt = 0; attempt < 50; attempt++) {
      const { result } = await command("Runtime.evaluate", { expression: "location.origin", returnByValue: true });
      if (result.value === origin) break;
      if (attempt === 49) throw new Error("The local browser fixture could not load.");
      await delay(100);
    }
    const evaluate = async (expression: string) => {
      const output = await command("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true, userGesture: true });
      if (output.exceptionDetails) throw new Error(output.exceptionDetails.exception?.description ?? "The authenticator ceremony failed.");
      return output.result.value;
    };
    const ceremony = (operation: "create" | "get", options: object) => evaluate(
      `(async () => (await navigator.credentials.${operation}({publicKey: PublicKeyCredential.${operation === "create" ? "parseCreationOptionsFromJSON" : "parseRequestOptionsFromJSON"}(${JSON.stringify(options)})})).toJSON())()`
    );
    const enroll = async (token: string, label: string) => {
      const options = await send(`${passkeys}/enroll/options`, "POST", token, {});
      expect(options.status, JSON.stringify(options.body)).toBe(200);
      const response = await ceremony("create", options.body.data);
      credentialIds.push(response.id);
      const persisted = await send(`${passkeys}/enroll`, "POST", token, { label, response });
      expect(persisted.status, JSON.stringify(persisted.body)).toBe(200);
      return response;
    };
    const firstKey = await enroll(first.token, "First virtual key");
    const enrollment = await send(`${localPasswordPath}/enroll`, "POST", first.token, { password: localPassword, confirmed: true });
    expect(enrollment.status, JSON.stringify(enrollment.body)).toBe(200);
    const passwordSession = await send(`${localPasswordPath}/login`, "POST", undefined, { email: staffEmail, password: localPassword });
    expect(passwordSession.status, JSON.stringify(passwordSession.body)).toBe(200);
    expect(passwordSession.body.data.user.role).toBe("STAFF");
    const passwordToken = passwordSession.body.data.accessToken as string;
    const passwordFamily = JSON.parse(Buffer.from(passwordToken.split(".")[1]!, "base64url").toString()).sessionFamily as string;
    families.push(passwordFamily);
    expect((await send("/api/v1/staff/me", "GET", passwordToken)).body.error.code).toBe("STAFF_PASSKEY_REQUIRED");
    const passwordOptions = await send(`${passkeys}/verify/options`, "POST", passwordToken, {});
    expect(passwordOptions.status).toBe(200);
    const passwordProof = await ceremony("get", passwordOptions.body.data);
    expect((await send(`${passkeys}/verify`, "POST", passwordToken, passwordProof)).body.data.verified).toBe(true);
    expect((await send("/api/v1/staff/me", "GET", passwordToken)).status).toBe(200);
    expect((await send(`${passkeys}/enroll/options`, "POST", passwordToken, {})).body.error.code).toBe("STAFF_PASSKEY_SIGNIN");
    expect((await db.authIdentity.findFirst({ where: { userId: first.user }, select: { provider: true } }))?.provider).toBe("google");
    expect((await send(passkeys, "GET", first.token)).body.data).toMatchObject({ required: true, verified: true });
    expect((await send(passkeys, "DELETE", first.token, { credentialId: firstKey.id })).body.error.code).toBe("STAFF_PASSKEY_LAST");
    const second = await login();
    expect((await send("/api/v1/auth/me", "GET", second.token)).body.error.code).toBe("STAFF_PASSKEY_REQUIRED");
    expect((await send("/api/v1/staff/me", "GET", second.token)).status).toBe(403);
    expect((await send(`${passkeys}/enroll/options`, "POST", second.token, {})).body.error.code).toBe("STAFF_RECENT_PASSKEY_REQUIRED");
    const requested = await send(`${passkeys}/verify/options`, "POST", second.token, {});
    expect(requested.status).toBe(200);
    const proof = await ceremony("get", requested.body.data);
    expect((await send(`${passkeys}/verify`, "POST", second.token, proof)).body.data.verified).toBe(true);
    expect((await send(`${passkeys}/verify`, "POST", second.token, proof)).status).toBe(403);
    expect((await send("/api/v1/staff/me", "GET", second.token)).status).toBe(200);
    const renewed = await send("/api/v1/auth/refresh", "POST", undefined, undefined, second.cookie);
    expect(renewed.status).toBe(200);
    expect((await send("/api/v1/auth/me", "GET", renewed.body.data.accessToken)).status).toBe(200);
    await command("WebAuthn.removeVirtualAuthenticator", { authenticatorId: keyOne.authenticatorId });
    await virtual();
    const backup = await enroll(second.token, "Backup virtual key");
    expect((await send(passkeys, "DELETE", second.token, { credentialId: firstKey.id })).body.data.keys).toEqual([expect.objectContaining({ id: backup.id })]);
    expect((await send("/api/v1/auth/me", "GET", first.token)).body.error.code).toBe("STAFF_PASSKEY_REQUIRED");
    expect((await send("/api/v1/auth/logout", "POST", undefined, undefined, renewed.cookie)).status).toBe(200);
    expect((await send("/api/v1/auth/me", "GET", renewed.body.data.accessToken)).status).toBe(401);
  } finally {
    cdp?.close();
    browser.kill();
    if (browser.exitCode === null && browser.signalCode === null) await Promise.race([once(browser, "exit").catch(() => undefined), delay(2500)]);
    if (server) await new Promise<void>(resolve => server!.close(() => resolve()));
    await rm(userDataDir, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined);
    const { createHash } = await import("node:crypto");
    if (userIds[1]) await db.$transaction(tx => eraseLocalPassword(tx, { id: userIds[1]!, email: staffEmail }));
    await db.setting.deleteMany({ where: { key: { in: [
      ...userIds.map(id => `local-staff-passkeys:${id}`),
      ...families.flatMap(id => [`local-staff-passkey-grant:${id}`, `local-staff-passkey-challenge:${id}:VERIFY`, `local-staff-passkey-challenge:${id}:ENROLL`]),
      ...credentialIds.map(id => `local-staff-passkey-id:${createHash("sha256").update(id).digest("hex")}`),
    ] } } });
    await db.auditLog.deleteMany({ where: { userId: { in: userIds } } });
    await db.localSigninEvent.deleteMany({ where: { userId: { in: userIds } } });
    await db.localStaffMember.deleteMany({ where: { email: staffEmail } });
    await db.role.deleteMany({ where: { id: roleId } });
    await db.user.deleteMany({ where: { id: { in: userIds } } });
    await db.$disconnect();
  }
}, 45_000);
