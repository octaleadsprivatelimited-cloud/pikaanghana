import type express from "express";
import type { Prisma, PrismaClient } from "@prisma/client";
import { z } from "zod";
import { AppError } from "./errors.js";
import { authorize } from "./security.js";
import { validate } from "./validate.js";
import { storefrontProductWhere } from "./catalog-publication.js";
import { localAppsAllowed } from "./local-apps.js";

const slug = z.string().regex(/^[a-z][a-z0-9_]{1,31}$/);
const label = z.string().trim().min(2).max(80);
const namespaces = ["record", "product"] as const;
const types = ["TEXT", "INTEGER", "BOOLEAN", "DATE"] as const;
const field = z.object({ key: slug, label, type: z.enum(types), required: z.boolean() }).strict();
const definition = z.object({ namespace: z.enum(namespaces), key: slug, label, revision: z.number().int().nonnegative(),
  public: z.boolean(), fields: z.array(field).min(1).max(16) }).strict().refine(input => new Set(input.fields.map(entry => entry.key)).size === input.fields.length);
const entryPath = z.object({ namespace: z.enum(namespaces), name: slug, id: z.union([slug, z.uuid()]) });
const definitionPath = entryPath.omit({ id: true });
const value = z.union([z.string().max(500), z.number().int().safe(), z.boolean(), z.null()]);
const data = z.object({ revision: z.number().int().nonnegative(), values: z.record(slug, value) }).strict();
const pagination = z.object({ page: z.coerce.number().int().min(1).max(200).default(1) });
const productPath = z.object({ product: z.string().regex(/^[a-z0-9][a-z0-9-]{0,99}$/), name: slug });
const prefix = "local-custom:";
type Tx = Prisma.TransactionClient;
type Definition = z.infer<typeof definition>;
type Values = z.infer<typeof data>;
const definitionKey = (namespace: string, name: string) => `${prefix}definition:${namespace}:${name}`;
const entryPrefix = (namespace: string, name: string) => `${prefix}entry:${namespace}:${name}:`;
const absent = () => new AppError(404, "CUSTOM_DATA_UNAVAILABLE", "This custom data is unavailable.");
const conflict = () => new AppError(409, "CUSTOM_DATA_CHANGED", "Reload the custom data before saving again.");

function checkValues(schema: Definition, values: Values["values"]) {
  const fields = new Map(schema.fields.map(item => [item.key, item]));
  if (Object.keys(values).some(name => !fields.has(name))) throw new AppError(422, "CUSTOM_DATA_UNKNOWN_FIELD", "Remove fields that are outside this definition.");
  for (const { key, label, type, required } of schema.fields) {
    const input = values[key];
    if (input == null || input === "") {
      if (required) throw new AppError(422, "CUSTOM_DATA_FIELD_REQUIRED", `${label} is required.`);
      continue;
    }
    const valid = type === "DATE" ? z.iso.date().safeParse(input).success : typeof input ===
      (type === "TEXT" ? "string" : type === "BOOLEAN" ? "boolean" : "number");
    if (!valid) throw new AppError(422, "CUSTOM_DATA_FIELD_INVALID", `${label} has an invalid value.`);
  }
}

async function audit(tx: Tx, userId: string, action: string, key: string, revision: number) {
  await tx.auditLog.create({ data: { userId, action: `custom_data.${action}`, resource: "custom_data", after: { key, revision } } });
}

function locked(db: PrismaClient, key: string, action: (tx: Tx) => Promise<unknown>) {
  return db.$transaction(async tx => {
    await tx.$executeRaw`INSERT IGNORE INTO \`Setting\` (\`key\`, value, encrypted, updatedAt) VALUES (${key}, '{}', false, NOW(3))`;
    await tx.$queryRaw`SELECT \`key\` FROM \`Setting\` WHERE \`key\` = ${key} FOR UPDATE`;
    return action(tx);
  }, { isolationLevel: "ReadCommitted" });
}

export function registerLocalCustomData(app: express.Express, options: { db?: PrismaClient; auth: express.RequestHandler;
  environment: string; databaseUrl: string; limiter: (count: number, window: number) => express.RequestHandler }) {
  const { auth, limiter } = options;
  const admin = "/api/v1/admin/custom-data";
  const owner = authorize("*");
  const dbFor = (req: express.Request) => {
    if (!options.db || !localAppsAllowed(options.environment, options.databaseUrl, req)) throw absent();
    return options.db;
  };
  const respond = (res: express.Response, result: unknown) => res.json({ success: true, data: result });
  app.get(admin, auth, owner, limiter(50, 60_000), async (req, res) => {
    const rows = await dbFor(req).setting.findMany({ where: { key: { startsWith: prefix + "definition:" } }, orderBy: { key: "asc" }, take: 100 });
    return respond(res, rows.map(row => definition.parse(row.value)));
  });
  app.put(admin, auth, owner, limiter(20, 60_000), validate(definition), async (req, res) => {
    const db = dbFor(req), input: Definition = req.body, key = definitionKey(input.namespace, input.key);
    return respond(res, await locked(db, key, async tx => {
      const old = definition.safeParse((await tx.setting.findUniqueOrThrow({ where: { key } })).value);
      if ((old.success ? old.data.revision : 0) !== input.revision) throw conflict();
      if (!old.success && await tx.setting.count({ where: { key: { startsWith: prefix + "definition:" } } }) > 100)
        throw new AppError(422, "CUSTOM_DATA_LIMIT", "The definition limit has been reached.");
      if (old.success && JSON.stringify(old.data.fields) !== JSON.stringify(input.fields)) {
        const rows = await tx.setting.findMany({ where: { key: { startsWith: entryPrefix(input.namespace, input.key) } }, take: 501, select: { value: true } });
        if (rows.length > 500) throw new AppError(409, "CUSTOM_DATA_SCHEMA_LOCKED", "The schema cannot change while more than 500 entries exist.");
        for (const row of rows) checkValues(input, data.parse(row.value).values);
      }
      const next = { ...input, revision: input.revision + 1 };
      await tx.setting.update({ where: { key }, data: { value: next } });
      await audit(tx, req.principal!.sub, "definition_saved", key, next.revision);
      return next;
    }));
  });
  app.get(`${admin}/:namespace/:name`, auth, owner, limiter(50, 60_000), validate(definitionPath, "params"), validate(pagination, "query"), async (req, res) => {
    const { namespace, name } = definitionPath.parse(req.params), page = pagination.parse(req.query).page;
    const start = entryPrefix(namespace, name);
    const rows = await dbFor(req).setting.findMany({ where: { key: { startsWith: start } }, orderBy: { key: "asc" }, skip: (page - 1) * 20, take: 21 });
    return respond(res, { entries: rows.slice(0, 20).map(row => ({ id: row.key.slice(start.length), ...data.parse(row.value) })), next: rows.length > 20 });
  });
  app.put(`${admin}/:namespace/:name/:id`, auth, owner, limiter(30, 60_000), validate(entryPath, "params"), validate(data), async (req, res) => {
    const db = dbFor(req), { namespace, name, id } = entryPath.parse(req.params), input: Values = req.body;
    const schemaKey = definitionKey(namespace, name), start = entryPrefix(namespace, name), key = start + id;
    return respond(res, await locked(db, schemaKey, async tx => {
      const schema = definition.safeParse((await tx.setting.findUniqueOrThrow({ where: { key: schemaKey } })).value);
      if (!schema.success) throw absent();
      if (namespace === "product" && (!z.uuid().safeParse(id).success || !await tx.product.findFirst({ where: { id, deletedAt: null }, select: { id: true } }))) throw absent();
      const old = await tx.setting.findUnique({ where: { key } });
      if ((old ? data.parse(old.value).revision : 0) !== input.revision) throw conflict();
      if (!old && await tx.setting.count({ where: { key: { startsWith: start } } }) >= 500)
        throw new AppError(422, "CUSTOM_DATA_LIMIT", "This definition already has 500 entries.");
      checkValues(schema.data, input.values);
      const next = { revision: input.revision + 1, values: input.values };
      await tx.setting.upsert({ where: { key }, create: { key, value: next }, update: { value: next } });
      await audit(tx, req.principal!.sub, "entry_saved", key, next.revision);
      return { id, ...next };
    }));
  });
  app.delete(`${admin}/:namespace/:name/:id`, auth, owner, limiter(30, 60_000), validate(entryPath, "params"),
    validate(z.object({ revision: z.coerce.number().int().positive() }), "query"), async (req, res) => {
      const db = dbFor(req), { namespace, name, id } = entryPath.parse(req.params), key = entryPrefix(namespace, name) + id;
      return respond(res, await locked(db, definitionKey(namespace, name), async tx => {
        const row = await tx.setting.findUnique({ where: { key } });
        if (!row || data.parse(row.value).revision !== Number(req.query.revision)) throw conflict();
        await tx.setting.delete({ where: { key } });
        await audit(tx, req.principal!.sub, "entry_removed", key, data.parse(row.value).revision);
        return { removed: true };
      }));
    });
  app.get("/api/v1/storefront/custom-data/products/:product", limiter(60, 60_000), validate(productPath.omit({ name: true }), "params"), async (req, res) => {
    const db = dbFor(req), product = String(req.params.product);
    const source = await db.product.findFirst({ where: { slug: product, ...storefrontProductWhere() }, select: { id: true } });
    if (!source) throw absent();
    const rows = await db.setting.findMany({ where: { key: { startsWith: prefix + "definition:product:" } }, orderBy: { key: "asc" }, take: 100 });
    const schemas = rows.map(row => definition.parse(row.value)).filter(schema => schema.public);
    const entries = await db.setting.findMany({ where: { key: { in: schemas.map(schema => entryPrefix("product", schema.key) + source.id) } } });
    const valuesByKey = new Map(entries.map(entry => [entry.key, data.parse(entry.value).values]));
    return respond(res, schemas.flatMap(schema => {
      const values = valuesByKey.get(entryPrefix("product", schema.key) + source.id);
      return values ? [{ key: schema.key, label: schema.label, entries: schema.fields.flatMap(field => {
        const value = values[field.key];
        return value == null || value === "" ? [] : [{ key: field.key, label: field.label, value }];
      }) }] : [];
    }));
  });
  app.get("/api/v1/storefront/custom-data/products/:product/:name", limiter(60, 60_000), validate(productPath, "params"), async (req, res) => {
    const db = dbFor(req), { product, name } = productPath.parse(req.params);
    const [source, schema] = await Promise.all([
      db.product.findFirst({ where: { slug: product, ...storefrontProductWhere() }, select: { id: true } }),
      db.setting.findUnique({ where: { key: definitionKey("product", name) } }),
    ]);
    const parsed = definition.safeParse(schema?.value);
    if (!source || !parsed.success || !parsed.data.public) throw absent();
    const row = await db.setting.findUnique({ where: { key: entryPrefix("product", name) + source.id }, select: { value: true } });
    if (!row) throw absent();
    return respond(res, { label: parsed.data.label, values: data.parse(row.value).values });
  });
}
