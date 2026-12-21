import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { Prisma, type PrismaClient } from "@prisma/client";
import { AppError } from "./errors.js";
import type { Principal, SecretVault } from "./security.js";

const derive = promisify(scrypt);
const failedLimit = 5;
const cooldownMs = 15 * 60_000;
const unlockMs = 30 * 60_000;
const keyFor = (actor: Principal) => `local-pos-pin:${actor.sub}`;

type PinState = {
  salt: string; digest: string; failed: number; blockedUntil: number; family: string | null; expiresAt: number;
};
const read = (vault: SecretVault, value: Prisma.JsonValue): PinState | null =>
  typeof value === "string" ? vault.decrypt<PinState>(value) : null;

function familyFor(actor: Principal) {
  if (!actor.sessionFamily || !Number.isFinite(actor.authTime)) throw new AppError(403, "POS_VERIFIED_SESSION_REQUIRED", "Sign in again with your verified staff or owner account.");
  return actor.sessionFamily;
}

function active(state: PinState | null, actor: Principal, now = Date.now()) {
  return Boolean(state && actor.sessionFamily && state.family === actor.sessionFamily && state.expiresAt > now && state.blockedUntil <= now);
}

export async function posPinStatus(db: PrismaClient, vault: SecretVault, actor: Principal) {
  const value = await db.setting.findUnique({ where: { key: keyFor(actor) }, select: { value: true } });
  const state = value ? read(vault, value.value) : null;
  const unlocked = active(state, actor);
  return { configured: !!state, unlocked, expiresAt: unlocked ? new Date(state!.expiresAt).toISOString() : null };
}

export async function requirePosUnlock(db: PrismaClient, vault: SecretVault, actor: Principal) {
  familyFor(actor);
  if (!(await posPinStatus(db, vault, actor)).unlocked)
    throw new AppError(423, "POS_REGISTER_LOCKED", "Unlock the register with your staff PIN first.");
}

function confirmSignIn(actor: Principal) {
  const then = actor.authTime ?? 0;
  const now = Math.floor(Date.now() / 1000);
  if (then < now - 300 || then > now + 30)
    throw new AppError(403, "POS_RECENT_SIGNIN_REQUIRED", "Sign out and sign in again before setting the register PIN.");
}

export async function setPosPin(db: PrismaClient, vault: SecretVault, actor: Principal, pin: string) {
  const family = familyFor(actor);
  confirmSignIn(actor);
  const salt = randomBytes(16).toString("hex");
  const digest = ((await derive(pin, salt, 32)) as Buffer).toString("hex");
  const updated = await db.$transaction(async tx => {
    const key = keyFor(actor);
    const encrypted = { salt, digest, failed: 0, blockedUntil: 0, family, expiresAt: Date.now() + unlockMs };
    const inserted = await tx.setting.createMany({ data: { key, value: vault.encrypt(encrypted), encrypted: true }, skipDuplicates: true });
    if (!inserted.count) {
      await tx.$queryRaw`SELECT \`key\` FROM Setting WHERE \`key\` = ${key} FOR UPDATE`;
      const current = await tx.setting.findUniqueOrThrow({ where: { key }, select: { value: true } });
      if (!active(read(vault, current.value), actor))
        throw new AppError(423, "POS_REGISTER_LOCKED", "Unlock the existing register PIN before changing it.");
      await tx.setting.update({ where: { key }, data: { value: vault.encrypt(encrypted), encrypted: true } });
    }
    await tx.auditLog.create({ data: { userId: actor.sub, action: "pos.pin_updated", resource: "local_pos", resourceId: actor.sub } });
    return encrypted;
  }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });
  return { configured: true, unlocked: true, expiresAt: new Date(updated.expiresAt).toISOString() };
}

export async function unlockPosPin(db: PrismaClient, vault: SecretVault, actor: Principal, pin: string) {
  const family = familyFor(actor);
  const outcome = await db.$transaction(async tx => {
    const key = keyFor(actor);
    await tx.$queryRaw`SELECT \`key\` FROM Setting WHERE \`key\` = ${key} FOR UPDATE`;
    const current = await tx.setting.findUnique({ where: { key }, select: { value: true } });
    const state = current ? read(vault, current.value) : null;
    if (!state) return null;
    const now = Date.now();
    if (state.blockedUntil > now) return { status: "blocked" } as const;
    const digest = (await derive(pin, state.salt, 32)) as Buffer;
    const matches = timingSafeEqual(digest, Buffer.from(state.digest, "hex"));
    if (!matches) {
      const failed = state.blockedUntil ? 1 : state.failed + 1;
      const blockedUntil = failed >= failedLimit ? now + cooldownMs : 0;
      const value = vault.encrypt({ ...state, failed, blockedUntil, ...(blockedUntil && { family: null, expiresAt: 0 }) });
      await tx.setting.update({ where: { key }, data: { value } });
      return blockedUntil ? { status: "blocked" } as const : { status: "failed" } as const;
    }
    const expiresAt = now + unlockMs;
    const value = vault.encrypt({ ...state, failed: 0, blockedUntil: 0, family, expiresAt });
    await tx.setting.update({ where: { key }, data: { value } });
    await tx.auditLog.create({ data: { userId: actor.sub, action: "pos.pin_unlocked", resource: "local_pos", resourceId: actor.sub } });
    return { status: "unlocked", expiresAt } as const;
  }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });
  if (!outcome) throw new AppError(409, "POS_PIN_SETUP_REQUIRED", "Set up your staff register PIN first.");
  if (outcome.status === "blocked") throw new AppError(429, "POS_PIN_LOCKOUT", "Too many incorrect attempts. Try again in 15 minutes.");
  if (outcome.status === "failed") throw new AppError(403, "POS_PIN_INVALID", "The staff register PIN is incorrect.");
  return { configured: true, unlocked: true, expiresAt: new Date(outcome.expiresAt).toISOString() };
}

export async function lockPosPin(db: PrismaClient, vault: SecretVault, actor: Principal) {
  familyFor(actor);
  return db.$transaction(async tx => {
    const key = keyFor(actor);
    await tx.$queryRaw`SELECT \`key\` FROM Setting WHERE \`key\` = ${key} FOR UPDATE`;
    const current = await tx.setting.findUnique({ where: { key }, select: { value: true } });
    const state = current ? read(vault, current.value) : null;
    if (state && state.family === actor.sessionFamily) {
      await tx.setting.update({ where: { key }, data: { value: vault.encrypt({ ...state, family: null, expiresAt: 0 }) } });
    }
    return { configured: !!state, unlocked: false, expiresAt: null };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });
}
