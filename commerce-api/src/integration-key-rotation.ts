import { Prisma, type PrismaClient } from "@prisma/client";
import { SecretVault } from "./security.js";

const batchSize = 100;
type Counts = { current: number; pending: number; rotated: number; concurrentChanges: number };
type Scan<T> = (after: string | undefined) => Promise<T[]>;

export async function rotateIntegrationEncryption(db: PrismaClient, currentKey: string, previousKey: string, apply = false) {
  if (currentKey.length < 32 || previousKey.length < 32 || currentKey === previousKey)
    throw new Error("Configure two different encryption keys before rotating stored secrets.");
  const current = new SecretVault(currentKey), previous = new SecretVault(previousKey);

  async function scan<T>(source: Scan<T>, key: (row: T) => string, encrypted: (row: T) => string,
    save: (row: T, encoded: string) => Promise<Prisma.BatchPayload>): Promise<Counts> {
    const result = { current: 0, pending: 0, rotated: 0, concurrentChanges: 0 };
    let after: string | undefined;
    while (true) {
      const rows = await source(after);
      for (const row of rows) {
        const encoded = encrypted(row);
        // Password fixture deliveries clear the ciphertext on redemption.
        if (!encoded) continue;
        try { current.decrypt(encoded); result.current++; continue; }
        catch { /* An unreadable current envelope must verify with the previous key. */ }
        const value = previous.decrypt(encoded);
        result.pending++;
        if (apply) {
          const update = await save(row, current.encrypt(value));
          if (update.count) result.rotated++;
          else result.concurrentChanges++;
        }
      }
      if (rows.length < batchSize) return result;
      after = key(rows.at(-1)!);
    }
  }

  const fromBytes = (value: Uint8Array) => Buffer.from(value).toString("base64");
  const toBytes = (value: string) => Uint8Array.from(Buffer.from(value, "base64"));
  const integrations = await scan(after => db.integrationConfig.findMany({ where: { id: { gt: after } }, orderBy: { id: "asc" }, take: batchSize,
    select: { id: true, encryptedCredentials: true, updatedAt: true } }), row => row.id,
  row => fromBytes(row.encryptedCredentials), (row, encoded) => db.integrationConfig.updateMany({
    where: { id: row.id, encryptedCredentials: row.encryptedCredentials }, data: { encryptedCredentials: toBytes(encoded), updatedAt: row.updatedAt },
  }));
  const localWebhooks = await scan(after => db.localAppWebhook.findMany({ where: { id: { gt: after } }, orderBy: { id: "asc" }, take: batchSize,
    select: { id: true, encryptedSecret: true } }), row => row.id,
  row => row.encryptedSecret, (row, encoded) => db.localAppWebhook.updateMany({
    where: { id: row.id, encryptedSecret: row.encryptedSecret }, data: { encryptedSecret: encoded },
  }));

  const settings = await scan(after => db.setting.findMany({ where: { key: { gt: after }, encrypted: true, OR: [
    { key: { startsWith: "local-pos-pin:" } }, { key: { startsWith: "local-password:delivery:" } }, { key: { startsWith: "fixture-gift-purchase:" } },
  ] }, orderBy: { key: "asc" }, take: batchSize, select: { key: true, value: true, updatedAt: true } }), row => row.key,
  row => settingCiphertext(row.key, row.value), (row, encoded) => {
    const value = typeof row.value === "string" ? encoded : {
      ...(row.value as Prisma.JsonObject), [row.key.startsWith("fixture-gift-purchase:") ? "encryptedCode" : "encrypted"]: encoded,
    } as Prisma.InputJsonObject;
    return db.setting.updateMany({ where: { key: row.key, value: { equals: row.value as Prisma.InputJsonValue } },
      data: { value, updatedAt: row.updatedAt } });
  });

  const historicalTotp = await scan(after => db.user.findMany({ where: { id: { gt: after }, totpSecret: { not: null } }, orderBy: { id: "asc" }, take: batchSize,
    select: { id: true, totpSecret: true, updatedAt: true } }), row => row.id,
  row => row.totpSecret ? fromBytes(row.totpSecret) : "", (row, encoded) => db.user.updateMany({
    where: { id: row.id, totpSecret: row.totpSecret }, data: { totpSecret: toBytes(encoded), updatedAt: row.updatedAt },
  }));
  return { integrations, localWebhooks, settings, historicalTotp };
}

function settingCiphertext(key: string, value: Prisma.JsonValue) {
  if (key.startsWith("local-pos-pin:") && typeof value === "string" && value) return value;
  if (value && typeof value === "object" && !Array.isArray(value)) {
    if (key.startsWith("local-password:delivery:") && typeof value.encrypted === "string" && (value.encrypted || value.revealed === true)) return value.encrypted;
    if (key.startsWith("fixture-gift-purchase:") && typeof value.encryptedCode === "string" && value.encryptedCode) return value.encryptedCode;
  }
  throw new Error("A known encrypted setting has an invalid envelope.");
}
