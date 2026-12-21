import type { PrismaClient } from "@prisma/client";
import type express from "express";
import { AppError } from "./errors.js";
import { staffPasskeyPath } from "./local-staff-contract.js";
import {
  credentialsOptions, enrollStaffPasskey, passkeyEnrollment, passkeyLocalOrigin, passkeyProof, passkeySelection,
  readStaffPasskeys, removeStaffPasskey, verifyStaffPasskey,
} from "./local-staff-passkeys.js";
import { validate } from "./validate.js";

export function registerLocalStaffPasskeyRoutes(app: express.Express, props: {
  identityAuth: express.RequestHandler;
  databaseFor: (request: express.Request) => PrismaClient | undefined;
  limiter: (limit: number, windowMs: number, key?: (request: express.Request) => string | undefined) => express.RequestHandler;
  origins: string;
}) {
  const { identityAuth, databaseFor, limiter, origins } = props;
  const db = (req: express.Request) => {
    const database = databaseFor(req);
    if (!database) throw new AppError(404, "LOCAL_STAFF_UNAVAILABLE", "Staff passkeys are available in the local workspace.");
    return database;
  };
  const staffOnly: express.RequestHandler = (req, _res, next) =>
    req.principal?.role === "STAFF" || req.principal?.role === "ADMIN" ? next()
      : next(new AppError(403, "STAFF_REQUIRED", "Sign in with your verified staff or store-owner account."));
  const actorKey = (req: express.Request) => req.principal?.sub;
  const origin = (req: express.Request) => passkeyLocalOrigin(req.get("origin"), origins);
  const send = (res: express.Response, data: unknown) => res.set("Cache-Control", "private, no-store").json({ success: true, data });
  const read = limiter(45, 60_000, actorKey), ceremony = limiter(25, 60_000, actorKey);
  app.get(staffPasskeyPath, identityAuth, staffOnly, read, async (req, res) =>
    send(res, await readStaffPasskeys(db(req), req.principal!)));
  app.post(`${staffPasskeyPath}/enroll/options`, identityAuth, staffOnly, ceremony, async (req, res) =>
    send(res, await credentialsOptions(db(req), req.principal!, origin(req), "ENROLL")));
  app.post(`${staffPasskeyPath}/enroll`, identityAuth, staffOnly, ceremony, validate(passkeyEnrollment), async (req, res) =>
    send(res, await enrollStaffPasskey(db(req), req.principal!, origin(req), req.body)));
  app.post(`${staffPasskeyPath}/verify/options`, identityAuth, staffOnly, ceremony, async (req, res) =>
    send(res, await credentialsOptions(db(req), req.principal!, origin(req), "VERIFY")));
  app.post(`${staffPasskeyPath}/verify`, identityAuth, staffOnly, ceremony, validate(passkeyProof), async (req, res) =>
    send(res, await verifyStaffPasskey(db(req), req.principal!, origin(req), req.body)));
  app.delete(staffPasskeyPath, identityAuth, staffOnly, ceremony, validate(passkeySelection), async (req, res) => {
    db(req);
    origin(req);
    return send(res, await removeStaffPasskey(db(req), req.principal!, req.body.credentialId));
  });
}
