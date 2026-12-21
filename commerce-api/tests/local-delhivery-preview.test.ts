import { once } from "node:events";
import { afterAll, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { previewDelhiverySurfaceRate } from "../src/local-delhivery-preview.js";
import { signAccessToken } from "../src/security.js";

const owner = vi.hoisted(() => {
  const previous = process.env.STORE_ADMIN_EMAIL;
  const email = "delhivery-fixture-owner@example.test";
  process.env.STORE_ADMIN_EMAIL = email;
  return { previous, email };
});

afterAll(() => {
  if (owner.previous === undefined) delete process.env.STORE_ADMIN_EMAIL;
  else process.env.STORE_ADMIN_EMAIL = owner.previous;
});

const config = loadConfig({
  NODE_ENV: "test",
  DATABASE_URL: "mysql://unused:unused@localhost/test",
  JWT_SECRET: "delhivery-preview-test-access-secret",
  JWT_REFRESH_SECRET: "delhivery-preview-test-refresh-secret",
  INTEGRATION_ENCRYPTION_KEY: "delhivery-preview-test-vault-secret",
});
const integrationsPath = "/api/v1/admin/integrations";
const previewPath = `${integrationsPath}/delhivery/rate-preview`;
const input = { destinationPin: "500081", weightGrams: 950, paymentMethod: "COD" } as const;
const setup = { kind: "SHIPPING", provider: "delhivery", environment: "TEST", enabled: true, priority: 1,
  publicConfig: { pickupPostcode: "500001" } };
const pin = { pin: 500081, cod: "Y", pre_paid: "Y", remarks: "" };

const supports = (...codes: Array<Record<string, unknown>>) =>
  Response.json({ delivery_codes: codes.map(postal_code => ({ postal_code })) });

async function withApp(overrides: NonNullable<Parameters<typeof createApp>[0]>,
  verify: (state: Awaited<ReturnType<typeof createApp>>, base: string) => Promise<void>) {
  const state = await createApp({ config, persistence: null, ...overrides });
  const server = state.app.listen(0, "127.0.0.1");
  await once(server, "listening");
  try { await verify(state, `http://127.0.0.1:${(server.address() as { port: number }).port}`); }
  finally { await new Promise<void>(resolve => server.close(() => resolve())); }
}

function actorToken(state: Awaited<ReturnType<typeof createApp>>, permissions: string[], role: "ADMIN" | "CUSTOMER" = "ADMIN") {
  const email = role === "ADMIN" ? owner.email : "buyer-delhivery@example.test";
  const actor = state.store.findUser(email) || state.store.createUser({ name: "Delhivery fixture", email, role, permissions });
  actor.permissions = permissions;
  return signAccessToken({ sub: actor.id, role, permissions, authVersion: 0 }, config.JWT_SECRET);
}

const call = async (base: string, path: string, method = "GET", data?: unknown, token?: string, extraHeaders?: HeadersInit) => {
  const headers = new Headers(extraHeaders);
  if (token) headers.set("authorization", `Bearer ${token}`);
  if (data !== undefined) headers.set("content-type", "application/json");
  const response = await fetch(base + path, { method, headers, body: data === undefined ? undefined : JSON.stringify(data) });
  return { response, status: response.status, body: await response.json() };
};

it("routes an authorized admin preview through the staged Delhivery contract and excludes it from checkout", async () => {
  const delhiveryPreviewRequest = vi.fn<typeof fetch>(async (request, init) => {
    const url = new URL(String(request));
    expect(url.origin).toBe("https://staging-express.delhivery.com");
    expect(init).toMatchObject({ method: "GET", redirect: "error" });
    expect(new Headers(init?.headers).get("authorization")).toBe("Token local-delhivery-fixture");
    if (url.pathname === "/c/api/pin-codes/json/") {
      expect(Object.fromEntries(url.searchParams)).toEqual({ filter_codes: "500081" });
      return supports({ ...pin, pin: 500090 }, pin);
    }
    expect(url.pathname).toBe("/api/kinko/v1/invoice/charges/.json");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      md: "S", cgm: "950", o_pin: "500001", d_pin: "500081", ss: "Delivered", pt: "COD",
    });
    return Response.json([{ total_amount: "81.07", gross_amount: 75 }]);
  });
  const shippingRequest = vi.fn<typeof fetch>(async request => {
    const url = new URL(String(request));
    expect(url.hostname).toBe("apiv2.shiprocket.in");
    expect(url.pathname).toBe("/v1/external/courier/serviceability/");
    return Response.json({ data: { available_courier_companies: [
      { courier_company_id: 45, courier_name: "Synthetic Shiprocket courier", rate: 89, cod: 1, estimated_delivery_days: "3" },
    ] } });
  });
  await withApp({ delhiveryPreviewRequest, providerRequest: shippingRequest }, async (state, base) => {
    const readOnly = actorToken(state, ["settings:read"]);
    const customer = actorToken(state, [], "CUSTOMER");
    const variantId = state.store.listProducts()[0]!.variants[0]!.id;
    const quoteInput = { lines: [{ variantId, quantity: 1 }], postalCode: "500081", paymentProvider: "cod" };
    expect((await call(base, previewPath, "POST", input)).status).toBe(401);
    expect((await call(base, previewPath, "POST", input, customer)).status).toBe(403);
    expect((await call(base, previewPath, "POST", input, readOnly)).status).toBe(403);
    const admin = actorToken(state, ["*"]);
    expect((await call(base, previewPath, "POST", input, admin, { "Sec-Fetch-Site": "cross-site" })).status).toBe(404);
    expect((await call(base, previewPath, "POST", input, admin)).status).toBe(409);
    expect((await call(base, previewPath, "POST", { ...input, originPin: "500002" }, admin)).status).toBe(400);
    expect((await call(base, integrationsPath, "PUT", { ...setup, environment: "LIVE" }, admin)).status).toBe(404);
    expect((await call(base, integrationsPath, "PUT", { ...setup, credentials: { token: "real-tokens-are-not-accepted" } }, admin)).status).toBe(400);
    expect(delhiveryPreviewRequest).not.toHaveBeenCalled();

    const stored = await call(base, integrationsPath, "PUT", setup, admin);
    expect(stored.status).toBe(200);
    expect(stored.body.data).toMatchObject({
      provider: "delhivery", status: "LOCAL_PREVIEW_READY", connected: false, credentialFields: [],
      capabilities: { localPreview: true, liveOperations: false, testConnection: false, webhooks: false },
    });
    const live = await call(base, `${integrationsPath}?kind=SHIPPING&environment=LIVE`, "GET", undefined, admin);
    expect(live.body.data.items.map((item: { provider: string }) => item.provider)).toEqual(["shiprocket"]);
    const preview = await call(base, previewPath, "POST", input, admin);
    expect(preview.status).toBe(200);
    expect(preview.response.headers.get("cache-control")).toBe("private, no-store");
    expect(preview.body.data).toEqual({
      provider: "delhivery", source: "LOCAL_FIXTURE", deliveryMode: "SURFACE", currency: "INR",
      status: "ESTIMATED", prepaid: true, cod: true, estimatedAmountPaise: 8107,
    });
    expect(delhiveryPreviewRequest.mock.calls).toHaveLength(2);
    expect(shippingRequest).not.toHaveBeenCalled();

    expect((await call(base, integrationsPath, "PUT", {
      ...setup, provider: "shiprocket", priority: 50, publicConfig: { pickupPostcode: "500001", pickupLocation: "Primary" },
      credentials: { token: "local-shiprocket-fixture" },
    }, admin)).status).toBe(200);
    const quote = await call(base, "/api/v1/checkout/quote", "POST", quoteInput);
    expect(quote.status).toBe(200);
    expect(quote.body.data).toMatchObject({ provider: "shiprocket", selectedShipping: { service: "45", quotedAmount: 89 } });
    expect(shippingRequest).toHaveBeenCalledTimes(1);
    expect(delhiveryPreviewRequest).toHaveBeenCalledTimes(2);
  });
});

it("provides the default fixture without consulting the site's outbound transport", async () => {
  const providerRequest = vi.fn<typeof fetch>(async () => { throw new Error("Unexpected outbound request"); });
  await withApp({ providerRequest }, async (state, base) => {
    const admin = actorToken(state, ["*"]);
    expect((await call(base, integrationsPath, "PUT", setup, admin)).status).toBe(200);
    expect((await call(base, previewPath, "POST", input, admin)).body.data)
      .toMatchObject({ status: "ESTIMATED", estimatedAmountPaise: 9750 });
    expect(providerRequest).not.toHaveBeenCalled();
  });
  await withApp({ config: { ...config, NODE_ENV: "production" }, providerRequest }, async (state, base) => {
    const admin = actorToken(state, ["*"]);
    expect((await call(base, integrationsPath, "PUT", setup, admin)).status).toBe(404);
    expect((await call(base, previewPath, "POST", input, admin)).status).toBe(404);
    expect(providerRequest).not.toHaveBeenCalled();
  });
});

it.each([
  [supports({ ...pin, pin: 500090 }), false, false],
  [supports({ ...pin, remarks: "Embargo" }), false, false],
  [supports({ ...pin, cod: "N", cash: "Y" }), true, false],
])("does not request a rate for an unmatched, restricted, or unsupported PIN", async (response, prepaid, cod) => {
  const transport = vi.fn<typeof fetch>(async () => response);
  await expect(previewDelhiverySurfaceRate({ originPin: "500001", ...input }, transport))
    .resolves.toMatchObject({ status: "UNSERVICEABLE", estimatedAmountPaise: null, prepaid, cod });
  expect(transport).toHaveBeenCalledTimes(1);
});

it.each([undefined, -4, "1.005", "NaN"])("rejects an invalid provider amount %s", async (amount) => {
  const transport = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(supports(pin))
    .mockResolvedValueOnce(Response.json([{ total_amount: amount }]));
  await expect(previewDelhiverySurfaceRate({ originPin: "500001", ...input }, transport))
    .rejects.toMatchObject({ code: "DELHIVERY_PREVIEW_INVALID_RESPONSE" });
});

it("rejects an ambiguous PIN and distinguishes a zero staging amount from free delivery", async () => {
  const transport = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(supports(pin, pin))
    .mockResolvedValueOnce(supports(pin))
    .mockResolvedValueOnce(Response.json([{ total_amount: 0 }]));
  const request = { originPin: "500001", ...input };
  await expect(previewDelhiverySurfaceRate(request, transport)).rejects.toMatchObject({ code: "DELHIVERY_PREVIEW_INVALID_RESPONSE" });
  await expect(previewDelhiverySurfaceRate(request, transport))
    .resolves.toMatchObject({ status: "RATE_UNAVAILABLE", estimatedAmountPaise: null, prepaid: true, cod: true });
});
