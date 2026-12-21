import type express from "express";
import type { PrismaClient } from "@prisma/client";
import { z } from "zod";
import { AppError } from "./errors.js";
import { localCheckoutRequest } from "./local-checkout-payments.js";
import { changeMembership, changeMembershipRenewal, customerMembership, membershipBillingTick, membershipCancel, membershipJoin, membershipPlans, membershipPlanSave,
  membershipRenewal, runDueLocalMemberships, saveMembershipPlan } from "./local-membership.js";
import { authorize } from "./security.js";
import { validate } from "./validate.js";

type Settings = { db?: PrismaClient; environment: string; databaseUrl: string; auth: express.RequestHandler; limiter: (limit: number, duration: number) => express.RequestHandler };
const params = z.object({ id: z.uuid() });
export function registerLocalMembershipRoutes(app: express.Express, { db, environment, databaseUrl, auth, limiter }: Settings) {
  const local: express.RequestHandler = (request, response, next) => {
    response.set("Cache-Control", "private, no-store");
    if (!db || !localCheckoutRequest(environment, databaseUrl, request)) throw new AppError(404, "MEMBERSHIPS_UNAVAILABLE", "Local memberships are unavailable.");
    next();
  };
  const verified: express.RequestHandler = async (request, _response, next) => {
    const user = request.principal;
    if (user?.role !== "CUSTOMER" || !await db!.user.findFirst({ where: { id: user.sub, role: "CUSTOMER", disabledAt: null, verifiedAt: { not: null } }, select: { id: true } }))
      throw new AppError(403, "MEMBERSHIP_ACCOUNT_REQUIRED", "Sign in with a verified customer account.");
    next();
  };
  const admin = "/api/v1/admin/memberships";
  const account = "/api/v1/account/membership";
  const manage = authorize("marketing:update");
  const out = (response: express.Response, data: unknown, status = 200) => response.status(status).json({ success: true, data });
  app.get(admin, local, auth, manage, limiter(40, 60_000), async (_request, response) => out(response, await membershipPlans(db!)));
  app.post(admin, local, auth, manage, limiter(15, 60_000), validate(membershipPlanSave), async (request, response) =>
    out(response, await saveMembershipPlan(db!, request.principal!.sub, request.body), 201));
  app.put(`${admin}/:id`, local, auth, manage, limiter(15, 60_000), validate(params, "params"), validate(membershipPlanSave), async (request, response) =>
    out(response, await saveMembershipPlan(db!, request.principal!.sub, request.body, params.parse(request.params).id)));
  app.post(`${admin}/run-billing`, local, auth, authorize("marketing:update", "payments:review"), limiter(6, 60_000), validate(membershipBillingTick), async (_request, response) =>
    out(response, await runDueLocalMemberships(db!)));
  app.get(account, local, auth, verified, limiter(40, 60_000), async (request, response) => out(response, await customerMembership(db!, request.principal!.sub)));
  app.post(`${account}/join`, local, auth, verified, limiter(12, 60_000), validate(membershipJoin), async (request, response) =>
    out(response, await changeMembership(db!, request.principal!.sub, "JOIN", request.body)));
  app.post(`${account}/cancel`, local, auth, verified, limiter(12, 60_000), validate(membershipCancel), async (request, response) =>
    out(response, await changeMembership(db!, request.principal!.sub, "CANCEL", request.body)));
  app.put(`${account}/renewal`, local, auth, verified, limiter(12, 60_000), validate(membershipRenewal), async (request, response) =>
    out(response, await changeMembershipRenewal(db!, request.principal!.sub, request.body)));
}
