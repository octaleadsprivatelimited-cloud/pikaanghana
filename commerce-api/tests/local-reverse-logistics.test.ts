import express from "express";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { PrismaClient } from "@prisma/client";
import { expect, it } from "vitest";
import { errorHandler } from "../src/errors.js";
import { registerLocalReturnCarrier } from "../src/local-reverse-logistics.js";
import { updateReturnPickup } from "../src/return-logistics.js";
import { authenticate, signAccessToken, type Principal } from "../src/security.js";

const key = "synthetic-return-warehouse-fixture-signing-key";

it.skipIf(process.env.RUN_DB_TESTS !== "1")("issues a private synthetic carrier PDF and replays ordered carrier scan milestones without changing the return", async () => {
  const db = new PrismaClient();
  const [owner, stranger, admin, category, product, variant, order, orderItem, requestId, cancelledId] = Array.from({ length: 10 }, randomUUID) as [
    string, string, string, string, string, string, string, string, string, string,
  ];
  const users = [owner, stranger, admin], returns = [requestId, cancelledId];
  const app = express();
  app.use(express.json());
  const settings = { db, environment: "test", databaseUrl: process.env.DATABASE_URL || "", auth: authenticate(key),
    limiter: () => (_req: express.Request, _res: express.Response, next: express.NextFunction) => next() };
  registerLocalReturnCarrier(app, settings);
  const live = express();
  registerLocalReturnCarrier(live, { ...settings, environment: "production" });
  app.use("/live", live);
  app.use(errorHandler);
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const adminClaims: Principal = { sub: admin, role: "ADMIN", permissions: ["returns:read", "returns:update", "shipping:create"] };
  const customer = (id: string): Principal => ({ sub: id, role: "CUSTOMER", permissions: [] });
  const request = async (path: string, actor?: Principal, method = "GET", body?: object) => fetch(base + path, {
    method, ...body && { body: JSON.stringify(body) }, headers: { "content-type": "application/json",
      ...(actor && { authorization: `Bearer ${signAccessToken(actor, key)}` }) },
  });
  const staffPath = (id: string) => `/api/v1/admin/returns/${id}/test-carrier`;
  const buyerPath = (id: string) => `/api/v1/account/returns/${id}/test-carrier`;

  try {
    await db.user.createMany({ data: users.map(id => ({ id, name: "Synthetic returns fixture", role: id === admin ? "ADMIN" as const : "CUSTOMER" as const })) });
    await db.product.create({ data: { id: product, status: "ACTIVE", name: "Test return line", description: "", slug: product,
      category: { create: { id: category, name: "Test carrier fixture", slug: category } },
      variants: { create: { id: variant, sku: variant, title: "One size", price: 100, mrp: 100, weightGrams: 5, attributes: {} } } } });
    await db.order.create({ data: { id: order, userId: owner, number: order, idempotencyKey: order, status: "RETURN_APPROVED", subtotal: 200,
      total: 200, tax: 0, shipping: 0, addressSnapshot: { contact: { email: "omit-private@example.test" } },
      items: { create: { id: orderItem, variantId: variant, name: "Synthetic return line", sku: variant, unitPrice: 100, quantity: 2, tax: 0, attributes: {} } } } });
    await Promise.all(returns.map(id => db.returnRequest.create({ data: { id, orderId: order, userId: owner, status: "APPROVED", reason: "Fixture damage",
      items: { create: { orderItemId: orderItem, quantity: 1 } } } })));

    expect((await request(staffPath(requestId))).status).toBe(401);
    expect((await request(staffPath(requestId), customer(owner), "POST", {})).status).toBe(403);
    expect((await request(`/live${staffPath(requestId)}`, adminClaims, "POST", {})).status).toBe(404);
    expect((await request(buyerPath(requestId), customer(stranger))).status).toBe(404);
    const bookings = await Promise.all([
      request(staffPath(requestId), adminClaims, "POST", {}), request(staffPath(requestId), adminClaims, "POST", {}),
    ]);
    expect(bookings.map(response => response.status).sort()).toEqual([200, 201]);
    const placed = (await bookings[0]!.json()).data, repeat = (await bookings[1]!.json()).data;
    expect(placed).toMatchObject({ testOnly: true, status: "LABEL_CREATED", canDownload: true, scans: [{ status: "LABEL_CREATED" }] });
    expect(repeat.trackingCode).toBe(placed.trackingCode);
    expect(placed.trackingCode).toMatch(/^PKR-[0-9A-F]{12}$/);
    await expect(updateReturnPickup(db, requestId, admin, { status: "SCHEDULED", courier: "Local manual fixture", trackingNumber: "TEST" })).rejects.toMatchObject({ code: "RETURN_PICKUP_STATE" });

    const pdf = await request(`${buyerPath(requestId)}/label`, customer(owner));
    expect(pdf.status).toBe(200);
    expect(pdf.headers.get("cache-control")).toBe("private, no-store");
    expect(pdf.headers.get("content-disposition")).toContain("return-test-label.pdf");
    const bytes = Buffer.from(await pdf.arrayBuffer());
    expect(bytes.subarray(0, 4).toString()).toBe("%PDF");
    const glyphLines = [...bytes.toString().matchAll(/\[([^\n\]]+)\] TJ/g)].map(match =>
      [...(match[1] ?? "").matchAll(/<([a-f0-9]+)>/g)].map(glyph => Buffer.from(glyph[1]!, "hex").toString()).join(""));
    expect(glyphLines).toContain("TEST ONLY - NO LIVE POSTAGE");
    expect(glyphLines).toContain(placed.trackingCode);
    expect(glyphLines.join("\n")).not.toContain("omit-private@example.test");
    expect((await request(`${buyerPath(requestId)}/label`, customer(stranger))).status).toBe(404);

    const record = (status: string, note: string) => request(staffPath(requestId), adminClaims, "PATCH", { status, note });
    expect((await record("DELIVERED", "Invalid milestone order")).status).toBe(409);
    const scans = await Promise.all([record("COLLECTED", "Local test parcel handoff"), record("COLLECTED", "Local test parcel handoff")]);
    expect(scans.map(response => response.status)).toEqual([200, 200]);
    expect((await record("COLLECTED", "Different collection note")).status).toBe(409);
    expect((await record("IN_TRANSIT", "Local fixture hub scan")).status).toBe(200);
    expect((await record("DELIVERED", "Shipment reached test hub")).status).toBe(200);
    const tracking = (await (await request(buyerPath(requestId), customer(owner))).json()).data;
    expect(tracking.scans.map((item: { status: string }) => item.status)).toEqual(["LABEL_CREATED", "COLLECTED", "IN_TRANSIT", "DELIVERED"]);
    expect(tracking.scans[1]).not.toHaveProperty("note");
    expect((await db.returnRequest.findUniqueOrThrow({ where: { id: requestId } })).status).toBe("APPROVED");
    expect(await db.auditLog.count({ where: { action: "return.test_carrier_scan", resourceId: requestId } })).toBe(3);

    expect((await request(staffPath(cancelledId), adminClaims, "POST", {})).status).toBe(201);
    expect((await request(staffPath(cancelledId), adminClaims, "PATCH", { status: "CANCELLED", note: "Test carrier shipment withdrawn" })).status).toBe(200);
    expect((await request(`${buyerPath(cancelledId)}/label`, customer(owner))).status).toBe(404);
    expect((await request(`${buyerPath(cancelledId)}/label`, customer(stranger))).status).toBe(404);
    expect(await updateReturnPickup(db, cancelledId, admin, { status: "SCHEDULED", courier: "Local manual fixture", trackingNumber: "TEST" })).toMatchObject({ status: "SCHEDULED" });
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
    await db.notification.deleteMany({ where: { userId: { in: users } } });
    await db.storeNotice.deleteMany({ where: { userId: { in: users } } });
    await db.auditLog.deleteMany({ where: { resourceId: { in: returns } } });
    await db.returnRequest.deleteMany({ where: { id: { in: returns } } });
    await db.order.deleteMany({ where: { id: order } });
    await db.product.deleteMany({ where: { id: product } });
    await db.category.deleteMany({ where: { id: category } });
    await db.user.deleteMany({ where: { id: { in: users } } });
    await db.$disconnect();
  }
}, 30_000);
