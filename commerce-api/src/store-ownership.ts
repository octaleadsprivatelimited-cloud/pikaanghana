import { randomUUID } from "node:crypto";
import type { PrismaClient, StoreOwnership } from "@prisma/client";
import { z } from "zod";
import {
  googleAccountRole,
  lockOwnership,
  ownerContext,
} from "./auth-policy.js";
import type { Principal } from "./security.js";
import type { GoogleClaims } from "./firebase-auth.js";
import { AppError } from "./errors.js";

const unavailable = () =>
  new AppError(
    403,
    "OWNER_VERIFICATION_REQUIRED",
    "Verify the Google account you used to sign in.",
  );
const conflict = () =>
  new AppError(
    409,
    "TRANSFER_CHANGED",
    "This invitation changed or expired. Refresh the page.",
  );
const confirmation = { credential: z.string().min(1).max(8192) };
export const transferSchema = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("invite"),
    email: z.string().trim().toLowerCase().pipe(z.email().max(254)),
    ...confirmation,
  }),
  z.strictObject({
    action: z.literal("cancel"),
    invitationId: z.uuid(),
    ...confirmation,
  }),
  z.strictObject({
    action: z.literal("accept"),
    invitationId: z.uuid(),
    ...confirmation,
  }),
]);

function active(state: StoreOwnership) {
  return (
    state.expiresAt &&
    state.expiresAt.getTime() > Date.now() &&
    state.invitationId
  );
}

export async function ownershipStatus(db: PrismaClient, principal: Principal) {
  const state = ownerContext.getStore();
  if (!state || principal.authMethod !== "GOOGLE") return null;
  const user = await db.user.findUnique({
    where: { id: principal.sub },
    select: { email: true, role: true },
  });
  if (!user?.email) return null;
  const email = user.email.toLowerCase();
  const owner =
    user.role === "ADMIN" &&
    googleAccountRole(email, principal.sub, state) === "ADMIN";
  const pending = active(state)
    ? {
        email: state.pendingEmail,
        invitationId: state.invitationId,
        expiresAt: state.expiresAt,
      }
    : null;
  if (!owner && (user.role !== "CUSTOMER" || pending?.email !== email))
    return null;
  return { owner, email, pending };
}

export async function changeOwnership(
  db: PrismaClient,
  actor: Principal,
  input: z.infer<typeof transferSchema>,
  claims: GoogleClaims,
  project: string,
) {
  if (
    actor.authMethod !== "GOOGLE" ||
    !claims.email_verified ||
    claims.aud !== project ||
    !claims.auth_time ||
    Math.abs(Date.now() / 1000 - claims.auth_time) > 300
  )
    throw unavailable();
  return db.$transaction(async (tx) => {
    const state = await lockOwnership(tx);
    const accepting = input.action === "accept";
    const oldId = accepting ? state.ownerId : actor.sub;
    if (!oldId || (state.ownerId && state.ownerId !== oldId)) throw conflict();
    await tx.$queryRaw`SELECT id FROM User WHERE id IN (${oldId}, ${actor.sub}) ORDER BY id FOR UPDATE`;
    const owner = await tx.user.findUnique({ where: { id: oldId } });
    const user = accepting
      ? await tx.user.findUnique({ where: { id: actor.sub } })
      : owner;
    const identity = await tx.authIdentity.findUnique({
      where: { userId_provider: { userId: actor.sub, provider: "google" } },
    });
    if (
      !owner?.email ||
      owner.disabledAt ||
      owner.role !== "ADMIN" ||
      googleAccountRole(owner.email, oldId, state) !== "ADMIN" ||
      !user?.email ||
      user.disabledAt ||
      user.role !== actor.role ||
      user.authVersion !== (actor.authVersion ?? 0) ||
      user.email.toLowerCase() !== claims.email ||
      identity?.subject !== claims.sub ||
      identity.audience !== project ||
      identity.email?.toLowerCase() !== claims.email
    )
      throw unavailable();
    const clear = { pendingEmail: null, invitationId: null, expiresAt: null };
    if (input.action === "invite") {
      if (active(state)) throw conflict();
      if (input.email === claims.email)
        throw new AppError(
          400,
          "SAME_OWNER",
          "Enter a different email address.",
        );
      const target = await tx.user.findUnique({
        where: { email: input.email },
      });
      if (
        (target && (target.disabledAt || target.role !== "CUSTOMER")) ||
        (await tx.localStaffMember.findUnique({
          where: { email: input.email },
        }))
      )
        throw new AppError(
          409,
          "INELIGIBLE_OWNER",
          "Choose an active customer or a new Google account.",
        );
      await tx.storeOwnership.update({
        where: { id: 1 },
        data: {
          ownerId: owner.id,
          email: claims.email,
          pendingEmail: input.email,
          invitationId: randomUUID(),
          expiresAt: new Date(Date.now() + 86400000),
        },
      });
    } else {
      if (!active(state) || input.invitationId !== state.invitationId)
        throw conflict();
      if (accepting) {
        if (
          user.role !== "CUSTOMER" ||
          claims.email !== state.pendingEmail ||
          (await tx.localStaffMember.findUnique({
            where: { email: claims.email },
          }))
        )
          throw unavailable();
        const ids = [owner.id, user.id];
        const admin = await tx.role.findUniqueOrThrow({
          where: { name: "ADMIN" },
        });
        await tx.userRoleAssignment.deleteMany({
          where: { userId: { in: ids } },
        });
        await tx.userRoleAssignment.create({
          data: { userId: user.id, roleId: admin.id },
        });
        await tx.user.update({
          where: { id: owner.id },
          data: { role: "CUSTOMER", authVersion: { increment: 1 } },
        });
        await tx.user.update({
          where: { id: user.id },
          data: { role: "ADMIN", authVersion: { increment: 1 } },
        });
        await tx.session.updateMany({
          where: { userId: { in: ids }, revokedAt: null },
          data: { revokedAt: new Date() },
        });
      }
      await tx.storeOwnership.update({
        where: { id: 1 },
        data: { ...clear, ownerId: user.id, email: claims.email },
      });
    }
    await tx.auditLog.create({
      data: {
        userId: actor.sub,
        action: "ownership." + input.action,
        resource: "storeOwnership",
        resourceId: "1",
        before: { ownerId: oldId },
        after: { ownerId: user.id },
      },
    });
    return {
      transferred: accepting,
      invalidate: accepting ? [oldId, user.id] : [],
    };
  });
}
