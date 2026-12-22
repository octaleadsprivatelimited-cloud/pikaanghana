import { randomInt } from "node:crypto";
import { brandedEmail } from "./branded-email.js";
import { isEmailMailbox, notificationText } from "./email-template-safety.js";
import { createEmailCode, emailRequest, emailVerify, redeemEmailCode, verifyCustomerPassword } from "./local-password.js";
import type { PrismaClient } from "@prisma/client";
import type express from "express";
import type { AppConfig } from "./config.js";
import { AppError } from "./errors.js";
import { authorize, type SecretVault } from "./security.js";
import { validate } from "./validate.js";
import { localPasswordOwnerPath, localPasswordPath } from "./local-password-contract.js";
import {
  changeLocalPassword, confirmRecovery, confirmRegistration, discardPasswordDelivery, enrollLocalPassword, isLocalPasswordRequest,
  listPasswordDeliveries, localPasswordStatus, outboxDiscard, outboxReveal, passwordChange, passwordEnrollment, passwordLogin,
  requestPasswordLink, requestRecovery, requestRegistration, revealPasswordDelivery, usePasswordLink, verifyLocalPassword, type LocalPasswordIdentity,
} from "./local-password.js";

export function registerLocalPasswordRoutes(app: express.Express, props: {
  providerRequest: typeof fetch;
  auth: express.RequestHandler;
  config: AppConfig;
  db?: PrismaClient;
  vault: SecretVault;
  limiter: (limit: number, windowMs: number, key?: (request: express.Request) => string | undefined) => express.RequestHandler;
  issueSession: (identity: LocalPasswordIdentity, response: express.Response, method?: "PASSWORD" | "EMAIL_OTP" | "EMAIL_PASSWORD") => Promise<unknown>;
}) {
  const { auth, config, db, vault, limiter, issueSession } = props;
  const staffAllowed = config.LOCAL_STAFF_ACCESS === "true";
  const local: express.RequestHandler = (req, res, next) => {
    if (!db || !isLocalPasswordRequest(config, req)) return next(new AppError(404, "LOCAL_PASSWORD_DISABLED", "The local password workspace is disabled."));
    res.set("Cache-Control", "private, no-store");
    next();
  };
  const database = db!;
  const owner = authorize("*");
  const googleOwner: express.RequestHandler = (req, _res, next) => {
    const actor = req.principal!;
    const now = Math.floor(Date.now() / 1000);
    if (actor.role !== "ADMIN" || actor.authMethod !== "GOOGLE" || !actor.sessionFamily || typeof actor.authTime !== "number" ||
      actor.authTime < now - 300 || actor.authTime > now + 30)
      return next(new AppError(403, "LOCAL_PASSWORD_OWNER_REQUIRED", "Verify the owner Google account again to open the fixture outbox."));
    next();
  };
  const person = (req: express.Request) => req.principal?.sub;
  const ownerReads = limiter(30, 60_000, person);
  const ownerWrites = limiter(15, 60_000, person);
  const changes = limiter(10, 60_000, person);
  const requests = limiter(8, 60_000, req => `local-password:request:${req.socket.remoteAddress ?? "unknown"}`);
  const confirmations = limiter(8, 60_000, req => `local-password:confirm:${req.socket.remoteAddress ?? "unknown"}`);
  const signIn = limiter(10, 60_000, req => `local-password:login:${req.socket.remoteAddress ?? "unknown"}`);
  const send = (res: express.Response, data: unknown, status = 200) => res.status(status).json({ success: true, data });

  const unavailable = () => new AppError(503, "EMAIL_UNAVAILABLE", "Email sign-in is unavailable. Try again later.");
  const emailPath = "/api/v1/auth/email";
  const byEmail = limiter(8, 15 * 60_000, req => `email:login:${req.body.email}`);
  app.use(emailPath, (_req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    next(db ? undefined : unavailable());
  });
  app.post(`${emailPath}/request`, requests, validate(emailRequest), async (req, res) => {
    const { email, purpose } = req.body;
    const value = randomInt(1_000_000).toString().padStart(6, "0");
    if (isLocalPasswordRequest(config, req) && email.endsWith("@example.test")) {
      if (await createEmailCode(database, vault, req.body, value))
        console.info("Local fixture email", email, purpose, value);
      return send(res, { accepted: true }, 202);
    }
    const integration = await database.integrationConfig.findFirst({
      where: { kind: "EMAIL", provider: "resend", enabled: true, environment: config.NODE_ENV === "production" ? "LIVE" : "TEST" },
      orderBy: [{ priority: "asc" }, { updatedAt: "desc" }, { id: "asc" }],
    });
    const from = (integration?.publicConfig as { fromEmail?: string } | null)?.fromEmail;
    if (!integration || !from || !isEmailMailbox(from)) throw unavailable();
    const { apiKey } = vault.decrypt<{ apiKey: string }>(Buffer.from(integration.encryptedCredentials).toString("base64"));
    if (!apiKey || /\s/.test(apiKey)) throw unavailable();
    const challenge = await createEmailCode(database, vault, req.body, value);
    if (challenge) {
      const action = purpose === "RESET" ? "reset your password" : "sign in";
      const subject = purpose === "RESET" ? "Reset your pikaanghana password" : "Your pikaanghana sign-in code";
      const text = [`Enter this code to ${action} at pikaanghana.`, value,
        "This code expires in 10 minutes. Never share it with anyone.",
        "If you didn’t request this code, you can ignore this email."].join("\n\n");
      const name = notificationText((integration.publicConfig as { fromName?: string }).fromName, "pikaanghana", 100).replace(/["\\]/g, "");
      const response = await props.providerRequest("https://api.resend.com/emails", {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(8000),
        headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
        body: JSON.stringify({ from: `"${name}" <${from}>`, to: [email], subject, text, html: brandedEmail(subject, text, value) }),
      }).catch(() => null);
      const receipt = response?.ok ? await response.json().catch(() => null) : null;
      if (typeof receipt?.id !== "string" || !receipt.id.trim()) {
        // A failed send must not block an immediate retry or remove a newer code.
        await database.setting.deleteMany({ where: { key: challenge.key,
          value: { path: "$.encrypted", equals: challenge.encrypted } } });
        throw unavailable();
      }
    }
    return send(res, { accepted: true }, 202);
  });
  app.post(`${emailPath}/verify`, confirmations, validate(emailVerify), async (req, res) => {
    const identity = await redeemEmailCode(database, vault, req.body);
    return send(res, req.body.purpose === "RESET" ? { recovered: true } : await issueSession(identity, res, "EMAIL_OTP"));
  });
  app.post(`${emailPath}/login`, signIn, validate(passwordLogin), byEmail, async (req, res) =>
    send(res, await issueSession(await verifyCustomerPassword(database, req.body), res, "EMAIL_PASSWORD")));

  app.post(`${localPasswordPath}/register/request`, local, requests, validate(requestRegistration), async (req, res) =>
    send(res, await requestPasswordLink(database, vault, req.body.email, "REGISTER", staffAllowed), 202));
  app.post(`${localPasswordPath}/register/confirm`, local, confirmations, validate(confirmRegistration), async (req, res) => {
    await usePasswordLink(database, req.body, "REGISTER", staffAllowed);
    return send(res, { registered: true }, 201);
  });
  app.post(`${localPasswordPath}/recovery/request`, local, requests, validate(requestRecovery), async (req, res) =>
    send(res, await requestPasswordLink(database, vault, req.body.email, "RECOVER", staffAllowed), 202));
  app.post(`${localPasswordPath}/recovery/confirm`, local, confirmations, validate(confirmRecovery), async (req, res) => {
    await usePasswordLink(database, req.body, "RECOVER", staffAllowed);
    return send(res, { recovered: true });
  });
  app.post(`${localPasswordPath}/login`, local, signIn, validate(passwordLogin), async (req, res) =>
    send(res, await issueSession(await verifyLocalPassword(database, req.body, staffAllowed), res)));
  app.get(localPasswordPath, local, auth, ownerReads, async (req, res) => send(res, await localPasswordStatus(database, req.principal!)));
  app.post(`${localPasswordPath}/enroll`, local, auth, changes, validate(passwordEnrollment), async (req, res) =>
    send(res, await enrollLocalPassword(database, req.principal!, req.body)));
  app.post(`${localPasswordPath}/change`, local, auth, changes, validate(passwordChange), async (req, res) =>
    send(res, await changeLocalPassword(database, req.principal!, req.body)));
  app.get(localPasswordOwnerPath, local, auth, owner, googleOwner, ownerReads, async (_req, res) =>
    send(res, await listPasswordDeliveries(database)));
  app.post(`${localPasswordOwnerPath}/reveal`, local, auth, owner, googleOwner, ownerWrites, validate(outboxReveal), async (req, res) =>
    send(res, await revealPasswordDelivery(database, vault, req.principal!, req.body.id)));
  app.post(`${localPasswordOwnerPath}/revoke`, local, auth, owner, googleOwner, ownerWrites, validate(outboxDiscard), async (req, res) =>
    send(res, await discardPasswordDelivery(database, req.principal!, req.body.id)));
}
