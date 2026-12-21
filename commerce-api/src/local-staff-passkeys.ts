import { createHash, timingSafeEqual } from "node:crypto";
import type { Prisma, PrismaClient } from "@prisma/client";
import {
  generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse,
  type AuthenticationResponseJSON, type RegistrationResponseJSON,
} from "@simplewebauthn/server";
import { z } from "zod";
import { AppError } from "./errors.js";
import type { StaffPasskeyState } from "./local-staff-contract.js";
import type { Principal } from "./security.js";

const staffRole = (role: string) => role === "STAFF" || role === "ADMIN";
const profileKey = (id: string) => `local-staff-passkeys:${id}`;
const grantKey = (family: string) => `local-staff-passkey-grant:${family}`;
const challengeKey = (family: string, purpose: "ENROLL" | "VERIFY") => `local-staff-passkey-challenge:${family}:${purpose}`;
const assuranceMs = 12 * 60 * 60_000;
const ceremonyMs = 3 * 60_000;
const recentMs = 5 * 60_000;
const rpID = "localhost";
const rpName = "pikaanghana staff";
const credentialId = z.string().min(2).max(1400).regex(/^[A-Za-z0-9_-]+$/);
const webauthnBinary = z.string().min(2).max(32_768).regex(/^[A-Za-z0-9_-]+$/);
const publicCredential = {
  id: credentialId, rawId: credentialId, type: z.literal("public-key"),
  clientExtensionResults: z.record(z.string(), z.unknown()), authenticatorAttachment: z.enum(["platform", "cross-platform"]).optional(),
};
export const passkeyEnrollment = z.object({ label: z.string().trim().min(2).max(70).refine(label => !/[\x00-\x1f\x7f]/.test(label)),
  response: z.object({ ...publicCredential, response: z.object({ clientDataJSON: webauthnBinary, attestationObject: webauthnBinary,
    transports: z.array(z.enum(["usb", "nfc", "ble", "internal", "hybrid", "cable", "smart-card"])).max(12).optional(),
    publicKeyAlgorithm: z.number().optional(), publicKey: webauthnBinary.optional(), authenticatorData: webauthnBinary.optional(),
  }).strict() }).strict(),
}).strict();
export const passkeyProof = z.object({ ...publicCredential, response: z.object({ clientDataJSON: webauthnBinary, authenticatorData: webauthnBinary,
  signature: webauthnBinary, userHandle: webauthnBinary.optional(),
}).strict() }).strict();
export const passkeySelection = z.object({ credentialId }).strict();

const keyRecord = z.object({
  id: credentialId, label: z.string(), publicKey: webauthnBinary, counter: z.number().int().nonnegative(),
  transports: passkeyEnrollment.shape.response.shape.response.shape.transports,
  createdAt: z.iso.datetime(), lastUsedAt: z.iso.datetime().nullable(),
});
const profileRecord = z.object({ version: z.number().int().nonnegative(), credentials: z.array(keyRecord).max(5) });
const assuranceRecord = z.object({ userId: z.uuid(), version: z.number().int().nonnegative(), provedAt: z.number(), expiresAt: z.number() });
const challengeRecord = z.object({ userId: z.uuid(), version: z.number().int().nonnegative(), origin: z.string(), challenge: z.string(), expiresAt: z.number() });
type Profile = z.infer<typeof profileRecord>;
type Transaction = Prisma.TransactionClient;

export function passkeyLocalOrigin(raw: string | undefined, configured: string) {
  if (!raw) throw new AppError(403, "STAFF_PASSKEY_ORIGIN", "Open the staff portal on its configured localhost address.");
  try {
    const parsed = new URL(raw);
    if (parsed.hostname === rpID && (parsed.protocol === "http:" || parsed.protocol === "https:") && raw === parsed.origin &&
      configured.split(",").map(item => item.trim()).includes(raw)) return raw;
  } catch { /* malformed origin is denied below */ }
  throw new AppError(403, "STAFF_PASSKEY_ORIGIN", "Open the staff portal on its configured localhost address.");
}

function familyOf(actor: Principal) {
  if (!staffRole(actor.role) || !actor.sessionFamily || !z.uuid().safeParse(actor.sessionFamily).success || typeof actor.authTime !== "number" || !Number.isFinite(actor.authTime))
    throw new AppError(403, "STAFF_PASSKEY_SESSION", "Sign in with your verified staff or store-owner account.");
  return actor.sessionFamily;
}

function recentGoogle(actor: Principal) {
  const verifiedAt = (actor.authTime ?? 0) * 1000;
  if (actor.authMethod === "PASSWORD" || verifiedAt < Date.now() - recentMs || verifiedAt > Date.now() + 30_000)
    throw new AppError(403, "STAFF_PASSKEY_SIGNIN", "Sign out and verify your Google account again before changing passkeys.");
}

async function profile(db: Transaction, userId: string): Promise<Profile> {
  const row = await db.setting.findUnique({ where: { key: profileKey(userId) }, select: { value: true } });
  if (!row) return { version: 0, credentials: [] };
  const parsed = profileRecord.safeParse(row.value);
  if (!parsed.success) throw new AppError(503, "STAFF_PASSKEY_UNAVAILABLE", "The staff security profile is unavailable.");
  return parsed.data;
}

async function assurance(db: Transaction, actor: Principal, current: Profile) {
  if (!actor.sessionFamily) return null;
  const row = await db.setting.findUnique({ where: { key: grantKey(actor.sessionFamily) }, select: { value: true } });
  const parsed = assuranceRecord.safeParse(row?.value);
  if (!parsed.success || parsed.data.userId !== actor.sub || parsed.data.version !== current.version || parsed.data.expiresAt <= Date.now()) return null;
  return parsed.data;
}

async function enrollmentRequired(db: Transaction, actor: Principal) {
  if (actor.role !== "STAFF") return false;
  const member = await db.localStaffMember.findUnique({ where: { userId: actor.sub }, select: { requirePasskey: true } });
  return member?.requirePasskey ?? false;
}

export async function assertLocalStaffPasskey(db: Transaction, actor: Principal) {
  if (!staffRole(actor.role)) return;
  const current = await profile(db, actor.sub);
  if (!current.credentials.length) {
    if (actor.authMethod === "PASSWORD") throw new AppError(403, "STAFF_PASSKEY_REQUIRED", "Sign in with Google to restore your staff passkey.");
    if (await enrollmentRequired(db, actor)) throw new AppError(403, "STAFF_PASSKEY_ENROLLMENT_REQUIRED", "Register a passkey to finish your staff sign-in.");
    return;
  }
  if (!await assurance(db, actor, current))
    throw new AppError(403, "STAFF_PASSKEY_REQUIRED", "Verify a staff passkey to finish this sign-in.");
}

export async function readStaffPasskeys(db: Transaction, actor: Principal): Promise<StaffPasskeyState> {
  familyOf(actor);
  const current = await profile(db, actor.sub);
  const active = await assurance(db, actor, current);
  return {
    enrolled: current.credentials.length > 0, required: current.credentials.length > 0 || await enrollmentRequired(db, actor), verified: Boolean(active),
    expiresAt: active ? new Date(active.expiresAt).toISOString() : null,
    keys: active ? current.credentials.map(({ id, label, createdAt, lastUsedAt }) => ({ id, label, createdAt, lastUsedAt })) : [],
  };
}

async function protectEnrollment(db: Transaction, actor: Principal, current: Profile) {
  recentGoogle(actor);
  if (!current.credentials.length) return;
  const active = await assurance(db, actor, current);
  if (!active || Date.now() - active.provedAt > recentMs)
    throw new AppError(403, "STAFF_RECENT_PASSKEY_REQUIRED", "Verify your current passkey before changing your keys.");
}

async function writeRecord(tx: Transaction, key: string, value: Prisma.InputJsonValue) {
  await tx.setting.upsert({ where: { key }, update: { value }, create: { key, value } });
}

async function lockUser(tx: Transaction, sub: string) {
  const identities = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT staff.id FROM User staff
    WHERE staff.id = ${sub} AND staff.disabledAt IS NULL AND staff.role IN ('ADMIN', 'STAFF') FOR UPDATE
  `;
  if (!identities.length) throw new AppError(403, "STAFF_PASSKEY_SESSION", "Your staff identity is no longer active.");
}

export async function credentialsOptions(db: PrismaClient, actor: Principal, origin: string, purpose: "ENROLL" | "VERIFY") {
  const family = familyOf(actor);
  return db.$transaction(async tx => {
    await lockUser(tx, actor.sub);
    const current = await profile(tx, actor.sub);
    if (purpose === "ENROLL") {
      await protectEnrollment(tx, actor, current);
      if (current.credentials.length >= 5) throw new AppError(409, "STAFF_PASSKEY_LIMIT", "Remove an unused passkey before adding another.");
    } else if (!current.credentials.length) throw new AppError(409, "STAFF_PASSKEY_MISSING", "Enroll a staff passkey first.");
    const credentials = current.credentials.map(({ id, transports }) => ({ id, transports }));
    const options = purpose === "ENROLL" ? await generateRegistrationOptions({
      rpID, rpName, userName: `staff-${actor.sub}`, userDisplayName: "pikaanghana staff", userID: createHash("sha256").update(actor.sub).digest(),
      timeout: 90_000, attestationType: "none", excludeCredentials: credentials,
      authenticatorSelection: { residentKey: "preferred", userVerification: "required" }, supportedAlgorithmIDs: [-7, -257],
    }) : await generateAuthenticationOptions({ rpID, allowCredentials: credentials, userVerification: "required", timeout: 90_000 });
    await writeRecord(tx, challengeKey(family, purpose), { userId: actor.sub, version: current.version, origin, challenge: options.challenge, expiresAt: Date.now() + ceremonyMs });
    return options;
  }, { isolationLevel: "ReadCommitted" });
}

function keyHash(id: string) {
  return `local-staff-passkey-id:${createHash("sha256").update(id).digest("hex")}`;
}

async function consumeChallenge(db: PrismaClient, actor: Principal, origin: string, purpose: "ENROLL" | "VERIFY") {
  const family = familyOf(actor);
  return db.$transaction(async tx => {
    await lockUser(tx, actor.sub);
    const key = challengeKey(family, purpose);
    const row = await tx.setting.findUnique({ where: { key }, select: { value: true } });
    if (row) await tx.setting.delete({ where: { key } });
    const parsed = challengeRecord.safeParse(row?.value);
    if (!parsed.success || parsed.data.userId !== actor.sub || parsed.data.origin !== origin || parsed.data.expiresAt <= Date.now()) return null;
    return parsed.data;
  }, { isolationLevel: "ReadCommitted" });
}

const proofFailed = () => new AppError(403, "STAFF_PASSKEY_INVALID", "Passkey verification failed. Start a new request.");

async function auditPasskey(tx: Transaction, actor: Principal, action: string) {
  await tx.auditLog.create({ data: { userId: actor.sub, action, resource: "local_staff", resourceId: actor.sub } });
}

async function grant(tx: Transaction, actor: Principal, version: number) {
  const provedAt = Date.now();
  await writeRecord(tx, grantKey(familyOf(actor)), { userId: actor.sub, version, provedAt, expiresAt: provedAt + assuranceMs });
}

export async function enrollStaffPasskey(db: PrismaClient, actor: Principal, origin: string, input: z.infer<typeof passkeyEnrollment>) {
  const challenge = await consumeChallenge(db, actor, origin, "ENROLL");
  if (!challenge) throw proofFailed();
  const result = await verifyRegistrationResponse({ response: input.response as RegistrationResponseJSON, expectedChallenge: challenge.challenge,
    expectedOrigin: origin, expectedRPID: rpID, requireUserPresence: true, requireUserVerification: true, supportedAlgorithmIDs: [-7, -257],
  }).catch(() => null);
  if (!result?.verified) throw proofFailed();
  const { credential } = result.registrationInfo;
  await db.$transaction(async tx => {
    await lockUser(tx, actor.sub);
    const current = await profile(tx, actor.sub);
    await protectEnrollment(tx, actor, current);
    if (current.version !== challenge.version || current.credentials.length >= 5) throw proofFailed();
    const unique = await tx.setting.createMany({ data: { key: keyHash(credential.id), value: { userId: actor.sub } }, skipDuplicates: true });
    if (unique.count !== 1) throw new AppError(409, "STAFF_PASSKEY_IN_USE", "This passkey is already registered.");
    const version = current.version + 1;
    const credentials = [...current.credentials, { id: credential.id, label: input.label, publicKey: Buffer.from(credential.publicKey).toString("base64url"),
      counter: credential.counter, transports: input.response.response.transports ?? [], createdAt: new Date().toISOString(), lastUsedAt: null }];
    await writeRecord(tx, profileKey(actor.sub), { version, credentials });
    await grant(tx, actor, version);
    await auditPasskey(tx, actor, "staff.passkey_enrolled");
  }, { isolationLevel: "ReadCommitted" });
  return readStaffPasskeys(db, actor);
}

export async function verifyStaffPasskey(db: PrismaClient, actor: Principal, origin: string, input: z.infer<typeof passkeyProof>) {
  const challenge = await consumeChallenge(db, actor, origin, "VERIFY");
  if (!challenge) throw proofFailed();
  await db.$transaction(async tx => {
    await lockUser(tx, actor.sub);
    const current = await profile(tx, actor.sub);
    const credential = current.credentials.find(row => row.id === input.id);
    if (current.version !== challenge.version || !credential) throw proofFailed();
    if (input.response.userHandle) {
      const actual = Buffer.from(input.response.userHandle, "base64url"), expected = createHash("sha256").update(actor.sub).digest();
      if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) throw proofFailed();
    }
    const result = await verifyAuthenticationResponse({ response: input as AuthenticationResponseJSON,
      expectedChallenge: challenge.challenge, expectedOrigin: origin, expectedRPID: rpID, requireUserVerification: true,
      credential: { id: credential.id, publicKey: Buffer.from(credential.publicKey, "base64url"), counter: credential.counter, transports: credential.transports },
    }).catch(() => null);
    if (!result?.verified) throw proofFailed();
    const credentials = current.credentials.map(row => row === credential ? { ...row, transports: row.transports ?? [],
      counter: result.authenticationInfo.newCounter, lastUsedAt: new Date().toISOString() } : { ...row, transports: row.transports ?? [] });
    await writeRecord(tx, profileKey(actor.sub), { version: current.version, credentials });
    await grant(tx, actor, current.version);
    await auditPasskey(tx, actor, "staff.passkey_verified");
  }, { isolationLevel: "ReadCommitted" });
  return readStaffPasskeys(db, actor);
}

export async function removeStaffPasskey(db: PrismaClient, actor: Principal, id: string) {
  await db.$transaction(async tx => {
    await lockUser(tx, actor.sub);
    const current = await profile(tx, actor.sub);
    await protectEnrollment(tx, actor, current);
    if (current.credentials.length <= 1) throw new AppError(409, "STAFF_PASSKEY_LAST", "Register a replacement passkey before removing your last key.");
    const credentials = current.credentials.filter(row => row.id !== id);
    if (credentials.length === current.credentials.length) throw new AppError(404, "STAFF_PASSKEY_MISSING", "This passkey was not found.");
    const version = current.version + 1;
    await writeRecord(tx, profileKey(actor.sub), { version, credentials: credentials.map(row => ({ ...row, transports: row.transports ?? [] })) });
    await tx.setting.deleteMany({ where: { key: keyHash(id) } });
    await grant(tx, actor, version);
    await auditPasskey(tx, actor, "staff.passkey_removed");
  }, { isolationLevel: "ReadCommitted" });
  return readStaffPasskeys(db, actor);
}
