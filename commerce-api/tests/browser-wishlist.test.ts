import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const wishlistSource = "../../src/lib/commerce-wishlist.ts";
const wishlistKey = "pikaanghana-wishlist-v1";
function storage() {
  const values = new Map<string, string>();
  return { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => values.set(key, value), removeItem: (key: string) => values.delete(key) };
}
beforeEach(() => {
  vi.resetModules();
  vi.stubGlobal("window", new EventTarget());
  vi.stubGlobal("sessionStorage", storage());
  vi.stubGlobal("localStorage", storage());
  vi.stubGlobal("navigator", {});
  sessionStorage.setItem("pikaanghana_commerce_access_token", "customer-session");
  localStorage.setItem(wishlistKey, JSON.stringify(["removed-product", "retained-product"]));
});
afterEach(() => vi.unstubAllGlobals());

describe("shared wishlist removal", () => {
  it("removes a committed account deletion from local guest-merge storage before notifying storefront views", async () => {
    const request = vi.fn(async (_url: string, init: RequestInit) => {
      expect(init.method).toBe("DELETE");
      return new Response(JSON.stringify({ success: true, data: { saved: false } }));
    });
    vi.stubGlobal("fetch", request);
    const changed = vi.fn(() => expect(JSON.parse(localStorage.getItem(wishlistKey)!)).toEqual(["retained-product"]));
    window.addEventListener("pikaanghana-commerce-wishlist", changed);
    const { removeWishlistProduct } = await import(wishlistSource);
    await removeWishlistProduct("removed-product");
    expect(request).toHaveBeenCalledWith("/api/v1/wishlist/removed-product", expect.anything());
    expect(changed).toHaveBeenCalledOnce();
    expect(JSON.parse(localStorage.getItem(wishlistKey)!)).not.toContain("removed-product");
  });

  it("preserves the saved product and does not announce removal when the server rejects it", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ success: false, error: { code: "DATABASE_UNAVAILABLE", message: "Please try again" } }), { status: 503 })));
    const changed = vi.fn(); window.addEventListener("pikaanghana-commerce-wishlist", changed);
    const { removeWishlistProduct } = await import(wishlistSource);
    await expect(removeWishlistProduct("removed-product")).rejects.toThrow("Please try again");
    expect(JSON.parse(localStorage.getItem(wishlistKey)!)).toEqual(["removed-product", "retained-product"]);
    expect(changed).not.toHaveBeenCalled();
  });
});
