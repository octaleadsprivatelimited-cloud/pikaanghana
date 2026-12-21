import type { PrismaClient } from "@prisma/client";
import type express from "express";
import { AppError } from "./errors.js";
import {
  posBasket, posCustomerLookup, posId, posLookup, posOperation as actionSchema, posPath, posPinInput, posPinSetup, posReportFilter, posSaleLookup,
} from "./local-pos-contract.js";
import {
  findPosSale, posCustomer, posOperation, posProducts, posReceipt, posReportCsv, quotePosSale, readPosDashboard, readPosReport,
} from "./local-pos.js";
import { auditDocument } from "./return-documents.js";
import { authorize, type SecretVault } from "./security.js";
import { lockPosPin, posPinStatus, requirePosUnlock, setPosPin, unlockPosPin } from "./local-pos-pin.js";
import { browsePosMerchandise, posMerchandiseSave, posMerchandiseSite, savePosMerchandise } from "./pos-merchandise.js";
import type { StorefrontConfig } from "./storefront-config.js";
import { validate } from "./validate.js";

export function registerLocalPosRoutes(app: express.Express, options: {
  auth: express.RequestHandler;
  vault: SecretVault;
  databaseFor: (request: express.Request) => PrismaClient | undefined;
  limiter: (limit: number, windowMs: number, key?: (request: express.Request) => string | undefined) => express.RequestHandler;
  readStorefront: (request: express.Request) => Promise<StorefrontConfig>;
}) {
  const { auth, databaseFor, limiter, readStorefront, vault } = options;
  const read = authorize("pos:read"), sell = authorize("pos:read", "pos:sell"), report = authorize("pos:read", "pos:report");
  const accountKey = (request: express.Request) => request.principal?.sub;
  const local: express.RequestHandler = (req, res, next) => {
    if (!databaseFor(req)) return next(new AppError(404, "LOCAL_POS_UNAVAILABLE", "The local POS workspace is unavailable."));
    res.set("Cache-Control", "private, no-store");
    next();
  };
  const db = (request: express.Request) => databaseFor(request)!;
  const send = (res: express.Response, data: unknown) => res.json({ success: true, data });
  const readLimit = limiter(80, 60_000, accountKey);
  const open: express.RequestHandler = (req, _res, next) => { void requirePosUnlock(db(req), vault, req.principal!).then(() => next(), next); };
  const pinLimit = limiter(20, 60_000, accountKey);
  app.get(`${posPath}/merchandise`, local, auth, authorize("pos:read", "pos:manage", "products:read"), readLimit, validate(posMerchandiseSite, "query"), async (req, res) =>
    send(res, await browsePosMerchandise(db(req), req.principal!, posMerchandiseSite.parse(req.query))));
  app.post(`${posPath}/merchandise`, local, auth, authorize("pos:read", "pos:manage", "products:read", "products:update"),
    limiter(15, 60_000, accountKey), validate(posMerchandiseSave), async (req, res) => send(res, await savePosMerchandise(db(req), req.principal!, req.body)));
  app.get(`${posPath}/pin`, local, auth, sell, pinLimit, async (req, res) => send(res, await posPinStatus(db(req), vault, req.principal!)));
  app.post(`${posPath}/pin/setup`, local, auth, sell, pinLimit, validate(posPinSetup), async (req, res) => send(res, await setPosPin(db(req), vault, req.principal!, req.body.pin)));
  app.post(`${posPath}/pin/unlock`, local, auth, sell, pinLimit, validate(posPinInput), async (req, res) => send(res, await unlockPosPin(db(req), vault, req.principal!, req.body.pin)));
  app.post(`${posPath}/pin/lock`, local, auth, sell, pinLimit, async (req, res) => send(res, await lockPosPin(db(req), vault, req.principal!)));
  app.get(posPath, local, auth, read, readLimit, async (req, res) => {
    const actor = req.principal!;
    const sells = actor.permissions.includes("*") || actor.permissions.includes("pos:sell");
    const unlocked = !sells || (await posPinStatus(db(req), vault, actor)).unlocked;
    const data = await readPosDashboard(db(req), actor, { includeRegisterActivity: unlocked });
    return send(res, data);
  });
  app.get(`${posPath}/products`, local, auth, sell, open, readLimit, validate(posLookup, "query"), async (req, res) => {
    const query = posLookup.parse(req.query);
    return send(res, await posProducts(db(req), req.principal!, query.shiftId, query.q));
  });
  app.get(`${posPath}/customer`, local, auth, authorize("pos:read", "pos:sell", "pos:customer"), open, limiter(20, 60_000, accountKey),
    validate(posCustomerLookup, "query"), async (req, res) => send(res, await posCustomer(db(req), req.principal!, posCustomerLookup.parse(req.query).email)));
  app.get(`${posPath}/sales`, local, auth, sell, open, readLimit, validate(posSaleLookup, "query"), async (req, res) =>
    send(res, await findPosSale(db(req), req.principal!, posSaleLookup.parse(req.query).number)));
  app.get(`${posPath}/sales/:orderId/receipt`, local, auth, sell, open, limiter(20, 60_000, accountKey), validate(posId, "params"), async (req, res) => {
    const { orderId } = posId.parse(req.params);
    const { filename, pdf } = await posReceipt(db(req), req.principal!, orderId, (await readStorefront(req)).storeName);
    await auditDocument(db(req), req.principal!.sub, "local_pos", orderId, "pos_test_receipt");
    res.type("pdf").attachment(filename).send(pdf);
  });
  app.post(`${posPath}/quote`, local, auth, sell, open, readLimit, validate(posBasket), async (req, res) =>
    send(res, await quotePosSale(db(req), req.principal!, req.body, { hostname: req.hostname, storefront: await readStorefront(req) })));
  app.post(`${posPath}/operations`, local, auth, sell, open, limiter(60, 60_000, accountKey), validate(actionSchema), async (req, res) =>
    send(res, await posOperation(db(req), req.principal!, req.body, { hostname: req.hostname, storefront: await readStorefront(req) })));
  app.get(`${posPath}/report`, local, auth, report, limiter(20, 60_000, accountKey), validate(posReportFilter, "query"), async (req, res) =>
    send(res, await readPosReport(db(req), req.principal!, posReportFilter.parse(req.query))));
  app.get(`${posPath}/report.csv`, local, auth, report, limiter(20, 60_000, accountKey), validate(posReportFilter, "query"), async (req, res) => {
    const query = posReportFilter.parse(req.query);
    const data = await readPosReport(db(req), req.principal!, query);
    res.type("text/csv").attachment(`pos-${query.from}-${query.through}.csv`).send(posReportCsv(data));
  });
}
