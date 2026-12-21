import { randomUUID } from "node:crypto";
import { once } from "node:events";
import express from "express";
import { expect, it } from "vitest";
import { authenticate, signAccessToken } from "../src/security.js";
import { registerLocalCatalogJobs } from "../src/local-catalog-jobs.js";
import { parseCatalogCsv, exportCatalogCsv, catalogCsvPreview, planCatalogCsv } from "../src/catalog-csv.js";
import { PrismaPersistence } from "../src/persistence.js";
import { errorHandler } from "../src/errors.js";

const secret = "synthetic-catalog-job-test-key-with-32-characters";
const endpoint = "/api/v1/admin/catalog-jobs";

it.skipIf(process.env.RUN_DB_TESTS !== "1")("queues a catalog import and export, survives concurrent processing, and isolates downloads and cancelled jobs", async () => {
  const persistence = new PrismaPersistence(), { db } = persistence;
  const [owner, other, createId, exportId, cancelId] = Array.from({ length: 5 }, randomUUID) as [string, string, string, string, string];
  const slug = "job-test-" + createId, category = "Catalog job " + createId;
  const app = express();
  app.use(express.json());
  const pass: express.RequestHandler = (_req, _res, next) => next();
  const runJobs = registerLocalCatalogJobs(app, { persistence, environment: "test", databaseUrl: process.env.DATABASE_URL || "", secret,
    auth: authenticate(secret), limiter: () => pass, approval: pass, isOwner: email => email === "catalog-jobs@example.test" });
  app.use(errorHandler);
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const token = (id: string) => "Bearer " + signAccessToken({ sub: id, role: "ADMIN", permissions: ["*"] }, secret);
  const request = (suffix = "", method = "GET", body?: object, actor = owner) => fetch(origin + endpoint + suffix, {
    method, headers: { authorization: token(actor), "content-type": "application/json" }, ...(body && { body: JSON.stringify(body) }),
  });
  try {
    await db.user.createMany({ data: [{ id: owner, email: "catalog-jobs@example.test", name: "Jobs test owner", role: "ADMIN" },
      { id: other, name: "Other Jobs Test", role: "ADMIN" }] });
    const csv = exportCatalogCsv([]) + [slug, "Job test fixture", "A fixture product.", category, "", 5, "", "", "", "{}",
      createId, "One", "80.00", "100.00", 20, "{}", "true"].join(",") + "\r\n";
    const input = parseCatalogCsv(csv);
    const preview = catalogCsvPreview(planCatalogCsv(input, []), csv, owner, secret);
    expect(preview.issueCount).toBe(0);
    const queued = { id: createId, kind: "IMPORT", input: { csv, previewToken: preview.previewToken } };
    expect((await request("", "POST", queued)).status).toBe(202);
    expect((await request("", "POST", queued)).status).toBe(202);
    expect(await db.product.count({ where: { slug } })).toBe(0);
    await Promise.all([runJobs(), runJobs()]);
    expect(await db.localCatalogJob.findUnique({ where: { id: createId } })).toMatchObject({ status: "DONE", attempts: 1, result: { count: 1 } });
    expect(await db.product.count({ where: { slug } })).toBe(1);
    expect((await request("", "POST", queued)).status).toBe(202);
    const exported = { id: exportId, kind: "EXPORT", input: { search: slug } };
    expect((await request("", "POST", exported)).status).toBe(202);
    expect((await request("", "POST", { ...exported, id: cancelId })).status).toBe(202);
    expect((await request(`/${cancelId}`, "DELETE")).status).toBe(200);
    expect((await request("/run", "POST")).status).toBe(200);
    const download = await request(`/${exportId}/download`);
    expect(download.status).toBe(200);
    expect(await download.text()).toContain(slug);
    expect((await request(`/${exportId}/download`, "GET", undefined, other)).status).toBe(404);
    expect(await db.localCatalogJob.findUnique({ where: { id: cancelId } })).toMatchObject({ status: "CANCELLED" });
    expect(await db.auditLog.count({ where: { userId: owner, action: "catalog.csv_imported" } })).toBe(1);
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
    await db.localCatalogJob.deleteMany({ where: { ownerId: { in: [owner, other] } } });
    await db.auditLog.deleteMany({ where: { userId: { in: [owner, other] } } });
    await db.product.deleteMany({ where: { slug } });
    await db.category.deleteMany({ where: { name: category } });
    await db.user.deleteMany({ where: { id: { in: [owner, other] } } });
    await db.$disconnect();
  }
});
