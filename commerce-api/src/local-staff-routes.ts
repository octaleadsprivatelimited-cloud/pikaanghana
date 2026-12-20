import type { PrismaClient } from "@prisma/client";
import type express from "express";
import { AppError } from "./errors.js";
import { authorize } from "./security.js";
import { validate } from "./validate.js";
import { assignStaffTask, completeStaffTask, findOwnStaffMember, staffTaskInput, staffTasks } from "./local-staff-tasks.js";
import {
  createLocalStaffRole, editStaffProfile, inviteLocalStaff, listLocalStaffRoles, localStaffDirectory,
  staffInviteSchema, staffListQuery, staffPath, staffProfile, staffProfileSchema, staffRoleSchema,
  staffUpdateSchema, staffWorkspaceActivity, updateLocalStaff,
} from "./local-staff.js";

export function registerLocalStaffRoutes(app: express.Express, options: {
  auth: express.RequestHandler;
  databaseFor: (request: express.Request) => PrismaClient | undefined;
  limiter: (limit: number, windowMs: number, key?: (request: express.Request) => string | undefined) => express.RequestHandler;
}) {
  const { auth, databaseFor, limiter } = options;
  const accountKey = (req: express.Request) => req.principal?.sub;
  const ownerOnly = authorize("*");
  const db = (req: express.Request) => {
    const result = databaseFor(req);
    if (!result) throw new AppError(404, "LOCAL_STAFF_UNAVAILABLE", "The local staff workspace is unavailable.");
    return result;
  };
  const ownStaff: express.RequestHandler = (req, _res, next) =>
    req.principal?.role === "STAFF" ? next() : next(new AppError(403, "STAFF_REQUIRED", "A staff account is required."));
  const confirmOwner: express.RequestHandler = (req, _res, next) => {
    const then = req.principal?.authTime;
    const now = Math.floor(Date.now() / 1000);
    if (!Number.isFinite(then) || then! < now - 300 || then! > now + 30)
      return next(new AppError(401, "REAUTHENTICATION_REQUIRED", "Sign out and sign in again before changing staff access."));
    next();
  };
  const send = (res: express.Response, data: unknown, status = 200) => res.set("Cache-Control", "private, no-store").status(status).json({ success: true, data });
  app.get("/api/v1/admin/staff/directory", auth, ownerOnly, validate(staffListQuery, "query"), async (req, res) =>
    send(res, await localStaffDirectory(db(req), staffListQuery.parse(req.query))));
  app.post("/api/v1/admin/staff/directory", auth, ownerOnly, confirmOwner, limiter(15, 60_000, accountKey), validate(staffInviteSchema), async (req, res) =>
    send(res, await inviteLocalStaff(db(req), req.principal!.sub, req.body), 201));
  app.patch("/api/v1/admin/staff/directory/:id", auth, ownerOnly, confirmOwner, limiter(15, 60_000, accountKey), validate(staffPath, "params"), validate(staffUpdateSchema), async (req, res) =>
    send(res, await updateLocalStaff(db(req), req.principal!.sub, String(req.params.id), req.body)));
  app.get("/api/v1/admin/staff/roles", auth, ownerOnly, async (req, res) =>
    send(res, await listLocalStaffRoles(db(req))));
  app.post("/api/v1/admin/staff/roles", auth, ownerOnly, confirmOwner, limiter(15, 60_000, accountKey), validate(staffRoleSchema), async (req, res) =>
    send(res, await createLocalStaffRole(db(req), req.principal!.sub, req.body), 201));
  app.get("/api/v1/admin/staff/activity", auth, ownerOnly, limiter(40, 60_000, accountKey), async (req, res) =>
    send(res, await staffWorkspaceActivity(db(req))));
  app.post("/api/v1/admin/staff/directory/:id/tasks", auth, ownerOnly, limiter(20, 60_000, accountKey), validate(staffPath, "params"), validate(staffTaskInput), async (req, res) =>
    send(res, await assignStaffTask(db(req), String(req.params.id), req.principal!.sub, req.body), 201));
  app.get("/api/v1/staff/me", auth, ownStaff, async (req, res) =>
    send(res, { profile: await staffProfile(db(req), req.principal!.sub), permissions: req.principal!.permissions }));
  app.patch("/api/v1/staff/me", auth, ownStaff, limiter(15, 60_000, accountKey), validate(staffProfileSchema), async (req, res) =>
    send(res, { profile: await editStaffProfile(db(req), req.principal!.sub, req.body), permissions: req.principal!.permissions }));
  app.get("/api/v1/staff/activity", auth, ownStaff, limiter(40, 60_000, accountKey), async (req, res) =>
    send(res, await staffWorkspaceActivity(db(req), req.principal!.sub)));
  app.get("/api/v1/staff/tasks", auth, ownStaff, limiter(40, 60_000, accountKey), async (req, res) => {
    const database = db(req), member = await findOwnStaffMember(database, req.principal!.sub);
    return send(res, await staffTasks(database, member, req.principal!.permissions.includes("orders:read")));
  });
  app.patch("/api/v1/staff/tasks/:id", auth, ownStaff, limiter(25, 60_000, accountKey), validate(staffPath, "params"), async (req, res) =>
    send(res, await completeStaffTask(db(req), String(req.params.id), req.principal!.sub)));
}
