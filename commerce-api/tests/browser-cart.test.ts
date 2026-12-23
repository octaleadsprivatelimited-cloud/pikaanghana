import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const cartSource = "../../src/lib/cart-state.ts";
const apiSource = "../../src/lib/commerce-api.ts";
const previewSource = "../../src/lib/storefront-preview.ts";
const cartKey = "pikaanghana-cart-v2";
const legacyCartKey = "pikaanghana-cart-v1";
const metadataKey = "pikaanghana-cart-sync-v1";
const tokenKey = "pikaanghana_commerce_access_token";
type Entry = { productId: string; variantId?: string; quantity: number; variant?: Record<string, string> };
const dress = (quantity: number): Entry => ({ productId: "dress", variantId: "dress-m-rose", quantity });
const saree = (quantity: number): Entry => ({ productId: "saree", variantId: "saree-ivory", quantity });
const cleanup: Array<() => void> = [];

class FixtureApiError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message); }
}
function storage() {
  const values = new Map<string, string>();
  return { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => values.set(key, value), removeItem: (key: string) => values.delete(key) };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}
function saveLocal(entries: unknown, owner = "guest") {
  localStorage.setItem(cartKey, JSON.stringify({ owner, entries }));
}
function saveLegacyLocal(entries: unknown, owner?: string) {
  localStorage.setItem(legacyCartKey, JSON.stringify(entries));
  if (owner) localStorage.setItem(metadataKey, JSON.stringify({ owner }));
}
function signIn(id: string) {
  const payload = Buffer.from(JSON.stringify({ sub: id })).toString("base64url");
  sessionStorage.setItem(tokenKey, `fixture.${payload}.fixture`);
}

async function browserCart(options: {
  preview?: boolean;
  remote?: Entry[];
  beforeRead?: (count: number, remote: Map<string, Entry>) => Promise<void> | void;
  beforeWrite?: (variantId: string, quantity: number) => Promise<void> | void;
} = {}) {
  const remote = new Map((options.remote || []).map(entry => [entry.variantId!, { ...entry }]));
  let readCount = 0;
  const writes: Array<{ variantId: string; quantity: number }> = [];
  const api = vi.fn(async (path: string, init: RequestInit = {}) => {
    if (path === "/api/v1/cart" && !init.method) {
      await options.beforeRead?.(++readCount, remote);
      return [...remote.values()].map(entry => ({ product: { id: entry.productId }, variantId: entry.variantId, quantity: entry.quantity }));
    }
    expect(path).toBe("/api/v1/cart/items");
    expect(init.method).toBe("PUT");
    const { variantId, quantity } = JSON.parse(String(init.body));
    writes.push({ variantId, quantity });
    await options.beforeWrite?.(variantId, quantity);
    if (quantity === 0) remote.delete(variantId);
    else remote.set(variantId, { productId: variantId.startsWith("saree") ? "saree" : "dress", variantId, quantity });
    return { variantId, quantity };
  });
  vi.doMock(apiSource, () => ({ commerceApi: api, CommerceApiError: FixtureApiError }));
  vi.doMock(previewSource, () => ({ storefrontPreview: options.preview === true }));
  const cart = await import(cartSource);
  return { cart, api, remote, writes };
}

beforeEach(() => {
  vi.resetModules();
  vi.stubGlobal("window", new EventTarget());
  vi.stubGlobal("localStorage", storage());
  vi.stubGlobal("sessionStorage", storage());
  vi.stubGlobal("navigator", {});
});
afterEach(() => {
  cleanup.splice(0).forEach(dispose => dispose());
  vi.doUnmock(apiSource);
  vi.doUnmock(previewSource);
  vi.unstubAllGlobals();
});

describe("browser bag acceptance and synchronization", () => {
  it("keeps the accepted quantity visible until a delayed server write succeeds", async () => {
    saveLocal([dress(1)], "guest");
    const gate = deferred<void>();
    const { cart, writes } = await browserCart({ remote: [dress(1)], beforeWrite: () => gate.promise });
    const result = cart.mutateCommerceCart((current: Entry[]) => current.map(entry => ({ ...entry, quantity: 2 })));
    await vi.waitFor(() => expect(writes).toEqual([{ variantId: "dress-m-rose", quantity: 2 }]));
    expect(cart.getCartPending()).toBe(true);
    expect(cart.readCommerceCart()).toEqual([dress(1)]);
    expect(JSON.parse(localStorage.getItem(cartKey)!)).toEqual({ owner: "guest", entries: [dress(1)] });
    gate.resolve();
    expect(await result).toBe(true);
    expect(cart.getCartPending()).toBe(false);
    expect(cart.readCommerceCart()).toEqual([dress(2)]);
  });

  it("reports rejected writes without publishing the requested quantity", async () => {
    saveLocal([dress(1)], "guest");
    const { cart, remote } = await browserCart({ remote: [dress(1)], beforeWrite: () => { throw new FixtureApiError(503, "DATABASE_UNAVAILABLE", "Your bag could not be saved."); } });
    const notices: unknown[] = [];
    window.addEventListener(cart.cartNoticeEvent, event => notices.push((event as CustomEvent).detail));
    expect(await cart.mutateCommerceCart((current: Entry[]) => current.map(entry => ({ ...entry, quantity: 2 })))).toBe(false);
    expect(cart.readCommerceCart()).toEqual([dress(1)]);
    expect(remote.get("dress-m-rose")?.quantity).toBe(1);
    expect(notices).toEqual([{ kind: "error", message: "Your bag could not be saved." }]);
    expect(cart.getCartPending()).toBe(false);
  });

  it("recovers from a rejected browser lock without publishing a change or leaving the bag pending", async () => {
    saveLocal([dress(1)], "guest");
    const request = vi.fn().mockRejectedValue(new Error("The browser could not lock your bag. Please try again."));
    vi.stubGlobal("navigator", { locks: { request } });
    const { cart, api } = await browserCart({ remote: [dress(1)] });
    const notices: unknown[] = [];
    window.addEventListener(cart.cartNoticeEvent, event => notices.push((event as CustomEvent).detail));
    await expect(cart.hydrateCommerceCart()).resolves.toBeUndefined();
    expect(await cart.mutateCommerceCart((current: Entry[]) => current.map(entry => ({ ...entry, quantity: 2 })))).toBe(false);
    expect(cart.readCommerceCart()).toEqual([dress(1)]);
    expect(cart.getCartPending()).toBe(false);
    expect(api).not.toHaveBeenCalled();
    expect(notices).toEqual([{ kind: "error", message: "The browser could not lock your bag. Please try again." }]);
    request.mockImplementation(async (_name: string, operation: () => Promise<unknown>) => operation());
    expect(await cart.mutateCommerceCart((current: Entry[]) => current.map(entry => ({ ...entry, quantity: 2 })))).toBe(true);
    expect(cart.readCommerceCart()).toEqual([dress(2)]);
  });

  it("serializes rapid changes and bases the next action on current server quantities", async () => {
    saveLocal([dress(1)], "guest");
    const gate = deferred<void>();
    const { cart, writes, remote } = await browserCart({
      remote: [dress(1)],
      beforeRead: (count, state) => { if (count === 2) state.set("dress-m-rose", dress(4)); },
      beforeWrite: (_id, quantity) => quantity === 2 ? gate.promise : undefined,
    });
    const increment = (current: Entry[]) => current.map(entry => ({ ...entry, quantity: entry.quantity + 1 }));
    const first = cart.mutateCommerceCart(increment);
    const second = cart.mutateCommerceCart(increment);
    await vi.waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]?.quantity).toBe(2);
    expect(cart.readCommerceCart()).toEqual([dress(1)]);
    gate.resolve();
    expect(await Promise.all([first, second])).toEqual([true, true]);
    expect(writes.map(write => write.quantity)).toEqual([2, 5]);
    expect(remote.get("dress-m-rose")?.quantity).toBe(5);
    expect(cart.readCommerceCart()).toEqual([dress(5)]);
  });

  it("accepts remote decreases and removals without resurrecting a synchronized local bag", async () => {
    saveLocal([dress(5)], "guest");
    const { cart, writes, remote } = await browserCart({ remote: [dress(1)] });
    await cart.hydrateCommerceCart();
    expect(cart.readCommerceCart()).toEqual([dress(1)]);
    remote.clear();
    await cart.hydrateCommerceCart();
    expect(cart.readCommerceCart()).toEqual([]);
    expect(writes).toEqual([]);
  });

  it.each([undefined, "preview", "guest"])("imports the initial %s bag only once before trusting the account bag", async previousOwner => {
    saveLegacyLocal([dress(3)], previousOwner);
    signIn("customer-a");
    const { cart, writes, remote } = await browserCart();
    await cart.hydrateCommerceCart();
    expect(writes).toEqual([{ variantId: "dress-m-rose", quantity: 3 }]);
    expect(cart.readCommerceCart()).toEqual([dress(3)]);
    expect(JSON.parse(localStorage.getItem(cartKey)!)).toEqual({ owner: "account:customer-a", entries: [dress(3)] });
    remote.clear();
    await cart.hydrateCommerceCart();
    expect(cart.readCommerceCart()).toEqual([]);
    expect(writes).toHaveLength(1);
  });

  it("does not import another account's cached products or legacy options", async () => {
    saveLocal([dress(3), { productId: "legacy-product", variant: { Size: "M" }, quantity: 1 }], "account:customer-a");
    signIn("customer-b");
    const { cart, writes } = await browserCart({ remote: [saree(1)] });
    await cart.hydrateCommerceCart();
    expect(cart.readCommerceCart()).toEqual([saree(1)]);
    expect(writes).toEqual([]);
    expect(JSON.parse(localStorage.getItem(cartKey)!)).toEqual({ owner: "account:customer-b", entries: [saree(1)] });
  });

  it("retains unresolved legacy choices until the catalogue can supply a canonical option", async () => {
    const legacy = { productId: "dress", variant: { Size: "M", Color: "Rose" }, quantity: 2 };
    saveLocal([legacy]);
    const { cart, writes } = await browserCart();
    await cart.hydrateCommerceCart();
    expect(cart.readCommerceCart()).toEqual([{ ...legacy, variantId: undefined }]);
    expect(writes).toEqual([]);
    expect(await cart.mutateCommerceCart((current: Entry[]) => current.map(entry => ({ ...entry, variantId: "dress-m-rose" })))).toBe(true);
    await cart.hydrateCommerceCart();
    expect(cart.readCommerceCart()).toEqual([dress(2)]);
    expect(writes).toEqual([{ variantId: "dress-m-rose", quantity: 2 }]);
  });

  it("does not publish an old account's in-flight acceptance after switching accounts", async () => {
    saveLocal([dress(1)], "account:customer-a");
    signIn("customer-a");
    const gate = deferred<void>();
    const { cart, writes } = await browserCart({
      remote: [dress(1)], beforeWrite: () => gate.promise,
      beforeRead: (count, state) => {
        if (count > 1) { state.clear(); state.set("saree-ivory", saree(1)); }
      },
    });
    const afterSwitch: Entry[][] = [];
    let switched = false;
    cleanup.push(cart.subscribeCommerceCart(() => { if (switched) afterSwitch.push(cart.readCommerceCart()); }));
    const result = cart.mutateCommerceCart((current: Entry[]) => current.map(entry => ({ ...entry, quantity: 2 })));
    await vi.waitFor(() => expect(writes).toHaveLength(1));
    signIn("customer-b");
    switched = true;
    window.dispatchEvent(new Event("pikaanghana-commerce-auth"));
    expect(cart.readCommerceCart()).toEqual([]);
    gate.resolve();
    expect(await result).toBe(false);
    // The fixture API now returns B's own bag, never A's accepted write.
    await cart.hydrateCommerceCart();
    expect(cart.readCommerceCart()).toEqual([saree(1)]);
    expect(afterSwitch.flat().some(entry => entry.productId === "dress")).toBe(false);
  });

  it("rejects an old account's queued action before it can change the new account's bag", async () => {
    saveLocal([dress(1)], "account:customer-a");
    signIn("customer-a");
    const gate = deferred<void>();
    const { cart, writes } = await browserCart({
      remote: [dress(1)], beforeWrite: () => gate.promise,
      beforeRead: (count, state) => {
        if (count > 1) { state.clear(); state.set("saree-ivory", saree(2)); }
      },
    });
    cleanup.push(cart.subscribeCommerceCart(() => undefined));
    const first = cart.mutateCommerceCart((current: Entry[]) => current.map(entry => ({ ...entry, quantity: 2 })));
    const queuedChange = vi.fn(() => [dress(3)]);
    const queued = cart.mutateCommerceCart(queuedChange);
    await vi.waitFor(() => expect(writes).toHaveLength(1));
    signIn("customer-b");
    window.dispatchEvent(new Event("pikaanghana-commerce-auth"));
    gate.resolve();
    expect(await Promise.all([first, queued])).toEqual([false, false]);
    expect(queuedChange).not.toHaveBeenCalled();
    expect(writes).toEqual([{ variantId: "dress-m-rose", quantity: 2 }]);
    await cart.hydrateCommerceCart();
    expect(cart.readCommerceCart()).toEqual([saree(2)]);
    expect(cart.getCartPending()).toBe(false);
  });

  it("stops the remaining line writes when authentication changes during a bag update", async () => {
    saveLocal([dress(1), saree(1)], "account:customer-a");
    signIn("customer-a");
    const gate = deferred<void>();
    const { cart, writes } = await browserCart({
      remote: [dress(1), saree(1)], beforeWrite: () => gate.promise,
      beforeRead: (count, state) => { if (count > 1) state.clear(); },
    });
    cleanup.push(cart.subscribeCommerceCart(() => undefined));
    const result = cart.mutateCommerceCart((current: Entry[]) => current.map(entry => ({ ...entry, quantity: 2 })));
    await vi.waitFor(() => expect(writes).toHaveLength(1));
    signIn("customer-b");
    window.dispatchEvent(new Event("pikaanghana-commerce-auth"));
    gate.resolve();
    expect(await result).toBe(false);
    expect(writes).toEqual([{ variantId: "dress-m-rose", quantity: 2 }]);
    await cart.hydrateCommerceCart();
    expect(cart.readCommerceCart()).toEqual([]);
  });

  it("does not publish an old account's delayed error-recovery response after sign-in changes", async () => {
    saveLocal([dress(1)], "account:customer-a");
    signIn("customer-a");
    const gate = deferred<void>();
    const recoveryStarted = deferred<void>();
    const { cart } = await browserCart({
      remote: [dress(1)],
      beforeWrite: () => { throw new FixtureApiError(503, "DATABASE_UNAVAILABLE", "Your bag could not be saved."); },
      beforeRead: (count, state) => {
        if (count === 2) { recoveryStarted.resolve(); return gate.promise; }
        if (count > 2) { state.clear(); state.set("saree-ivory", saree(1)); }
      },
    });
    const afterSwitch: Entry[][] = [];
    let switched = false;
    cleanup.push(cart.subscribeCommerceCart(() => { if (switched) afterSwitch.push(cart.readCommerceCart()); }));
    const result = cart.mutateCommerceCart((current: Entry[]) => current.map(entry => ({ ...entry, quantity: 2 })));
    await recoveryStarted.promise;
    signIn("customer-b");
    switched = true;
    window.dispatchEvent(new Event("pikaanghana-commerce-auth"));
    gate.resolve();
    expect(await result).toBe(false);
    await cart.hydrateCommerceCart();
    expect(cart.readCommerceCart()).toEqual([saree(1)]);
    expect(afterSwitch.flat().some(entry => entry.productId === "dress")).toBe(false);
    expect(JSON.parse(localStorage.getItem(cartKey)!)).toEqual({ owner: "account:customer-b", entries: [saree(1)] });
  });
});

describe("browser bag storage boundaries", () => {
  it("does not expose a different tab's account cache and gives the atomic cache precedence over legacy data", async () => {
    signIn("customer-a");
    saveLocal([dress(1)], "account:customer-a");
    const { cart, writes } = await browserCart();
    expect(cart.commerceCartStorageKey).toBe(cartKey);
    expect(cart.readCommerceCart()).toEqual([dress(1)]);
    saveLocal([saree(1)], "account:customer-b");
    expect(cart.readCommerceCart()).toEqual([]);
    signIn("customer-b");
    saveLocal([], "account:customer-b");
    saveLegacyLocal([dress(3)], "account:customer-b");
    await cart.hydrateCommerceCart();
    expect(cart.readCommerceCart()).toEqual([]);
    expect(writes).toEqual([]);
    expect(JSON.parse(localStorage.getItem(cartKey)!)).toEqual({ owner: "account:customer-b", entries: [] });
  });

  it("filters malformed stored data and keeps only valid canonical or legacy entries", async () => {
    const { cart } = await browserCart();
    const invalid = [null, "garment", { ...dress(1), quantity: "2" }, dress(0), dress(100_001), dress(1.5), { ...dress(1), productId: " " }, { productId: "dress", quantity: 1 }, { productId: "dress", variant: [], quantity: 1 }];
    const legacy = { productId: "legacy", variant: { Size: "M" }, quantity: 1 };
    expect(cart.normalizeCart([...invalid, dress(2), legacy])).toEqual([dress(2), { ...legacy, variantId: undefined }]);
    expect(cart.normalizeCart([dress(1), dress(3)])).toEqual([dress(3)]);
    expect(cart.normalizeCart([dress(21), dress(100_000)])).toEqual([dress(100_000)]);
    expect(cart.normalizeCart({ products: [dress(1)] })).toEqual([]);
    saveLocal([null, ...invalid]);
    expect(cart.readCommerceCart()).toEqual([]);
    localStorage.setItem(cartKey, "{bad json");
    expect(cart.readCommerceCart()).toEqual([]);
  });

  it("keeps preview mutations local and does not request a backend", async () => {
    saveLocal([dress(1)], "preview");
    const { cart, api } = await browserCart({ preview: true });
    await cart.hydrateCommerceCart();
    expect(await cart.mutateCommerceCart((current: Entry[]) => [...current, saree(1)])).toBe(true);
    expect(cart.readCommerceCart()).toEqual([dress(1), saree(1)]);
    expect(api).not.toHaveBeenCalled();
  });

  it("keeps a preview bag usable when browser storage is blocked and explains its lifetime once", async () => {
    vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => { throw new Error("Storage blocked"); } });
    const { cart, api } = await browserCart({ preview: true });
    const notices: Array<{ kind: string; message: string }> = [];
    window.addEventListener(cart.cartNoticeEvent, event => notices.push((event as CustomEvent).detail));
    expect(await cart.mutateCommerceCart(() => [dress(1)])).toBe(true);
    expect(await cart.mutateCommerceCart((current: Entry[]) => current.map(entry => ({ ...entry, quantity: 2 })))).toBe(true);
    expect(cart.readCommerceCart()).toEqual([dress(2)]);
    expect(notices).toEqual([{ kind: "info", message: expect.stringContaining("saved for this visit") }]);
    expect(api).not.toHaveBeenCalled();
  });
});

describe("accepted checkout bag consumption", () => {
  it("subtracts only submitted quantities and preserves new products and excess quantities", async () => {
    saveLocal([dress(2)], "guest");
    const { cart, remote, writes } = await browserCart({ remote: [dress(2)] });
    const submitted = [dress(2)];
    const consume = cart.prepareCommerceCartCheckout(submitted);
    // A different tab adds to the same option and adds an unrelated product
    // while this checkout request is awaiting its accepted order response.
    remote.set("dress-m-rose", dress(5));
    remote.set("saree-ivory", saree(1));
    submitted[0]!.quantity = 5;
    expect(await consume()).toBe(true);
    expect(cart.readCommerceCart()).toEqual([dress(3), saree(1)]);
    expect(writes).toEqual([{ variantId: "dress-m-rose", quantity: 3 }]);
  });

  it("consumes the checkout only once across repeated and simultaneous calls", async () => {
    saveLocal([dress(3)], "guest");
    const gate = deferred<void>();
    const { cart, writes } = await browserCart({ remote: [dress(3)], beforeWrite: () => gate.promise });
    const consume = cart.prepareCommerceCartCheckout([dress(1)]);
    const first = consume();
    const repeated = consume();
    expect(repeated).toBe(first);
    await vi.waitFor(() => expect(writes).toHaveLength(1));
    gate.resolve();
    expect(await first).toBe(true);
    expect(await consume()).toBe(true);
    expect(cart.readCommerceCart()).toEqual([dress(2)]);
    expect(writes).toEqual([{ variantId: "dress-m-rose", quantity: 2 }]);
  });

  it("consumes resolved legacy options using their submitted canonical variant", async () => {
    const legacy = { productId: "dress", variant: { Size: "M", Color: "Rose" }, quantity: 2 };
    saveLocal([legacy], "guest");
    const { cart, writes } = await browserCart();
    const consume = cart.prepareCommerceCartCheckout([{ ...legacy, variantId: "dress-m-rose" }]);
    expect(await consume()).toBe(true);
    expect(cart.readCommerceCart()).toEqual([]);
    expect(writes).toEqual([]);
  });

  it("does not consume a newly signed-in account's bag for a previous account's checkout", async () => {
    saveLocal([dress(2)], "account:customer-a");
    signIn("customer-a");
    const { cart, remote, writes } = await browserCart({ remote: [dress(2)] });
    cleanup.push(cart.subscribeCommerceCart(() => undefined));
    const consume = cart.prepareCommerceCartCheckout([dress(2)]);
    signIn("customer-b");
    remote.clear();
    remote.set("dress-m-rose", dress(4));
    window.dispatchEvent(new Event("pikaanghana-commerce-auth"));
    expect(await consume()).toBe(false);
    await cart.hydrateCommerceCart();
    expect(cart.readCommerceCart()).toEqual([dress(4)]);
    expect(writes).toEqual([]);
  });

  it("stops checkout consumption when sign-in changes during a multi-line write", async () => {
    saveLocal([dress(2), saree(2)], "account:customer-a");
    signIn("customer-a");
    const gate = deferred<void>();
    const { cart, writes } = await browserCart({
      remote: [dress(2), saree(2)], beforeWrite: () => gate.promise,
      beforeRead: (count, state) => {
        if (count > 1) { state.clear(); state.set("saree-ivory", saree(4)); }
      },
    });
    cleanup.push(cart.subscribeCommerceCart(() => undefined));
    const consume = cart.prepareCommerceCartCheckout([dress(1), saree(1)]);
    const result = consume();
    await vi.waitFor(() => expect(writes).toHaveLength(1));
    signIn("customer-b");
    window.dispatchEvent(new Event("pikaanghana-commerce-auth"));
    gate.resolve();
    expect(await result).toBe(false);
    expect(await consume()).toBe(false);
    await cart.hydrateCommerceCart();
    expect(cart.readCommerceCart()).toEqual([saree(4)]);
    expect(writes).toEqual([{ variantId: "dress-m-rose", quantity: 1 }]);
  });
});
