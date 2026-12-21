import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

export async function verifyEncryptionRotation(db) {
  const { rotateIntegrationEncryption } = await import("../commerce-api/src/integration-key-rotation.ts");
  const { SecretVault } = await import("../commerce-api/src/security.ts");
  const id = randomUUID(), owner = randomUUID(), app = randomUUID(), webhook = randomUUID();
  const previous = "synthetic-previous-integration-key-fixture", current = "synthetic-current-integration-key-fixture";
  const old = new SecretVault(previous), updated = new SecretVault(current);
  const integration = `fixture:${id}`, setting = `local-pos-pin:${id}`, delivery = `local-password:delivery:${id}`, gift = `fixture-gift-purchase:${id}`;
  const bytes = value => Uint8Array.from(Buffer.from(old.encrypt(value), "base64"));
  await db.user.create({ data: { id: owner, name: "Synthetic rotation owner", role: "ADMIN", email: "rotation-owner@example.test", totpSecret: bytes("old authenticator fixture") } });
  await db.localCommerceApp.create({ data: { id: app, name: "Synthetic rotation app", scopes: [], plan: "FREE" } });
  await db.localAppWebhook.create({ data: { id: webhook, appId: app, event: "ORDER_PLACED", sink: "LOCAL_INBOX", encryptedSecret: old.encrypt("webhook fixture") } });
  await db.setting.createMany({ data: [
    { key: setting, value: old.encrypt({ field: "pos fixture" }), encrypted: true },
    { key: delivery, value: { preserved: true, encrypted: old.encrypt({ field: "mail fixture" }) }, encrypted: true },
    { key: gift, value: { preserved: true, encryptedCode: old.encrypt("gift fixture") }, encrypted: true },
  ] });
  await db.integrationConfig.create({ data: { id: integration, kind: "SHIPPING", provider: "rotation-fixture", encryptedCredentials: bytes({ field: "integration fixture" }), publicConfig: {} } });

  const verify = () => rotateIntegrationEncryption(db, current, previous);
  const expected = { integrations: 1, localWebhooks: 1, settings: 3, historicalTotp: 1 };
  for (const [resource, pending] of Object.entries(await verify())) {
    assert.equal(pending.pending, expected[resource]);
    assert.equal(pending.rotated, 0);
  }
  for (const [resource, result] of Object.entries(await rotateIntegrationEncryption(db, current, previous, true))) {
    assert.equal(result.rotated, expected[resource]);
    assert.equal(result.concurrentChanges, 0);
  }
  for (const [resource, result] of Object.entries(await verify())) {
    assert.equal(result.current, expected[resource]);
    assert.equal(result.pending, 0);
  }
  const rows = await db.setting.findMany({ where: { key: { in: [setting, delivery, gift] } } });
  const from = key => rows.find(row => row.key === key).value;
  assert.deepEqual(updated.decrypt(from(setting)), { field: "pos fixture" });
  assert.equal(from(delivery).preserved, true);
  assert.deepEqual(updated.decrypt(from(delivery).encrypted), { field: "mail fixture" });
  assert.equal(updated.decrypt(from(gift).encryptedCode), "gift fixture");
  const decode = raw => updated.decrypt(Buffer.from(raw).toString("base64"));
  assert.deepEqual(decode((await db.integrationConfig.findUniqueOrThrow({ where: { id: integration } })).encryptedCredentials), { field: "integration fixture" });
  assert.equal(updated.decrypt((await db.localAppWebhook.findUniqueOrThrow({ where: { id: webhook } })).encryptedSecret), "webhook fixture");
  assert.equal(decode((await db.user.findUniqueOrThrow({ where: { id: owner } })).totpSecret), "old authenticator fixture");
}
