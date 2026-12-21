import { Prisma, type PrismaClient } from "@prisma/client";
import type { Request } from "express";
import { z } from "zod";
import { AppError } from "./errors.js";
import { isStoreAdminEmail } from "./auth-policy.js";
import { normalizedProfileImage } from "./customer-profile.js";
import type { GoogleClaims } from "./firebase-auth.js";
import { staffPeerAllowed, staffCidrs } from "./local-staff-network.js";
import { staffPermissions, staffPresets } from "./local-staff-contract.js";

const localHosts = new Set(["localhost", "127.0.0.1", "::1", "[::1]", "::ffff:127.0.0.1"]);
const uuid = z.uuid();
const text = (length: number) => z.string().trim().min(2).max(length).refine(value => !/[\x00-\x1f\x7f]/.test(value));
const staffName = text(100);
const email = z.string().trim().toLowerCase().pipe(z.email().max(254));
const phone = z.union([z.string().trim().regex(/^\+[1-9]\d{7,14}$/), z.literal("")]);
const photo = z.string().max(700_000).regex(/^data:image\/(?:jpeg|png|webp);base64,[a-zA-Z0-9+/]+=*$/).nullable();
export const customRolePrefix = "Local custom staff · ";
const rolePresets = Object.keys(staffPresets) as Array<keyof typeof staffPresets>;
const roleInput = z.union([z.object({ preset: z.enum(rolePresets) }).strict(), z.object({ id: uuid }).strict()]);
const pageable = z.object({ search: z.string().trim().max(100).optional(), page: z.coerce.number().int().min(1).max(1000).default(1) });
const accessExpiry = z.iso.datetime().nullable().optional();
const accessFields = { expiresAt: accessExpiry, allowedCidrs: staffCidrs.optional(), requirePasskey: z.boolean().optional() };
const staffFields = { displayName: staffName, department: text(80), designation: text(80), phone };
export const staffInviteSchema = z.object({ ...staffFields, ...accessFields, email, role: roleInput, confirmed: z.literal(true) }).strict();
export const staffUpdateSchema = z.object({ ...staffFields, ...accessFields, role: roleInput, status: z.enum(["ENABLED", "SUSPENDED", "REMOVED"]), revision: z.number().int().min(0), confirmed: z.literal(true) }).strict();
export const staffProfileSchema = z.object({ ...staffFields, photo: photo.optional(), revision: z.number().int().min(0) }).strict();
export const staffRoleSchema = z.object({ name: text(70), permissions: z.array(z.enum(staffPermissions)).min(1).max(staffPermissions.length), confirmed: z.literal(true) }).strict();
export const staffPath = z.object({ id: uuid });
export const staffListQuery = pageable;
export const localStaffSigninKinds = ["SUCCESS", "SIGNED_OUT", "VERIFICATION_FAILED", "STAFF_DENIED"] as const;

const notFound = () => new AppError(404, "STAFF_NOT_FOUND", "Staff profile not found.");
type StaffTx = Prisma.TransactionClient;
type RoleSelection = z.infer<typeof roleInput>;

export function isLocalStaffRequest(environment: string, databaseUrl: string, enabled: string | undefined, req: Request) {
  if (environment === "production" || enabled !== "true") return false;
  try {
    const database = new URL(databaseUrl);
    const rawHost = req.get("host");
    const origin = req.get("origin");
    return database.protocol === "mysql:" && localHosts.has(database.hostname) &&
      !!req.socket.remoteAddress && localHosts.has(req.socket.remoteAddress) &&
      !!rawHost && localHosts.has(new URL(`http://${rawHost}`).hostname) &&
      (!origin || localHosts.has(new URL(origin).hostname));
  } catch { return false; }
}

async function activeLocalStaff(db: PrismaClient, userId: string, email: string | null) {
  if (!email || isStoreAdminEmail(email)) return null;
  return db.localStaffMember.findFirst({
    where: { userId, email, status: "ACTIVE", OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }], user: { role: "STAFF", disabledAt: null, roleAssignments: { some: { role: { name: { startsWith: "Local " } } } } } },
    select: {
      roleId: true, expiresAt: true, allowedCidrs: true,
      user: { select: { roleAssignments: { select: { roleId: true, role: {
        select: { permissions: { select: { permission: { select: { key: true } } } } },
      } } } } },
    },
  });
}

export async function staffPermissionsForRequest(db: PrismaClient, userId: string, email: string | null, peer?: string) {
  const member = await activeLocalStaff(db, userId, email);
  if (!member || member.user?.roleAssignments.length !== 1 || !staffPeerAllowed(member.allowedCidrs, peer)) return null;
  const assignment = member.user.roleAssignments[0];
  if (!assignment || assignment.roleId !== member.roleId) return null;
  return assignment.role.permissions.map(item => item.permission.key).filter(key => staffPermissions.some(permission => permission === key));
}

async function audit(tx: StaffTx, userId: string, resourceId: string, action: string, after?: Prisma.InputJsonObject) {
  await tx.auditLog.create({ data: { userId, action, resource: "local_staff", resourceId, after } });
}

async function normalizeRole(tx: StaffTx, input: RoleSelection) {
  if ("id" in input) {
    const role = await tx.role.findFirst({ where: { id: input.id, name: { startsWith: customRolePrefix } }, select: { id: true } });
    if (!role) throw new AppError(404, "STAFF_ROLE_NOT_FOUND", "This custom role is unavailable.");
    return role;
  }
  const name = `Local staff · ${input.preset}`;
  const permissions = staffPresets[input.preset];
  const role = await tx.role.upsert({ where: { name }, update: {}, create: { name }, select: { id: true } });
  for (const key of permissions) {
    const permission = await tx.permission.upsert({ where: { key }, create: { key }, update: {}, select: { id: true } });
    await tx.rolePermission.upsert({
      where: { roleId_permissionId: { roleId: role.id, permissionId: permission.id } },
      create: { roleId: role.id, permissionId: permission.id },
      update: {},
    });
  }
  return role;
}

export async function listLocalStaffRoles(db: PrismaClient) {
  const roles = await db.role.findMany({
    where: { name: { startsWith: customRolePrefix } }, take: 100, orderBy: { name: "asc" },
    select: { id: true, name: true, permissions: { select: { permission: { select: { key: true } } } } },
  });
  return roles.map(role => ({ id: role.id, name: role.name.slice(customRolePrefix.length), permissions: role.permissions.map(entry => entry.permission.key) }));
}

export async function createLocalStaffRole(db: PrismaClient, actor: string, input: z.infer<typeof staffRoleSchema>) {
  return db.$transaction(async tx => {
    const name = customRolePrefix + input.name;
    if (await tx.role.findUnique({ where: { name }, select: { id: true } }))
      throw new AppError(409, "STAFF_ROLE_EXISTS", "A custom role with that name already exists.");
    const role = await tx.role.create({ data: { name }, select: { id: true } });
    const permissions = [...new Set(input.permissions)];
    for (const key of permissions) {
      const permission = await tx.permission.upsert({ where: { key }, create: { key }, update: {}, select: { id: true } });
      await tx.rolePermission.create({ data: { roleId: role.id, permissionId: permission.id } });
    }
    await audit(tx, actor, role.id, "staff.role_created", { permissions });
    return { id: role.id, name: input.name, permissions };
  }).catch(error => {
    if ((error as { code?: string }).code === "P2002") throw new AppError(409, "STAFF_ROLE_EXISTS", "A custom role with that name already exists.");
    throw error;
  });
}

const summary = {
  id: true, displayName: true, email: true, department: true, designation: true, phone: true, revision: true, status: true,
  role: { select: { id: true, name: true } }, expiresAt: true, allowedCidrs: true, requirePasskey: true, createdAt: true, updatedAt: true,
} satisfies Prisma.LocalStaffMemberSelect;

export async function localStaffDirectory(db: PrismaClient, query: z.infer<typeof staffListQuery>) {
  const search = query.search?.trim();
  const where: Prisma.LocalStaffMemberWhereInput = search ? { OR: [
    { email: { contains: search } }, { displayName: { contains: search } }, { department: { contains: search } },
  ] } : {};
  const [members, count] = await db.$transaction([
    db.localStaffMember.findMany({ where, select: summary, orderBy: [{ status: "asc" }, { email: "asc" }], skip: (query.page - 1) * 25, take: 25 }),
    db.localStaffMember.count({ where }),
  ]);
  return { members, count, pages: Math.max(1, Math.ceil(count / 25)) };
}

export function staffExpiry(value: string | null | undefined) {
  if (!value) return null;
  const expiry = new Date(value);
  const now = Date.now();
  if (!(expiry.getTime() > now) || expiry.getTime() > now + 366 * 86_400_000)
    throw new AppError(422, "STAFF_EXPIRY_INVALID", "Choose an expiry within the next 366 days.");
  return expiry;
}

export async function inviteStaffRecord(tx: StaffTx, actor: string, input: z.infer<typeof staffInviteSchema>) {
  if (isStoreAdminEmail(input.email))
  throw new AppError(422, "STAFF_OWNER_RESERVED", "The configured store owner cannot be invited or changed here.");
  if (await tx.user.findUnique({ where: { email: input.email }, select: { id: true } }))
    throw new AppError(409, "STAFF_EMAIL_IN_USE", "Use a separate Google address for staff access.");
  const role = await normalizeRole(tx, input.role);
  const member = await tx.localStaffMember.create({ data: {
    email: input.email, displayName: input.displayName, department: input.department, designation: input.designation,
    phone: input.phone || null, roleId: role.id, expiresAt: staffExpiry(input.expiresAt), requirePasskey: input.requirePasskey ?? false,
    allowedCidrs: input.allowedCidrs?.length ? input.allowedCidrs : Prisma.DbNull,
  }, select: summary });
  await audit(tx, actor, member.id, "staff.invited", { roleId: role.id, expiresAt: member.expiresAt?.toISOString() ?? null, networkRestricted: Boolean(input.allowedCidrs?.length), requirePasskey: member.requirePasskey });
  return member;
}

export async function inviteLocalStaff(db: PrismaClient, actor: string, input: z.infer<typeof staffInviteSchema>) {
  return db.$transaction(tx => inviteStaffRecord(tx, actor, input)).catch(error => {
    if ((error as { code?: string }).code === "P2002") throw new AppError(409, "STAFF_INVITE_EXISTS", "This email already has a staff access record.");
    throw error;
  });
}

export async function updateLocalStaff(db: PrismaClient, actor: string, id: string, input: z.infer<typeof staffUpdateSchema>) {
  return db.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM LocalStaffMember WHERE id = ${id} FOR UPDATE`;
    const old = await tx.localStaffMember.findUnique({ where: { id } });
    if (!old || isStoreAdminEmail(old.email)) throw notFound();
    if (old.revision !== input.revision) throw new AppError(409, "STAFF_CHANGED", "Reload the staff record before changing it.");
    if (old.status === "REMOVED") throw new AppError(409, "STAFF_REMOVED", "This staff record was removed.");
    const role = input.status === "REMOVED" ? { id: old.roleId } : await normalizeRole(tx, input.role);
    const status = input.status === "ENABLED" ? (old.userId ? "ACTIVE" : "INVITED") : input.status;
    const savedExpiry = old.expiresAt?.toISOString() ?? null;
    const expiry = input.expiresAt === undefined || input.expiresAt === savedExpiry ? old.expiresAt : staffExpiry(input.expiresAt);
    const cidrs = input.allowedCidrs ?? old.allowedCidrs;
    const cidrsChanged = input.allowedCidrs !== undefined && JSON.stringify(input.allowedCidrs) !== JSON.stringify(old.allowedCidrs ?? []);
    const requirePasskey = input.requirePasskey ?? old.requirePasskey;
    const accessChanged = requirePasskey !== old.requirePasskey || role.id !== old.roleId || status !== old.status || savedExpiry !== (expiry?.toISOString() ?? null) || cidrsChanged;
    if (old.userId) {
      await tx.$queryRaw`SELECT id FROM User WHERE id = ${old.userId} FOR UPDATE`;
      if (accessChanged) {
        await tx.userRoleAssignment.deleteMany({ where: { userId: old.userId } });
        if (status === "ACTIVE" && (!expiry || expiry > new Date())) await tx.userRoleAssignment.create({ data: { userId: old.userId, roleId: role.id } });
        await tx.session.updateMany({ where: { userId: old.userId, revokedAt: null }, data: { revokedAt: new Date() } });
      }
      await tx.user.updateMany({ where: { id: old.userId, role: "STAFF" }, data: {
        name: status === "REMOVED" ? "Former staff" : input.displayName,
        ...(accessChanged && { authVersion: { increment: 1 }, disabledAt: status === "ACTIVE" ? null : new Date() }),
      } });
    }
    const member = await tx.localStaffMember.update({ where: { id }, select: summary, data: {
      displayName: status === "REMOVED" ? "Former staff" : input.displayName,
      department: status === "REMOVED" ? "" : input.department,
      designation: status === "REMOVED" ? "" : input.designation,
      phone: status === "REMOVED" ? null : input.phone || null,
      ...(status === "REMOVED" && { photo: null }),
      roleId: role.id, status, expiresAt: expiry, requirePasskey, allowedCidrs: status === "REMOVED" || !Array.isArray(cidrs) || !cidrs.length ? Prisma.DbNull : cidrs, revision: { increment: 1 },
    } });
    await audit(tx, actor, id, "staff.updated", { priorStatus: old.status, status, roleId: role.id, accessChanged, expiresAt: expiry?.toISOString() ?? null, cidrsChanged, requirePasskey });
    return member;
  }, { isolationLevel: "ReadCommitted" });
}

export async function acceptLocalStaffGoogle(db: PrismaClient, address: string, subject: string, projectId: string, claims: GoogleClaims, peer?: string) {
  if (isStoreAdminEmail(address) || !await db.localStaffMember.findUnique({ where: { email: address }, select: { id: true } })) return null;
  const now = Math.floor(Date.now() / 1000);
  if (claims.email_verified !== true || claims.aud !== projectId || claims.iss !== `https://securetoken.google.com/${projectId}` ||
      !Number.isFinite(claims.exp) || claims.exp <= now || typeof claims.auth_time !== "number" || !Number.isFinite(claims.auth_time) || claims.auth_time < now - 300 || claims.auth_time > now + 30)
    throw new AppError(401, "INVALID_GOOGLE_TOKEN", "Firebase Google credential could not be verified.");
  return db.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM LocalStaffMember WHERE email = ${address} FOR UPDATE`;
    const member = await tx.localStaffMember.findUnique({ where: { email: address } });
    if (!member || isStoreAdminEmail(address)) return null;
    if ((member.status !== "INVITED" && member.status !== "ACTIVE") || (member.expiresAt && member.expiresAt <= new Date()) || !staffPeerAllowed(member.allowedCidrs, peer))
      throw new AppError(403, "STAFF_ACCESS_UNAVAILABLE", "Staff access is unavailable.");
    const linked = await tx.authIdentity.findUnique({ where: { provider_subject: { provider: "google", subject } },
      select: { id: true, userId: true, audience: true, email: true, user: { select: { role: true, disabledAt: true } } },
    });
    if (member.status === "ACTIVE") {
      if (!linked || linked.userId !== member.userId || linked.audience !== projectId || linked.email !== address || linked.user.role !== "STAFF" || linked.user.disabledAt)
        throw new AppError(403, "STAFF_ACCESS_UNAVAILABLE", "Staff access is unavailable.");
      await tx.authIdentity.update({ where: { id: linked.id }, data: { lastAuthenticatedAt: new Date() } });
      return linked.userId;
    }
    if (linked || member.userId || await tx.user.findUnique({ where: { email: address }, select: { id: true } }))
      throw new AppError(403, "STAFF_ACCESS_UNAVAILABLE", "Use a separate verified Google account for staff access.");
    const account = await tx.user.create({ data: {
      email: address, name: member.displayName, role: "STAFF", verifiedAt: new Date(), authVersion: 1,
      authIdentities: { create: { provider: "google", subject, audience: projectId, email: address } },
      roleAssignments: { create: { roleId: member.roleId } },
    }, select: { id: true } });
    await tx.localStaffMember.update({ where: { id: member.id }, data: { status: "ACTIVE", userId: account.id, revision: { increment: 1 } } });
    await audit(tx, account.id, member.id, "staff.invite_accepted", { roleId: member.roleId });
    return account.id;
  }, { isolationLevel: "ReadCommitted" });
}

export async function recordStaffSignin(db: PrismaClient, kind: typeof localStaffSigninKinds[number], device: string, userId?: string) {
  await db.localSigninEvent.create({ data: { kind, device, userId } });
}

export async function staffWorkspaceActivity(db: PrismaClient, userId?: string) {
  const cutoff = new Date(Date.now() - 30 * 86_400_000);
  const [signins, activity, recentFailures] = await Promise.all([
    db.localSigninEvent.findMany({ where: { ...(userId && { userId }), createdAt: { gte: cutoff } }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 50,
      select: { id: true, kind: true, device: true, createdAt: true, ...(!userId && { user: { select: { name: true } } }) } }),
    db.auditLog.findMany({ where: { ...(userId ? { userId } : { user: { role: { in: ["ADMIN", "STAFF"] } } }), createdAt: { gte: cutoff } },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 50,
      select: { id: true, action: true, resource: true, createdAt: true, ...(!userId && { user: { select: { name: true } } }) } }),
    userId ? Promise.resolve(0) : db.localSigninEvent.count({ where: { kind: { in: ["VERIFICATION_FAILED", "STAFF_DENIED"] }, createdAt: { gte: new Date(Date.now() - 900_000) } } }),
  ]);
  return { activity, signins, rapidFailures: recentFailures >= 5 ? recentFailures : 0 };
}

export async function staffProfile(db: PrismaClient, userId: string) {
  const row = await db.localStaffMember.findFirst({ where: { userId, status: "ACTIVE" }, select: { ...summary, photo: true } });
  if (!row) throw notFound();
  return row;
}

export async function editStaffProfile(db: PrismaClient, userId: string, input: z.infer<typeof staffProfileSchema>) {
  const photoValue = input.photo ? await normalizedProfileImage(input.photo) : input.photo;
  return db.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM LocalStaffMember WHERE userId = ${userId} FOR UPDATE`;
    const row = await tx.localStaffMember.findFirst({ where: { userId, status: "ACTIVE" }, select: { id: true, revision: true } });
    if (!row) throw notFound();
    if (row.revision !== input.revision) throw new AppError(409, "STAFF_CHANGED", "Reload your profile before changing it.");
    const member = await tx.localStaffMember.update({ where: { id: row.id }, select: { ...summary, photo: true }, data: {
      displayName: input.displayName, department: input.department, designation: input.designation, phone: input.phone || null,
      ...(photoValue !== undefined && { photo: photoValue }), revision: { increment: 1 },
    } });
    await tx.user.update({ where: { id: userId }, data: { name: input.displayName } });
    await audit(tx, userId, row.id, "staff.profile_updated", { photoChanged: photoValue !== undefined });
    return member;
  }, { isolationLevel: "ReadCommitted" });
}
