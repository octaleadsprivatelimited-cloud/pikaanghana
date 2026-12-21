import type { PrismaClient } from "@prisma/client";
import type express from "express";
import { AppError } from "./errors.js";
import { authorize } from "./security.js";
import { validate } from "./validate.js";
import { actOnAssignedReturn, assignedReturnAction, assignedReturnQuery, assignedReturnsPath, listAssignedReturns } from "./local-staff-returns.js";
import { listOwnStaffLocations, readStaffLocations, staffLocationInput, updateStaffLocation } from "./local-staff-locations.js";
import { applyStaffImport, previewStaffImport, staffImportApplySchema, staffImportPreviewSchema } from "./local-staff-import.js";
import { canReadAssignedOrders, staffCsvColumns, staffCsvPath } from "./local-staff-contract.js";
import {
  staffAssignedCustomer, staffAssignedCustomerQuery, staffAssignedOrderQuery, staffAssignedOrders, staffAssignmentOverview, staffPerformance, staffPerformanceQuery,
} from "./local-staff-assignment.js";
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
  const ownOrders: express.RequestHandler = (req, _res, next) => canReadAssignedOrders(req.principal!.permissions)
    ? next() : next(new AppError(403, "STAFF_ORDER_PERMISSION_REQUIRED", "Your role cannot view assigned orders."));
  const confirmOwner: express.RequestHandler = (req, _res, next) => {
    const then = req.principal?.authTime;
    const now = Math.floor(Date.now() / 1000);
    if (!Number.isFinite(then) || then! < now - 300 || then! > now + 30)
      return next(new AppError(401, "REAUTHENTICATION_REQUIRED", "Sign out and sign in again before changing staff access."));
    next();
  };
  const send = (res: express.Response, data: unknown, status = 200) => res.set("Cache-Control", "private, no-store").status(status).json({ success: true, data });
  app.get(`${staffCsvPath}/template.csv`, auth, ownerOnly, async (req, res) => {
    db(req);
    res.set("Cache-Control", "private, no-store").type("text/csv").attachment("pikaanghana-staff-invitations.csv").send(staffCsvColumns.join(",") + "\r\n");
  });
  app.post(`${staffCsvPath}/preview`, auth, ownerOnly, confirmOwner, limiter(12, 60_000, accountKey), validate(staffImportPreviewSchema), async (req, res) =>
    send(res, await previewStaffImport(db(req), req.principal!.sub, req.body.csv)));
  app.post(`${staffCsvPath}/apply`, auth, ownerOnly, confirmOwner, limiter(12, 60_000, accountKey), validate(staffImportApplySchema), async (req, res) => {
    const result = await applyStaffImport(db(req), req.principal!.sub, req.body);
    return send(res, result, result.replay ? 200 : 201);
  });
  app.get("/api/v1/admin/staff/directory", auth, ownerOnly, validate(staffListQuery, "query"), async (req, res) =>
    send(res, await localStaffDirectory(db(req), staffListQuery.parse(req.query))));
  app.post("/api/v1/admin/staff/directory", auth, ownerOnly, confirmOwner, limiter(15, 60_000, accountKey), validate(staffInviteSchema), async (req, res) =>
    send(res, await inviteLocalStaff(db(req), req.principal!.sub, req.body), 201));
  app.patch("/api/v1/admin/staff/directory/:id", auth, ownerOnly, confirmOwner, limiter(15, 60_000, accountKey), validate(staffPath, "params"), validate(staffUpdateSchema), async (req, res) =>
    send(res, await updateLocalStaff(db(req), req.principal!.sub, String(req.params.id), req.body)));
  app.get("/api/v1/admin/staff/directory/:id/locations", auth, ownerOnly, limiter(25, 60_000, accountKey), validate(staffPath, "params"), async (req, res) =>
    send(res, await readStaffLocations(db(req), String(req.params.id))));
  app.patch("/api/v1/admin/staff/directory/:id/locations", auth, ownerOnly, confirmOwner, limiter(20, 60_000, accountKey),
    validate(staffPath, "params"), validate(staffLocationInput), async (req, res) =>
      send(res, await updateStaffLocation(db(req), req.principal!.sub, String(req.params.id), req.body)));
  app.get("/api/v1/staff/locations", auth, ownStaff, limiter(40, 60_000, accountKey), async (req, res) =>
    send(res, await listOwnStaffLocations(db(req), req.principal!.sub)));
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
  app.get("/api/v1/staff/assigned-orders", auth, ownStaff, ownOrders, limiter(40, 60_000, accountKey),
    validate(staffAssignedOrderQuery, "query"), async (req, res) =>
      send(res, await staffAssignedOrders(db(req), req.principal!, staffAssignedOrderQuery.parse(req.query))));
  app.get("/api/v1/staff/assignment-overview", auth, ownStaff, ownOrders, limiter(40, 60_000, accountKey), async (req, res) =>
    send(res, await staffAssignmentOverview(db(req), req.principal!)));
  app.get("/api/v1/staff/assigned-customer", auth, ownStaff, ownOrders, limiter(30, 60_000, accountKey),
    validate(staffAssignedCustomerQuery, "query"), async (req, res) =>
      send(res, await staffAssignedCustomer(db(req), req.principal!, staffAssignedCustomerQuery.parse(req.query).customerId)));
  app.get(assignedReturnsPath, auth, ownStaff, authorize("returns:assigned"), limiter(40, 60_000, accountKey),
    validate(assignedReturnQuery, "query"), async (req, res) =>
      send(res, await listAssignedReturns(db(req), req.principal!, assignedReturnQuery.parse(req.query).page)));
  app.patch(`${assignedReturnsPath}/:id`, auth, ownStaff, authorize("returns:assigned"), limiter(30, 60_000, accountKey),
    validate(staffPath, "params"), validate(assignedReturnAction), async (req, res) =>
      send(res, await actOnAssignedReturn(db(req), req.principal!, String(req.params.id), req.body)));
  app.get("/api/v1/staff/performance", auth, ownStaff, limiter(30, 60_000, accountKey),
    validate(staffPerformanceQuery, "query"), async (req, res) =>
      send(res, await staffPerformance(db(req), req.principal!, staffPerformanceQuery.parse(req.query))));
  app.get("/api/v1/staff/tasks", auth, ownStaff, limiter(40, 60_000, accountKey), async (req, res) => {
    const database = db(req), member = await findOwnStaffMember(database, req.principal!.sub);
    return send(res, await staffTasks(database, member, canReadAssignedOrders(req.principal!.permissions)));
  });
  app.patch("/api/v1/staff/tasks/:id", auth, ownStaff, limiter(25, 60_000, accountKey), validate(staffPath, "params"), async (req, res) =>
    send(res, await completeStaffTask(db(req), String(req.params.id), req.principal!.sub)));
}
