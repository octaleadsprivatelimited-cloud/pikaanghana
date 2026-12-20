import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import sharp from "sharp";
import { PrismaPersistence } from "../src/persistence.js";
import {
  createAdminCustomer, exportCustomerCsv, importCustomerCsv, listCustomerGroups, removeCustomerGroup, resolveUnclaimedCustomer, saveCustomerGroup,
} from "../src/customer-workspace.js";
import { normalizedProfileImage } from "../src/customer-profile.js";

it("re-encodes small customer portraits without accepting disguised files", async () => {
  const png = await sharp({ create: { width: 20, height: 15, channels: 3, background: "pink" } }).png().toBuffer();
  const profile = await normalizedProfileImage("data:image/png;base64," + png.toString("base64"));
  expect(profile).toMatch(/^data:image\/webp;base64,/);
  expect(await sharp(Buffer.from(profile.split(",")[1]!, "base64")).metadata()).toMatchObject({ width: 256, height: 256, format: "webp" });
  await expect(normalizedProfileImage("data:image/jpeg;base64," + png.toString("base64"))).rejects.toMatchObject({ code: "PROFILE_IMAGE_INVALID" });
});

describe.skipIf(process.env.RUN_DB_TESTS !== "1")("customer operations on local MySQL", () => {
  it("previews audited imports, rejects stale batches, and merges only unclaimed records", async () => {
    const p = new PrismaPersistence();
    const key = `cust-${crypto.randomUUID()}`, actor = crypto.randomUUID(), secret = "synthetic-local-customer-csv-key";
    const targetEmail = `${key}-target@example.test`, sourceEmail = `${key}-source@example.test`;
    let groupId: string | undefined;
    try {
      await p.db.user.create({ data: { id: actor, name: "Local test administrator", email: `${key}-admin@example.test`, role: "ADMIN" } });
      const target = await createAdminCustomer(p.db, actor, { name: "Target profile", email: targetEmail });
      const csv = `email,name,delivery_mobile,tags\r\n${sourceEmail},"Duplicate, record",9123456789,"[""VIP""]"\r\n`;
      const preview = await importCustomerCsv(p.db, actor, secret, { csv });
      expect(preview).toMatchObject({ issues: [], createCount: 1, updateCount: 0, applied: false });
      expect(await p.db.user.count({ where: { email: sourceEmail } })).toBe(0);
      expect((await importCustomerCsv(p.db, actor, secret, { csv, previewToken: preview.previewToken! })).applied).toBe(true);
      await expect(importCustomerCsv(p.db, actor, secret, { csv, previewToken: preview.previewToken! })).rejects.toMatchObject({ code: "CUSTOMER_CSV_STALE" });
      const source = await p.db.user.findUniqueOrThrow({ where: { email: sourceEmail } });
      await p.updateAdminCustomer(source.id, { customerMetafields: { fit: "relaxed" }, note: "Fixture only" }, actor);
      const group = await saveCustomerGroup(p.db, actor, { name: key, filters: { tag: "VIP" } });
      groupId = group.id;
      expect((await listCustomerGroups(p.db)).find(item => item.id === group.id)).toMatchObject({ filters: { tag: "VIP" } });
      expect(source.tags).toEqual(["VIP"]);
      expect((await p.listAdminCustomersPage({ page: 1, limit: 25, search: key })).items.map(item => item.id)).toEqual(expect.arrayContaining([source.id, target.id]));
      expect((await p.listAdminCustomersPage({ page: 1, limit: 25, search: key, tag: "vip" })).items.map(item => item.id)).toEqual([source.id]);
      expect((await exportCustomerCsv(p.db, actor, false))).toContain(sourceEmail);
      expect(await resolveUnclaimedCustomer(p.db, actor, source.id, sourceEmail, targetEmail)).toEqual({ deleted: true, destinationId: target.id });
      expect(await p.db.user.findUniqueOrThrow({ where: { id: target.id } })).toMatchObject({ tags: ["VIP"], customerMetafields: { fit: "relaxed" }, note: "Fixture only" });
      await p.db.user.update({ where: { id: target.id }, data: { verifiedAt: new Date() } });
      await expect(resolveUnclaimedCustomer(p.db, actor, target.id, targetEmail)).rejects.toMatchObject({ code: "CUSTOMER_RECORD_IN_USE" });
      await removeCustomerGroup(p.db, actor, group.id);
      groupId = undefined;
      expect(await p.db.auditLog.count({ where: { userId: actor, action: "customer.duplicate_merged" } })).toBe(1);
    } finally {
      if (groupId) await p.db.customerGroup.deleteMany({ where: { id: groupId } });
      await p.db.auditLog.deleteMany({ where: { userId: actor } });
      await p.db.user.deleteMany({ where: { email: { startsWith: key } } });
      await p.disconnect();
    }
  });

  it("classifies inactive customers and only mature signed-in carts with no later order as abandoned", async () => {
    const p = new PrismaPersistence(), id = crypto.randomUUID(), cartId = crypto.randomUUID();
    const email = `segment-${id}@example.test`;
    try {
      const variant = await p.db.productVariant.findFirstOrThrow({ select: { id: true } });
      await p.db.user.create({ data: { id, email, name: "Segment fixture", createdAt: new Date(Date.now() - 120 * 86_400_000) } });
      await p.db.cart.create({ data: { id: cartId, userId: id, updatedAt: new Date(Date.now() - 2 * 86_400_000),
        items: { create: [{ variantId: variant.id, quantity: 1 }] } } });
      for (const segment of ["INACTIVE", "ABANDONED_CART"] as const) {
        const { items } = await p.listAdminCustomersPage({ page: 1, limit: 10, search: email, segment });
        expect(items[0]).toMatchObject({ id, segments: expect.arrayContaining(["INACTIVE", "ABANDONED_CART"]) });
      }
      await p.db.order.create({ data: { id, number: id, userId: id, status: "CONFIRMED", subtotal: 99, tax: 0, shipping: 0, total: 99, addressSnapshot: { paymentMethod: "cod" }, idempotencyKey: id } });
      expect((await p.listAdminCustomersPage({ page: 1, limit: 10, search: email, segment: "ABANDONED_CART" })).items).toEqual([]);
      expect((await p.getAdminCustomerDetail(id)).metrics.totalSpent).toBe(0);
    } finally {
      await p.db.order.deleteMany({ where: { id } });
      await p.db.user.deleteMany({ where: { id } });
      await p.disconnect();
    }
  });

  it("stores independent billing defaults, resets consent on a changed number and revokes suspended sessions", async () => {
    const p = new PrismaPersistence();
    const id = crypto.randomUUID(), actor = crypto.randomUUID();
    const address = { label: "Home", line1: "12 Sample Road", city: "Bengaluru", state: "Karnataka", postalCode: "560001", country: "IN" };
    try {
      await p.db.user.createMany({ data: [{ id, name: "Local customer" }, { id: actor, name: "Local administrator", role: "ADMIN" }] });
      const shipping = await p.saveAddress(id, { ...address, isDefault: true });
      const billing = await p.saveAddress(id, { ...address, label: "Billing", isDefault: false, isBillingDefault: true });
      expect(await p.listAddresses(id)).toEqual([expect.objectContaining({ id: shipping.id, isDefault: true, isBillingDefault: false }), expect.objectContaining({ id: billing.id, isDefault: false, isBillingDefault: true })]);
      await expect(p.saveAddress(actor, { ...address, isDefault: true }, shipping.id)).rejects.toMatchObject({ code: "CUSTOMER_ACCOUNT_REQUIRED" });
      await p.saveAddress(id, { ...address, label: "Updated home", isDefault: true, isBillingDefault: true }, shipping.id);
      expect((await p.listAddresses(id)).filter(item => item.isBillingDefault).map(item => item.id)).toEqual([shipping.id]);
      await expect(p.updateCustomerProfile(id, 0, { smsMarketingConsent: true })).rejects.toMatchObject({ code: "SMS_CONTACT_REQUIRED" });
      expect(await p.updateCustomerProfile(id, 0, { contactMobile: "+919123456789", smsMarketingConsent: true })).toMatchObject({ smsMarketingConsent: true, smsMarketingConsentUpdatedAt: expect.any(Date) });
      expect(await p.updateCustomerProfile(id, 0, { contactMobile: "+919133456789" })).toMatchObject({ smsMarketingConsent: false });
      await p.db.session.create({ data: { userId: id, tokenHash: id, expiresAt: new Date(Date.now() + 60000) } });
      await p.updateAdminCustomer(id, { accountStatus: "DISABLED" }, actor);
      expect(await p.db.session.findUniqueOrThrow({ where: { tokenHash: id } })).toMatchObject({ revokedAt: expect.any(Date) });
      await expect(p.updateCustomerProfile(id, 0, { name: "Unauthorised edit" })).rejects.toMatchObject({ code: "INVALID_TOKEN" });
      await p.updateAdminCustomer(id, { accountStatus: "ACTIVE" }, actor);
      expect(await p.updateCustomerProfile(id, 1, { name: "Reactivated fixture" })).toMatchObject({ name: "Reactivated fixture" });
    } finally {
      await p.db.auditLog.deleteMany({ where: { userId: { in: [id, actor] } } });
      await p.db.user.deleteMany({ where: { id: { in: [id, actor] } } });
      await p.disconnect();
    }
  });
});
