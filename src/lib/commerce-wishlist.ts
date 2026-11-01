import { useEffect, useState } from "react";
import { commerceApi } from "./commerce-api";
import { storefrontPreview } from "./storefront-preview";

const storageKey = "pikaanghana-wishlist-v1";

function readWishlist() {
  try {
    const value = JSON.parse(localStorage.getItem(storageKey) || "[]");
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
}

function authenticated() {
  if (storefrontPreview) return false;
  return Boolean(sessionStorage.getItem("pikaanghana_commerce_access_token"));
}

export async function removeWishlistProduct(productId: string) {
  await commerceApi(`/api/v1/wishlist/${encodeURIComponent(productId)}`, { method: "DELETE" });
  // Account and storefront views share the guest-merge snapshot. Leaving a
  // removed product here would upload it again on the next authenticated visit.
  const next = readWishlist().filter(id => id !== productId);
  localStorage.setItem(storageKey, JSON.stringify(next));
  window.dispatchEvent(new Event("pikaanghana-commerce-wishlist"));
}

export function useCommerceWishlist() {
  const [saved, setSaved] = useState<string[]>([]);
  const persistLocal = (next: string[]) => {
    setSaved(next);
    localStorage.setItem(storageKey, JSON.stringify(next));
    window.dispatchEvent(new Event("pikaanghana-commerce-wishlist"));
  };

  useEffect(() => {
    let active = true;
    const hydrate = async () => {
      const local = readWishlist();
      if (!authenticated()) {
        if (active) setSaved(local);
        return;
      }
      try {
        const remote = await commerceApi<Array<{ id: string }>>("/api/v1/wishlist");
        if (!active) return;
        const merged = [...new Set([...remote.map((item) => item.id), ...local])];
        persistLocal(merged);
        await Promise.all(
          local
            .filter((id) => !remote.some((item) => item.id === id))
            .map((id) => commerceApi(`/api/v1/wishlist/${encodeURIComponent(id)}`, { method: "PUT" })),
        );
      } catch {
        if (active) setSaved(local);
      }
    };
    const syncLocal = () => setSaved(readWishlist());
    void hydrate();
    window.addEventListener("pikaanghana-commerce-auth", hydrate);
    window.addEventListener("pikaanghana-commerce-wishlist", syncLocal);
    window.addEventListener("storage", syncLocal);
    return () => {
      active = false;
      window.removeEventListener("pikaanghana-commerce-auth", hydrate);
      window.removeEventListener("pikaanghana-commerce-wishlist", syncLocal);
      window.removeEventListener("storage", syncLocal);
    };
  }, []);

  const toggle = async (productId: string) => {
    const removing = saved.includes(productId);
    const next = removing ? saved.filter((id) => id !== productId) : [...saved, productId];
    persistLocal(next);
    if (!authenticated()) return { saved: !removing, synced: false };
    try {
      if (removing) await removeWishlistProduct(productId);
      else await commerceApi(`/api/v1/wishlist/${encodeURIComponent(productId)}`, { method: "PUT" });
      return { saved: !removing, synced: true };
    } catch (error) {
      persistLocal(saved);
      throw error;
    }
  };

  return { saved, toggle };
}
