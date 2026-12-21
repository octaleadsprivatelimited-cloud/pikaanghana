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
  auth: express.RequestHandler;
  config: AppConfig;
  db?: PrismaClient;
  vault: SecretVault;
  limiter: (limit: number, windowMs: number, key?: (request: express.Request) => string | undefined) => express.RequestHandler;
  issueSession: (identity: LocalPasswordIdentity, response: express.Response) => Promise<unknown>;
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
