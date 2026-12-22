import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from "node:crypto";
import type { Prisma, PrismaClient } from "@prisma/client";
import type { Request } from "express";
import { z } from "zod";
import { isStoreAdminEmail } from "./auth-policy.js";
import type { AppConfig } from "./config.js";
import { AppError } from "./errors.js";
import { localPasswordFixtureDomain, localPasswordMaximum, localPasswordMinimum, type LocalPasswordDelivery,
  type LocalPasswordLink, type LocalPasswordStatus } from "./local-password-contract.js";
import { readStaffPasskeys } from "./local-staff-passkeys.js";
import { isLocalStaffRequest } from "./local-staff.js";
import type { Principal, SecretVault } from "./security.js";

const base64url = /^[A-Za-z0-9_-]+$/;
const kind = z.enum(["REGISTER", "RECOVER"]);
const hash64 = z.string().length(64).regex(/^[a-f0-9]+$/);
const digest = (value: string) => createHash("sha256").update(value, "utf8").digest("hex");
const secretInput = z.string().length(43).regex(base64url);
const pass = z.string().min(1).max(localPasswordMaximum * 2);
const newPassword = pass.refine(value => {
  const size = Array.from(value).length;
  return size >= localPasswordMinimum && size <= localPasswordMaximum && !/^[\p{Z}\s]+$/u.test(value) &&
    !/[\p{Cc}\p{Cs}]/u.test(value) && !/^(.)\1+$/su.test(value) &&
    !/^(?:password|qwerty|123456|letmein|pikaanghana)[0-9!@#$%-._]*$/i.test(value);
}, `Choose a password between ${localPasswordMinimum} and ${localPasswordMaximum} characters that avoids common patterns.`);
const email = z.string().trim().toLowerCase().email().max(254);
const isFixtureEmail = (value: string) => value.endsWith("@" + localPasswordFixtureDomain);
const fixtureEmail = email.refine(isFixtureEmail, `Use a synthetic @${localPasswordFixtureDomain} email.`);
const confirmed = z.literal(true);
export const requestRegistration = z.object({ email: fixtureEmail, confirmed }).strict();
export const requestRecovery = z.object({ email: fixtureEmail, confirmed }).strict();
export const confirmRegistration = z.object({ token: secretInput, password: newPassword,
  displayName: z.string().trim().min(2).max(80).refine(value => !/[\p{Cc}\p{Cs}]/u.test(value)), confirmed }).strict();
export const confirmRecovery = z.object({ token: secretInput, password: newPassword, confirmed }).strict();
export const passwordLogin = z.object({ email, password: pass }).strict();
export const passwordEnrollment = z.object({ password: newPassword, confirmed }).strict();
export const passwordChange = z.object({ currentPassword: pass, newPassword, confirmed }).strict();
export const outboxReveal = z.object({ id: z.uuid(), confirmed }).strict();
export const outboxDiscard = z.object({ id: z.uuid(), confirmed }).strict();

const saltSchema = z.string().length(32).regex(/^[a-f0-9]+$/);
const credentialsSchema = z.object({ salt: saltSchema, digest: hash64, version: z.number().int().positive() });
const challengeSchema = z.object({
  id: z.uuid(), digest: hash64, email, purpose: kind, userId: z.uuid().nullable(), authVersion: z.number().int().nonnegative(),
  credentialVersion: z.number().int().nonnegative(), expiresAt: z.number().int(),
});
const deliverySchema = z.object({ email: fixtureEmail, purpose: kind, expiresAt: z.number().int(), digest: hash64,
  encrypted: z.string(), revealed: z.boolean() });
type Delivery = z.infer<typeof deliverySchema>;
type Challenge = z.infer<typeof challengeSchema>;
type Credentials = z.infer<typeof credentialsSchema>;
type Tx = Prisma.TransactionClient;
export type LocalPasswordIdentity = { id: string; authVersion: number };
const challengeMs = 20 * 60_000;
const requestCooldownMs = 60_000;
const credentialKey = (id: string) => `local-password:credential:${id}`;
const challengeKey = (hash: string) => `local-password:challenge:${hash}`;
const deliveryKey = (id: string) => `local-password:delivery:${id}`;
const deliveryPrefix = "local-password:delivery:";
const issuanceKey = (purpose: Challenge["purpose"], address: string) => `local-password:issuance:${purpose}:${digest(address)}`;
const accept = { accepted: true as const };
const denied = () => new AppError(401, "LOCAL_PASSWORD_INVALID", "This email and password could not be verified.");
const invalidLink = () => new AppError(409, "LOCAL_PASSWORD_LINK_INVALID", "This fixture link is unavailable. Request a new link.");
const invalidSession = () => new AppError(401, "INVALID_TOKEN", "Sign in again before changing your password.");

export function isLocalPasswordRequest(config: Pick<AppConfig, "NODE_ENV" | "DATABASE_URL" | "LOCAL_PASSWORD_AUTH">, req: Request) {
  if (!isLocalStaffRequest(config.NODE_ENV, config.DATABASE_URL, config.LOCAL_PASSWORD_AUTH, req)) return false;
  try { return ["localhost", "127.0.0.1", "[::1]"].includes(new URL(config.DATABASE_URL).hostname); }
  catch { return false; }
}

function keyDerivation(password: string, salt: string) {
  return new Promise<Buffer>((resolve, reject) => scrypt(password, Buffer.from(salt, "hex"), 32,
    { N: 32_768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 }, (error, derived) => error ? reject(error) : resolve(derived)));
}

async function comparePassword(password: string, existing: Credentials | null) {
  const key = await keyDerivation(password, existing?.salt ?? "2a79113d3a58c567250e270291b1f739");
  const match = timingSafeEqual(key, Buffer.from(existing?.digest ?? "0".repeat(64), "hex"));
  return match && Boolean(existing);
}
async function protectPassword(password: string) {
  const salt = randomBytes(16).toString("hex");
  return { salt, digest: (await keyDerivation(password, salt)).toString("hex") };
}

async function credentials(tx: Tx, id: string): Promise<Credentials | null> {
  const record = await tx.setting.findUnique({ where: { key: credentialKey(id) }, select: { value: true } });
  if (!record) return null;
  const parsed = credentialsSchema.safeParse(record.value);
  if (!parsed.success) throw new AppError(503, "LOCAL_PASSWORD_UNAVAILABLE", "The local credential record is unavailable.");
  return parsed.data;
}

async function lockSetting(tx: Tx, key: string) {
  await tx.$queryRaw`SELECT \`key\` FROM Setting WHERE \`key\` = ${key} FOR UPDATE`;
}

const accountSummary = { id: true, authVersion: true, role: true, email: true, disabledAt: true, verifiedAt: true } satisfies Prisma.UserSelect;
type Account = Prisma.UserGetPayload<{ select: typeof accountSummary }>;
async function lockAccount(tx: Tx, id: string) {
  await tx.$queryRaw`SELECT id FROM User WHERE id = ${id} FOR UPDATE`;
  return tx.user.findUnique({ where: { id }, select: accountSummary });
}
function eligible(user: Account | null): user is Account {
  return Boolean(user && !user.disabledAt && user.email && !isStoreAdminEmail(user.email) &&
    (user.role === "CUSTOMER" || user.role === "STAFF"));
}

async function logPassword(tx: Tx, userId: string, action: string) {
  await tx.auditLog.create({ data: { userId, action, resource: "user", resourceId: userId } });
}

async function rotate(tx: Tx, user: Account, previous: Credentials | null, generated: Pick<Credentials, "salt" | "digest">, action: string) {
  const value = { ...generated, version: (previous?.version ?? 0) + 1 };
  const key = credentialKey(user.id);
  await tx.setting.upsert({ where: { key }, update: { value }, create: { key, value } });
  const [{ authVersion }] = await Promise.all([
    tx.user.update({ where: { id: user.id }, data: { authVersion: { increment: 1 } }, select: { authVersion: true } }),
    tx.session.updateMany({ where: { userId: user.id, revokedAt: null }, data: { revokedAt: new Date() } }),
  ]);
  await logPassword(tx, user.id, action);
  return { id: user.id, authVersion };
}

async function knownGoogle(tx: Tx, user: Account) {
  return Boolean(user.verifiedAt && await tx.authIdentity.findFirst({
    where: { userId: user.id, provider: "google", email: user.email }, select: { id: true },
  }));
}
const freshGoogle = (actor: Principal) => actor.authMethod === "GOOGLE" && typeof actor.authTime === "number" &&
  actor.authTime * 1000 >= Date.now() - 300_000 && actor.authTime * 1000 <= Date.now() + 30_000;

async function authenticateAccount(tx: Tx, user: Account | null, actor: Principal) {
  if (!eligible(user) || user.authVersion !== (actor.authVersion ?? 0) || user.role !== actor.role || !actor.sessionFamily ||
      !await tx.session.findFirst({ where: { userId: user.id, familyId: actor.sessionFamily, revokedAt: null, expiresAt: { gt: new Date() } }, select: { id: true } }))
    throw invalidSession();
  return user;
}

export async function localPasswordStatus(db: PrismaClient, actor: Principal): Promise<LocalPasswordStatus> {
  if (actor.role === "ADMIN") return { enabled: false, enrolled: false, canEnroll: false };
  const user = await db.user.findUnique({ where: { id: actor.sub }, select: accountSummary });
  if (!eligible(user) || !user.email || !isFixtureEmail(user.email)) return { enabled: false, enrolled: false, canEnroll: false };
  const enrolled = Boolean(await credentials(db, user.id));
  const canEnroll = !enrolled && freshGoogle(actor) && await knownGoogle(db, user) &&
    (user.role !== "STAFF" || (await readStaffPasskeys(db, actor)).enrolled);
  return { enabled: true, enrolled, canEnroll };
}

export async function verifyLocalPassword(db: PrismaClient, input: z.infer<typeof passwordLogin>, staffAllowed: boolean) {
  const user = await db.user.findUnique({ where: { email: input.email }, select: accountSummary });
  const current = eligible(user) && user.email && isFixtureEmail(user.email) && (user.role !== "STAFF" || staffAllowed) ? await credentials(db, user.id) : null;
  if (!await comparePassword(input.password, current) || !eligible(user))
    throw denied();
  return { id: user.id, authVersion: user.authVersion };
}

export async function enrollLocalPassword(db: PrismaClient, actor: Principal, input: z.infer<typeof passwordEnrollment>) {
  if (!freshGoogle(actor)) throw new AppError(403, "LOCAL_PASSWORD_GOOGLE_REQUIRED", "Sign in with Google again before adding a local password.");
  if (actor.role === "STAFF" && !(await readStaffPasskeys(db, actor)).enrolled)
    throw new AppError(403, "LOCAL_PASSWORD_PASSKEY_REQUIRED", "Register a staff passkey before adding a local password.");
  const generated = await protectPassword(input.password);
  await db.$transaction(async tx => {
    const user = await authenticateAccount(tx, await lockAccount(tx, actor.sub), actor);
    if (!user.email || !isFixtureEmail(user.email) || !await knownGoogle(tx, user)) throw new AppError(403, "LOCAL_PASSWORD_GOOGLE_REQUIRED", "A verified Google identity is required.");
    if (await credentials(tx, user.id)) throw new AppError(409, "LOCAL_PASSWORD_ALREADY_ENROLLED", "Change the current password instead.");
    await tx.setting.create({ data: { key: credentialKey(user.id), value: { ...generated, version: 1 } } });
    await logPassword(tx, user.id, "auth.local_password_enrolled");
  }, { isolationLevel: "ReadCommitted" });
  return { updated: true };
}

export async function changeLocalPassword(db: PrismaClient, actor: Principal, input: z.infer<typeof passwordChange>) {
  const snapshot = await credentials(db, actor.sub);
  if (!await comparePassword(input.currentPassword, snapshot)) throw denied();
  if (input.currentPassword === input.newPassword) throw new AppError(422, "LOCAL_PASSWORD_UNCHANGED", "Choose a different password.");
  const generated = await protectPassword(input.newPassword);
  await db.$transaction(async tx => {
    const user = await authenticateAccount(tx, await lockAccount(tx, actor.sub), actor);
    const previous = await credentials(tx, user.id);
    if (!previous || previous.version !== snapshot?.version) throw invalidSession();
    await rotate(tx, user, previous, generated, "auth.local_password_changed");
  }, { isolationLevel: "ReadCommitted" });
  return { updated: true };
}

export async function listPasswordDeliveries(db: PrismaClient): Promise<LocalPasswordDelivery[]> {
  const cutoff = new Date(Date.now() - challengeMs);
  const rows = await db.setting.findMany({ where: { key: { startsWith: deliveryPrefix }, updatedAt: { gt: cutoff } },
    take: 50, orderBy: [{ updatedAt: "desc" }, { key: "desc" }], select: { key: true, value: true } });
  return rows.flatMap(row => {
    const item = deliverySchema.safeParse(row.value);
    if (!item.success || item.data.expiresAt <= Date.now()) return [];
    const { email, purpose, expiresAt, revealed } = item.data;
    return [{ id: row.key.slice(deliveryPrefix.length), email, purpose, expiresAt: new Date(expiresAt).toISOString(), revealed }];
  });
}

export async function requestPasswordLink(db: PrismaClient, vault: SecretVault, address: string, purpose: Challenge["purpose"], staffAllowed: boolean) {
  const user = await db.user.findUnique({ where: { email: address }, select: accountSummary });
  if (isStoreAdminEmail(address)) return accept;
  if (purpose === "REGISTER" && (user || await db.localStaffMember.findUnique({ where: { email: address }, select: { id: true } }))) return accept;
  const current = eligible(user) ? await credentials(db, user.id) : null;
  if (purpose === "RECOVER" && (!current || !eligible(user) || (user.role === "STAFF" && !staffAllowed))) return accept;
  const key = issuanceKey(purpose, address);
  await db.$transaction(async tx => {
    const now = Date.now();
    const stale = new Date(now - 24 * 60 * 60_000);
    await tx.setting.deleteMany({ where: { updatedAt: { lt: stale }, OR: [
      { key: { startsWith: deliveryPrefix } }, { key: { startsWith: "local-password:challenge:" } }, { key: { startsWith: "local-password:issuance:" } },
    ] } });
    // Account erasure and password change lock the account first, so new reset
    // requests cannot create a link to an account that was removed meanwhile.
    if (purpose === "RECOVER") {
      const live = user && await lockAccount(tx, user.id);
      if (!user || !live || !eligible(live) || live.email !== address || live.authVersion !== user.authVersion ||
          (await credentials(tx, live.id))?.version !== current?.version) return;
    }
    await tx.setting.createMany({ data: { key, value: { digest: null, issuedAt: 0 } }, skipDuplicates: true });
    await lockSetting(tx, key);
    const initial = await tx.setting.findUniqueOrThrow({ where: { key } });
    const prior = z.object({ digest: hash64.nullable(), issuedAt: z.number().int(), deliveryId: z.uuid().optional() }).parse(initial.value);
    if (now - prior.issuedAt < requestCooldownMs) return;
    if (prior.digest) await tx.setting.deleteMany({ where: { key: { in: [challengeKey(prior.digest), ...(prior.deliveryId ? [deliveryKey(prior.deliveryId)] : [])] } } });
    const token = randomBytes(32).toString("base64url");
    const tokenDigest = digest(token), id = randomUUID(), expiresAt = now + challengeMs;
    const record = { id, digest: tokenDigest, email: address, purpose, userId: user?.id ?? null,
      authVersion: user?.authVersion ?? 0, credentialVersion: current?.version ?? 0, expiresAt } satisfies Challenge;
    const delivery = { email: address, purpose, expiresAt, digest: tokenDigest, encrypted: vault.encrypt({ token }), revealed: false } satisfies Delivery;
    await tx.setting.createMany({ data: [{ key: challengeKey(tokenDigest), value: record },
      { key: deliveryKey(id), value: delivery, encrypted: true }] });
    await tx.setting.update({ where: { key }, data: { value: { digest: tokenDigest, issuedAt: now, deliveryId: id } } });
  }, { isolationLevel: "ReadCommitted" });
  return accept;
}

export async function revealPasswordDelivery(db: PrismaClient, vault: SecretVault, actor: Principal, id: string): Promise<LocalPasswordLink> {
  return db.$transaction(async tx => {
    const key = deliveryKey(id);
    await lockSetting(tx, key);
    const row = await tx.setting.findUnique({ where: { key }, select: { value: true } });
    const parsed = deliverySchema.safeParse(row?.value);
    if (!parsed.success || parsed.data.expiresAt <= Date.now() || parsed.data.revealed) throw invalidLink();
    const payload = vault.decrypt<{ token: string }>(parsed.data.encrypted);
    await tx.setting.update({ where: { key }, data: { value: { ...parsed.data, revealed: true, encrypted: "" } } });
    await logPassword(tx, actor.sub, "auth.local_password_fixture_link_viewed");
    return { purpose: parsed.data.purpose, expiresAt: new Date(parsed.data.expiresAt).toISOString(), token: payload.token };
  }, { isolationLevel: "ReadCommitted" });
}

export async function discardPasswordDelivery(db: PrismaClient, actor: Principal, id: string) {
  const initial = await db.setting.findUnique({ where: { key: deliveryKey(id) } });
  const parsed = deliverySchema.safeParse(initial?.value);
  if (!parsed.success) return { discarded: true };
  await db.$transaction(async tx => {
    const hash = parsed.data.digest;
    await lockSetting(tx, challengeKey(hash));
    await tx.setting.deleteMany({ where: { key: { in: [challengeKey(hash), deliveryKey(id)] } } });
    await logPassword(tx, actor.sub, "auth.local_password_fixture_link_revoked");
  }, { isolationLevel: "ReadCommitted" });
  return { discarded: true };
}

export async function usePasswordLink(db: PrismaClient, input: z.infer<typeof confirmRegistration> | z.infer<typeof confirmRecovery>,
  purpose: Challenge["purpose"], staffAllowed: boolean) {
  const hash = digest(input.token);
  const key = challengeKey(hash);
  const lookup = await db.setting.findUnique({ where: { key }, select: { value: true } });
  const preview = challengeSchema.safeParse(lookup?.value);
  if (!preview.success || preview.data.purpose !== purpose || preview.data.expiresAt <= Date.now()) throw invalidLink();
  const generated = await protectPassword(input.password);
  try {
    return await db.$transaction(async tx => {
      // Keep the account-then-setting lock order used by credential changes,
      // fresh reset requests and account erasure.
      const user = purpose === "RECOVER" && preview.data.userId ? await lockAccount(tx, preview.data.userId) : null;
      await lockSetting(tx, key);
      const row = await tx.setting.findUnique({ where: { key }, select: { value: true } });
      const parsed = challengeSchema.safeParse(row?.value);
      if (!parsed.success || parsed.data.purpose !== purpose || parsed.data.expiresAt <= Date.now()) throw invalidLink();
      const details = parsed.data;
      let identity: LocalPasswordIdentity;
      if (purpose === "REGISTER" && "displayName" in input) {
        if (details.userId || isStoreAdminEmail(details.email) ||
          await tx.localStaffMember.findUnique({ where: { email: details.email }, select: { id: true } })) throw invalidLink();
        const user = await tx.user.create({ data: { role: "CUSTOMER", email: details.email, name: input.displayName, verifiedAt: new Date(), authVersion: 1 },
          select: accountSummary });
        await tx.setting.create({ data: { key: credentialKey(user.id), value: { ...generated, version: 1 } } });
        await logPassword(tx, user.id, "auth.local_password_registered");
        identity = { id: user.id, authVersion: user.authVersion };
      } else if (purpose === "RECOVER") {
        if (!user || user.id !== details.userId || !eligible(user) || user.email !== details.email || user.authVersion !== details.authVersion ||
          (user.role === "STAFF" && !staffAllowed)) throw invalidLink();
        const existing = await credentials(tx, user.id);
        if (!existing || existing.version !== details.credentialVersion) throw invalidLink();
        identity = await rotate(tx, user, existing, generated, "auth.local_password_recovered");
      } else throw invalidLink();
      await tx.setting.deleteMany({ where: { key: { in: [key, deliveryKey(details.id)] } } });
      return identity;
    }, { isolationLevel: "ReadCommitted", timeout: 15_000 });
  } catch (error) {
    if ((error as { code?: string }).code === "P2002") throw invalidLink();
    throw error;
  }
}

export async function eraseLocalPassword(tx: Tx, user: { id: string; email: string | null }) {
  const keys = [credentialKey(user.id)];
  const address = user.email?.trim().toLowerCase();
  if (address) {
    const issuance = (["REGISTER", "RECOVER"] as const).map(purpose => issuanceKey(purpose, address));
    const rows = await tx.setting.findMany({ where: { key: { in: issuance } }, select: { value: true } });
    for (const row of rows) {
      const parsed = z.object({ digest: hash64.nullable(), deliveryId: z.uuid().optional() }).safeParse(row.value);
      if (parsed.success) {
        if (parsed.data.digest) keys.push(challengeKey(parsed.data.digest));
        if (parsed.data.deliveryId) keys.push(deliveryKey(parsed.data.deliveryId));
      }
    }
    keys.push(...issuance, emailCodeKey(address, "LOGIN"), emailCodeKey(address, "RESET"));
  }
  await tx.setting.deleteMany({ where: { key: { in: keys } } });
}

const purpose = z.enum(["LOGIN", "RESET"]);
export const emailRequest = z.object({ email, purpose }).strict();
const code = z.string().regex(/^\d{6}$/);
export const emailVerify = z.discriminatedUnion("purpose", [
  z.object({ email, code, purpose: z.literal("LOGIN") }).strict(),
  z.object({ email, code, purpose: z.literal("RESET"), password: newPassword }).strict(),
]);
const emailCodeKey = (address: string, action: string) => `email-code:${action}:${digest(address)}`;
const emailChallenge = z.object({
  userId: z.string(), authVersion: z.number(), expires: z.number(), attempts: z.number(), encrypted: z.string(),
});
const codeLifetime = 10 * 60_000;
const customerSelect = { ...accountSummary, totpEnabled: true };
type Customer = Prisma.UserGetPayload<{ select: typeof customerSelect }>;
function customer(user: Customer | null, address: string): user is Customer {
  return eligible(user) && user.role === "CUSTOMER" && !user.totpEnabled && user.email?.toLowerCase() === address;
}

export async function createEmailCode(db: PrismaClient, vault: SecretVault, input: z.infer<typeof emailRequest>, value: string) {
  const key = emailCodeKey(input.email, input.purpose);
  return db.$transaction(async tx => {
    const user = await tx.user.findUnique({ where: { email: input.email }, select: customerSelect });
    if (!customer(user, input.email)) return false;
    await lockAccount(tx, user.id);
    const row = await tx.setting.findUnique({ where: { key } });
    const previous = emailChallenge.safeParse(row?.value);
    if (previous.success && previous.data.expires > Date.now() + codeLifetime - requestCooldownMs) return false;
    const data = { userId: user.id, authVersion: user.authVersion, expires: Date.now() + codeLifetime,
      attempts: 0, encrypted: vault.encrypt({ key, value }) };
    await tx.setting.upsert({ where: { key }, create: { key, value: data }, update: { value: data } });
    return { key, encrypted: data.encrypted };
  }, { isolationLevel: "ReadCommitted" });
}

export async function redeemEmailCode(db: PrismaClient, vault: SecretVault, input: z.infer<typeof emailVerify>) {
  const key = emailCodeKey(input.email, input.purpose);
  const result = await db.$transaction(async tx => {
    const account = await tx.user.findUnique({ where: { email: input.email }, select: { id: true } });
    if (!account) return null;
    await lockAccount(tx, account.id);
    const user = await tx.user.findUnique({ where: { id: account.id }, select: customerSelect });
    if (!customer(user, input.email)) return null;
    const row = await tx.setting.findUnique({ where: { key } });
    const parsed = emailChallenge.safeParse(row?.value);
    if (!parsed.success) return null;
    const challenge = parsed.data;
    if (challenge.userId !== user.id || challenge.authVersion !== user.authVersion ||
        challenge.expires <= Date.now() || challenge.attempts >= 5) return null;
    const secret = vault.decrypt<{ key: string; value: string }>(challenge.encrypted);
    if (secret.key !== key || !timingSafeEqual(Buffer.from(secret.value), Buffer.from(input.code))) {
      await tx.setting.update({ where: { key }, data: { value: { ...challenge, attempts: challenge.attempts + 1 } } });
      return null;
    }
    await tx.setting.delete({ where: { key } });
    if (!user.verifiedAt) await tx.user.update({ where: { id: user.id }, data: { verifiedAt: new Date() } });
    if (input.purpose === "RESET")
      return rotate(tx, user, await credentials(tx, user.id), await protectPassword(input.password), "auth.email_password_reset");
    await logPassword(tx, user.id, "auth.email_code_verified");
    return { id: user.id, authVersion: user.authVersion };
  }, { isolationLevel: "ReadCommitted" });
  if (!result) throw new AppError(400, "EMAIL_CODE_INVALID", "Invalid or expired code. Request another code and try again.");
  return result;
}

export async function verifyCustomerPassword(db: PrismaClient, input: z.infer<typeof passwordLogin>) {
  const user = await db.user.findUnique({ where: { email: input.email }, select: customerSelect });
  const current = customer(user, input.email) && user.verifiedAt ? await credentials(db, user.id) : null;
  if (!await comparePassword(input.password, current) || !user) throw denied();
  return { id: user.id, authVersion: user.authVersion };
}
