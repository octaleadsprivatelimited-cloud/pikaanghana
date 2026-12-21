import { once } from "node:events";
import express from "express";
import { expect, it, vi } from "vitest";
import { errorHandler } from "../src/errors.js";
import { registerLocalCommerceAssistant } from "../src/local-commerce-assistant.js";
import { authenticate, signAccessToken } from "../src/security.js";
import { CommerceStore, seedStore } from "../src/store.js";

it("drafts reviewed copy, returns known catalog suggestions, and keeps support data local", async () => {
  const store = new CommerceStore();
  seedStore(store);
  const catalog = store.listProducts();
  const shared = "local-commerce-assistant-signing-fixture";
  const modelRequest = vi.fn<typeof fetch>().mockImplementation(async (input, request) => {
    expect(String(input)).toBe("http://127.0.0.1:11434/api/chat");
    expect(request?.redirect).toBe("error");
    const payload = JSON.parse(String(request?.body));
    expect(payload).toMatchObject({ model: "test-model:local", stream: false, format: { type: "object" } });
    const facts = JSON.parse(payload.messages[1].content);
    const output = facts.candidates ? { picks: [0, 0] } : { text: "A synthetic draft to review." };
    return Response.json({ done: true, message: { content: JSON.stringify(output) } });
  });
  const app = express();
  app.use(express.json());
  registerLocalCommerceAssistant(app, { environment: "test", databaseUrl: "mysql://synthetic:synthetic@127.0.0.1/demo",
    model: "test-model:local", request: modelRequest, auth: authenticate(shared), catalog: async () => catalog,
    limiter: () => (_req, _res, next) => next() });
  app.use(errorHandler);
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/v1/admin/local-assistant`;
  const token = (role: "ADMIN" | "CUSTOMER") => signAccessToken({ sub: "fixture-actor", role, permissions: role === "ADMIN" ? ["*"] : [] }, shared);
  const call = (path: string, body: unknown, auth?: string, extra: Record<string, string> = {}) => fetch(base + path,
    { method: "POST", headers: { "content-type": "application/json", ...(auth && { authorization: `Bearer ${auth}` }), ...extra }, body: JSON.stringify(body) });
  try {
    const input = { name: "Fixture cotton shirt", category: "Shirts", details: "Plain cotton and short sleeves." };
    expect((await call("/description", input)).status).toBe(401);
    expect((await call("/description", input, token("CUSTOMER"))).status).toBe(403);
    const admin = token("ADMIN");
    expect((await call("/description", input, admin, { "sec-fetch-site": "cross-site" })).status).toBe(404);
    expect((await call("/support", { topic: "DELIVERY", transcript: "private" }, admin)).status).toBe(400);
    expect(modelRequest).not.toHaveBeenCalled();
    const description = await call("/description", input, admin);
    expect(description.headers.get("cache-control")).toBe("private, no-store");
    expect((await description.json()).data).toEqual({ text: "A synthetic draft to review." });
    const ranked = (await (await call("/recommendations", { productId: catalog[0]!.id }, admin)).json()).data;
    expect(ranked.items).toHaveLength(1);
    expect(ranked.items[0].id).not.toBe(catalog[0]!.id);
    expect(catalog.some(product => product.id === ranked.items[0].id)).toBe(true);
    expect((await call("/support", { topic: "RETURNS" }, admin)).status).toBe(200);
    modelRequest.mockImplementationOnce(async () => Response.json({ done: true, message: { content: '{"picks":[999]}' } }));
    expect((await call("/recommendations", { productId: catalog[0]!.id }, admin)).status).toBe(503);
    expect(modelRequest).toHaveBeenCalledTimes(4);
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
});
