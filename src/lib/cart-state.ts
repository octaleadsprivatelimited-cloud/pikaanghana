import { storefrontLineLimit } from "./variant-availability";
import { commerceApi, CommerceApiError } from "./commerce-api";
import { storefrontPreview } from "./storefront-preview";

export type CartEntry = {
  productId: string;
  variantId?: string;
  quantity: number;
  /** Compatibility with bags created before canonical variant IDs. */
  variant?: Record<string, string>;
};

export const commerceCartStorageKey = "pikaanghana-cart-v2";
export const cartNoticeEvent = "pikaanghana-commerce-cart-notice";
const legacyStorageKey = "pikaanghana-cart-v1";
const metadataKey = "pikaanghana-cart-sync-v1";
const listeners = new Set<() => void>();
let memory: CartEntry[] = [];
let memoryOnly = false;
let memoryOwner: string | null = null;
let storageNoticeShown = false;
let pending = 0;
let authRevision = 0;
let queue: Promise<unknown> = Promise.resolve();
let hydration: Promise<void> | null = null;

type RemoteLine = { product: { id: string }; variantId: string; quantity: number };
type Metadata = { owner: string };
type Cache = { owner: string | null; entries: CartEntry[] };

export function normalizeCart(value: unknown): CartEntry[] {
  if (!Array.isArray(value)) return [];
  const entries = value.flatMap((entry): CartEntry[] => {
    if (!entry || typeof entry !== "object" || typeof entry.productId !== "string" || !entry.productId.trim() || entry.productId.length > 200 || !Number.isInteger(entry.quantity) || entry.quantity < 1 || entry.quantity > storefrontLineLimit) return [];
    const variantId = typeof entry.variantId === "string" && entry.variantId.trim() && entry.variantId.length <= 200 ? entry.variantId : undefined;
    const options = entry.variant && typeof entry.variant === "object" && !Array.isArray(entry.variant)
      ? Object.entries(entry.variant).filter((pair): pair is [string, string] => pair[0].length <= 100 && typeof pair[1] === "string" && pair[1].length <= 100).slice(0, 10)
      : [];
    if (!variantId && !options.length) return [];
    return [{ productId: entry.productId, variantId, quantity: entry.quantity, ...(options.length ? { variant: Object.fromEntries(options) } : {}) }];
  });
  const unique = new Map<string, CartEntry>();
  for (const entry of entries) {
    const identity = entry.variantId || `${entry.productId}:${JSON.stringify(Object.entries(entry.variant || {}).sort())}`;
    const previous = unique.get(identity);
    if (!previous || entry.quantity > previous.quantity) unique.set(identity, entry);
  }
  return [...unique.values()];
}

export function readCommerceCart(): CartEntry[] {
  if (typeof window === "undefined") return [];
  const saved = readCache();
  if (saved.owner?.startsWith("account:") && saved.owner !== owner()) return [];
  return saved.entries;
}

function metadata(): Metadata | null {
  const identity = readCache().owner;
  return identity ? { owner: identity } : null;
}

function readCache(): Cache {
  if (memoryOnly) return { owner: memoryOwner, entries: memory };
  try {
    const raw = localStorage.getItem(commerceCartStorageKey);
    if (raw !== null) {
      const value = JSON.parse(raw);
      return value && typeof value.owner === "string" && Array.isArray(value.entries)
        ? { owner: value.owner, entries: normalizeCart(value.entries) }
        : { owner: null, entries: [] };
    }
    const legacyOwner = JSON.parse(localStorage.getItem(metadataKey) || "null");
    return { owner: typeof legacyOwner?.owner === "string" ? legacyOwner.owner : null, entries: normalizeCart(JSON.parse(localStorage.getItem(legacyStorageKey) || "[]")) };
  } catch { return { owner: memoryOwner, entries: memory }; }
}

function owner() {
  try {
    const token = sessionStorage.getItem("pikaanghana_commerce_access_token");
    if (token) {
      const payload = token.split(".")[1];
      const identity = JSON.parse(atob(payload.replace(/-/g, "+").replace(/_/g, "/")));
      if (typeof identity.sub === "string" && identity.sub) return `account:${identity.sub}`;
    }
  } catch { /* The API remains responsible for validating the session. */ }
  return "guest";
}

function notify() {
  for (const listener of listeners) listener();
  if (typeof window !== "undefined") window.dispatchEvent(new Event("pikaanghana-commerce-cart"));
}

function notice(message: string, kind: "error" | "info" = "error") {
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(cartNoticeEvent, { detail: { message, kind } }));
}

function publish(entries: CartEntry[], identity: string) {
  memory = normalizeCart(entries);
  memoryOwner = identity;
  try {
    // Store identity and entries in one write so another tab cannot observe
    // one account's entries with the preceding account's metadata.
    localStorage.setItem(commerceCartStorageKey, JSON.stringify({ owner: identity, entries: memory }));
    memoryOnly = false;
  } catch {
    memoryOnly = true;
    if (storefrontPreview && !storageNoticeShown) {
      storageNoticeShown = true;
      notice("Your bag is saved for this visit. Browser storage is unavailable, so it may not survive a reload.", "info");
    }
  }
  notify();
}

function serialize<T>(operation: () => Promise<T>): Promise<T> {
  const run = async (): Promise<T> => {
    if (typeof navigator !== "undefined" && navigator.locks)
      return await navigator.locks.request("pikaanghana-commerce-cart", operation);
    return await operation();
  };
  const next = queue.then(run, run);
  queue = next.catch(() => undefined);
  return next;
}

async function remoteCart(): Promise<CartEntry[]> {
  const remote = await commerceApi<RemoteLine[]>("/api/v1/cart");
  if (!Array.isArray(remote)) throw new Error("Your bag could not be loaded. Please try again.");
  return normalizeCart(remote.map(line => ({ productId: line?.product?.id, variantId: line?.variantId, quantity: line?.quantity })));
}

async function persist(variantId: string, quantity: number) {
  await commerceApi("/api/v1/cart/items", { method: "PUT", body: JSON.stringify({ variantId, quantity }) });
}

function assertSession(revision: number) {
  if (revision !== authRevision) throw new Error("Your sign-in changed. Please try the bag action again.");
}

/** Read the database before a change; import a guest/legacy bag only once. */
async function loadCurrent(): Promise<CartEntry[]> {
  if (storefrontPreview) return readCommerceCart();
  const revision = authRevision;
  const local = readCommerceCart();
  const previousOwner = metadata()?.owner;
  let remote = await remoteCart();
  assertSession(revision);
  const identity = owner();
  const importLocal = !previousOwner || previousOwner === "preview" || previousOwner === "guest" && identity.startsWith("account:");
  const legacy = (!previousOwner || previousOwner === identity || importLocal) ? local.filter(entry => !entry.variantId) : [];
  if (importLocal) {
    let unavailable = false;
    for (const entry of local) {
      if (!entry.variantId) continue;
      const saved = remote.find(item => item.variantId === entry.variantId);
      if (saved && saved.quantity >= entry.quantity) continue;
      assertSession(revision);
      try { await persist(entry.variantId, entry.quantity); assertSession(revision); }
      catch (error) {
        if (error instanceof CommerceApiError && [400, 404, 409, 422].includes(error.status)) { unavailable = true; continue; }
        throw error;
      }
    }
    assertSession(revision);
    remote = await remoteCart();
    assertSession(revision);
    if (unavailable) notice("Some saved options have changed. Choose an available size or colour again.", "info");
  }
  assertSession(revision);
  const next = [...remote, ...legacy];
  publish(next, identity);
  return next;
}

export function hydrateCommerceCart(): Promise<void> {
  if (!hydration) {
    const request = serialize(async () => {
      try { await loadCurrent(); }
      catch { /* A temporary read failure preserves the last saved bag; writes still require acceptance. */ }
    }).catch(() => undefined);
    const settled = request.finally(() => { if (hydration === settled) hydration = null; });
    hydration = settled;
  }
  return hydration;
}

export function getCartPending() { return pending > 0; }

export async function mutateCommerceCart(change: (current: CartEntry[]) => CartEntry[]): Promise<boolean> {
  const revision = authRevision;
  pending++;
  notify();
  try {
    return await serialize(async () => {
      try {
        assertSession(revision);
        const current = await loadCurrent();
        const next = normalizeCart(change(current.map(entry => ({ ...entry, ...(entry.variant ? { variant: { ...entry.variant } } : {}) }))));
        if (!storefrontPreview) {
          const before = new Map(current.filter(entry => entry.variantId).map(entry => [entry.variantId!, entry.quantity]));
          const after = new Map(next.filter(entry => entry.variantId).map(entry => [entry.variantId!, entry.quantity]));
          for (const variantId of new Set([...before.keys(), ...after.keys()])) {
            assertSession(revision);
            const quantity = after.get(variantId) || 0;
            if (quantity !== (before.get(variantId) || 0)) await persist(variantId, quantity);
            assertSession(revision);
          }
        }
        assertSession(revision);
        publish(next, storefrontPreview ? "preview" : owner());
        return true;
      } catch (error) {
        if (!storefrontPreview && revision === authRevision) {
          try {
            const accepted = await remoteCart();
            assertSession(revision);
            publish(accepted, owner());
          } catch { /* Keep the last accepted cache if the connection is down. */ }
        }
        notice(error instanceof Error ? error.message : "Your bag could not be saved. Please try again.");
        return false;
      }
    });
  } catch (error) {
    notice(error instanceof Error ? error.message : "Your bag could not be saved. Please try again.");
    return false;
  } finally { pending--; notify(); }
}

/** Capture submitted quantities before checkout; consume them once after order acceptance. */
export function prepareCommerceCartCheckout(acceptedEntries: CartEntry[]): () => Promise<boolean> {
  const revision = authRevision;
  const identity = owner();
  const submitted = normalizeCart(acceptedEntries).filter(entry => entry.variantId);
  let consumption: Promise<boolean> | null = null;
  return () => {
    if (consumption) return consumption;
    if (revision !== authRevision || identity !== owner()) {
      consumption = Promise.resolve(false);
      return consumption;
    }
    consumption = mutateCommerceCart(current => {
      assertSession(revision);
      if (identity !== owner()) throw new Error("Your sign-in changed. Please try the bag action again.");
      const remaining = new Map(submitted.map(entry => [entry.variantId!, entry.quantity]));
      return current.flatMap(entry => {
        const accepted = submitted.find(line => line.productId === entry.productId && (
          entry.variantId ? line.variantId === entry.variantId : line.variant && entry.variant &&
            Object.keys(line.variant).length === Object.keys(entry.variant).length &&
            Object.entries(line.variant).every(([name, value]) => entry.variant?.[name] === value)
        ));
        const consumed = accepted ? Math.min(entry.quantity, remaining.get(accepted.variantId!) || 0) : 0;
        if (accepted) remaining.set(accepted.variantId!, (remaining.get(accepted.variantId!) || 0) - consumed);
        const quantity = entry.quantity - consumed;
        return quantity > 0 ? [{ ...entry, quantity }] : [];
      });
    });
    return consumption;
  };
}

function storageChanged(event: StorageEvent) {
  if (event.key && ![commerceCartStorageKey, legacyStorageKey, metadataKey].includes(event.key)) return;
  memoryOnly = false;
  notify();
}

function authenticationChanged() {
  authRevision++;
  const previousOwner = metadata()?.owner;
  if (previousOwner?.startsWith("account:") && previousOwner !== owner()) publish([], owner());
  hydration = null;
  void hydrateCommerceCart();
}

function windowFocused() { void hydrateCommerceCart(); }

export function subscribeCommerceCart(listener: () => void) {
  listeners.add(listener);
  if (listeners.size === 1) {
    window.addEventListener("storage", storageChanged);
    window.addEventListener("pikaanghana-commerce-auth", authenticationChanged);
    window.addEventListener("focus", windowFocused);
  }
  return () => {
    listeners.delete(listener);
    if (!listeners.size) {
      window.removeEventListener("storage", storageChanged);
      window.removeEventListener("pikaanghana-commerce-auth", authenticationChanged);
      window.removeEventListener("focus", windowFocused);
    }
  };
}
