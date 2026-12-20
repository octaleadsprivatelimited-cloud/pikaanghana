import type express from "express";
import type { PrismaClient } from "@prisma/client";
import { AppError } from "./errors.js";
import { localCampaignsAllowed } from "./local-campaigns.js";
import { authorize } from "./security.js";
import { validate } from "./validate.js";
import { findWarehouseVariants, warehouseMutation, warehouseWorkspace } from "./warehouse-operations.js";
import { warehousePath, warehouseAction, warehouseList, warehouseLineLookup } from "./warehouse-contract.js";

type WarehouseRouteSettings = {
  db?: PrismaClient; environment: string; databaseUrl: string; auth: express.RequestHandler;
  limiter: (limit: number, duration: number) => express.RequestHandler;
};

export function registerWarehouseRoutes(app: express.Express, settings: WarehouseRouteSettings) {
  const dbFor = (req: express.Request) => {
    if (!settings.db || !localCampaignsAllowed(settings.environment, settings.databaseUrl, req.hostname))
      throw new AppError(404, "WAREHOUSE_UNAVAILABLE", "Local warehouse management is unavailable.");
    return settings.db;
  };
  const read = authorize("warehouse:read");
  const write = authorize("warehouse:read", "warehouse:update");
  app.get(warehousePath, settings.auth, read, settings.limiter(90, 60_000), validate(warehouseList, "query"), async (req, res) =>
    res.json({ success: true, data: await warehouseWorkspace(dbFor(req), req.principal!, warehouseList.parse(req.query)) }));
  app.get(`${warehousePath}/variants`, settings.auth, read, settings.limiter(40, 60_000), validate(warehouseLineLookup, "query"), async (req, res) => {
    const { siteId, search } = warehouseLineLookup.parse(req.query);
    return res.json({ success: true, data: await findWarehouseVariants(dbFor(req), req.principal!, siteId, search) });
  });
  app.post(`${warehousePath}/actions`, settings.auth, write, settings.limiter(25, 60_000), validate(warehouseAction), async (req, res) => {
    const data = await warehouseMutation(dbFor(req), req.principal!, req.body);
    return res.status(data.replayed ? 200 : 201).json({ success: true, data });
  });
}
