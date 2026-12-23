import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type Product } from "@/data/commerce";
import { getStoreProductsSnapshot, useStoreProducts } from "@/lib/store-products";
import { trackCommerceEvent } from "@/lib/analytics";
import { commerceAmount, productAnalyticsItem } from "@/lib/commerce-analytics";
import { productPurchaseLimit, purchaseLimitLabel, variantPurchaseLimit } from "./variant-availability";
import {
  commerceCartStorageKey, getCartPending, hydrateCommerceCart, mutateCommerceCart,
  prepareCommerceCartCheckout, readCommerceCart, subscribeCommerceCart, type CartEntry,
} from "./cart-state";

export { commerceCartStorageKey, type CartEntry };
const countEntries = (entries: CartEntry[]) => entries.reduce((sum, entry) => sum + entry.quantity, 0);
const sameOptions = (left: Record<string, string>, right: Record<string, string>) =>
  Object.keys(left).length === Object.keys(right).length && Object.entries(left).every(([name, value]) => right[name] === value);
const sameEntry = (left: CartEntry, right: CartEntry) => left.productId === right.productId && (
  left.variantId || right.variantId ? left.variantId === right.variantId : sameOptions(left.variant || {}, right.variant || {})
);

function remainingForLine(product: Product, entries: CartEntry[], index: number) {
  const limit = productPurchaseLimit(product);
  if (!Number.isFinite(limit)) return Infinity;
  const otherUnits = entries.reduce((sum, entry, i) =>
    i !== index && entry.productId === product.id ? sum + entry.quantity : sum, 0);
  return Math.max(0, limit - otherUnits);
}

function useCartSnapshot() {
  // Match the empty server render; browser storage is read after hydration.
  const [items, setItems] = useState<CartEntry[]>([]);
  const [pending, setPending] = useState(false);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let active = true;
    const sync = () => { if (active) { setItems(readCommerceCart()); setPending(getCartPending()); } };
    const unsubscribe = subscribeCommerceCart(sync);
    sync();
    void hydrateCommerceCart().finally(() => { if (active) { sync(); setLoading(false); } });
    return () => { active = false; unsubscribe(); };
  }, []);
  return { items, pending, loading };
}

export function useCommerceCartCount() {
  return countEntries(useCartSnapshot().items);
}

const unavailableProduct = (productId: string): Product => ({
  id: productId, name: "Unavailable item", category: "Saved item", price: 0, mrp: 0,
  badge: "Unavailable", tone: "#d8d8d2", glyph: "—", variants: [],
});

export function useCommerceCart() {
  const products = useStoreProducts();
  const { items, pending, loading } = useCartSnapshot();
  const attemptedMigration = useRef("");
  const [migrationRetry, setMigrationRetry] = useState(0);
  useEffect(() => {
    const retry = () => { attemptedMigration.current = ""; setMigrationRetry(value => value + 1); };
    window.addEventListener("focus", retry);
    return () => window.removeEventListener("focus", retry);
  }, []);

  useEffect(() => {
    if (!items.some(entry => !entry.variantId && entry.variant)) return;
    const resolvable = items.some(entry => !entry.variantId && products.find(product => product.id === entry.productId)?.variants?.some(variant => sameOptions(variant.options, entry.variant || {})));
    if (!resolvable || pending) return;
    const signature = JSON.stringify(items.filter(entry => !entry.variantId).map(entry => ({ ...entry, resolved: products.find(product => product.id === entry.productId)?.variants?.find(variant => sameOptions(variant.options, entry.variant || {}))?.id })));
    if (attemptedMigration.current === signature) return;
    attemptedMigration.current = signature;
    void mutateCommerceCart(current => current.map(entry => {
      if (entry.variantId || !entry.variant) return entry;
      const variant = products.find(product => product.id === entry.productId)?.variants?.find(candidate => sameOptions(candidate.options, entry.variant || {}));
      return variant ? { ...entry, variantId: variant.id, variant: variant.options } : entry;
    }));
  }, [items, pending, products, migrationRetry]);

  const lines = useMemo(() => items.map((entry, index) => {
    const catalogProduct = products.find(item => item.id === entry.productId);
    const product = catalogProduct || unavailableProduct(entry.productId);
    const selectedVariant = product.variants?.find(variant => variant.id === entry.variantId) || product.variants?.find(variant => sameOptions(variant.options, entry.variant || {}));
    return {
      entry, index, product, variant: selectedVariant,
      unitPrice: selectedVariant?.price ?? product.price, available: Math.min(variantPurchaseLimit(selectedVariant), remainingForLine(product, items, index)),
      unresolved: !catalogProduct || !selectedVariant, missingProduct: !catalogProduct,
    };
  }), [items, products]);

  const add = useCallback(async (productId: string, variantId: string, quantity = 1) => {
    let accepted = 0;
    let analyticsItem: ReturnType<typeof productAnalyticsItem>;
    const saved = await mutateCommerceCart(current => {
      if (!Number.isInteger(quantity) || quantity < 1) throw new Error("Choose a valid quantity.");
      const product = getStoreProductsSnapshot().find(item => item.id === productId);
      const variant = product?.variants?.find(item => item.id === variantId);
      if (!product || !variant || variantPurchaseLimit(variant) < 1) throw new Error("That option is currently unavailable. Choose another size or colour.");
      const index = current.findIndex(entry => entry.productId === productId && entry.variantId === variantId);
      const previousQuantity = index < 0 ? 0 : current[index].quantity;
      if (previousQuantity + quantity > remainingForLine(product, current, index))
        throw new Error(`${product.name}: ${purchaseLimitLabel(product)} across all sizes and colours.`);
      const nextQuantity = Math.min(variantPurchaseLimit(variant), previousQuantity + quantity);
      accepted = nextQuantity - previousQuantity;
      if (accepted < 1) throw new Error("Your bag already contains the available quantity of this option.");
      const entry: CartEntry = { productId, variantId, variant: variant.options, quantity: nextQuantity };
      analyticsItem = productAnalyticsItem(product, variant, accepted);
      return index < 0 ? [...current, entry] : current.map((item, position) => position === index ? entry : item);
    });
    if (saved && analyticsItem) {
      const item = analyticsItem as NonNullable<ReturnType<typeof productAnalyticsItem>>;
      trackCommerceEvent("add_to_cart", { items: [item], currency: "INR", value: commerceAmount(item.price * item.quantity) });
    }
    return saved;
  }, []);

  const update = async (index: number, quantity: number) => {
    // Capture the identity rendered by this view before any queued work runs.
    const target = items[index];
    if (!target || !Number.isInteger(quantity)) return false;
    let delta = 0;
    const saved = await mutateCommerceCart(current => {
      const position = current.findIndex(entry => sameEntry(entry, target));
      if (position < 0) return current;
      const product = getStoreProductsSnapshot().find(item => item.id === target.productId);
      const variant = product?.variants?.find(item => item.id === target.variantId);
      if (product && quantity > current[position].quantity && quantity > remainingForLine(product, current, position))
        throw new Error(`${product.name}: ${purchaseLimitLabel(product)} across all sizes and colours.`);
      const safeQuantity = quantity <= 0 ? 0 : Math.min(variantPurchaseLimit(variant), quantity);
      delta = safeQuantity - current[position].quantity;
      return safeQuantity < 1 ? current.filter((_, itemIndex) => itemIndex !== position) : current.map((entry, itemIndex) => itemIndex === position ? { ...entry, quantity: safeQuantity } : entry);
    });
    const line = lines.find(candidate => sameEntry(candidate.entry, target));
    const item = line?.variant && productAnalyticsItem(line.product, line.variant, Math.abs(delta));
    if (saved && item && delta) trackCommerceEvent(delta > 0 ? "add_to_cart" : "remove_from_cart", { items: [item], currency: "INR", value: commerceAmount(item.price * item.quantity) });
    return saved;
  };

  const clear = useCallback(() => mutateCommerceCart(() => []), []);
  const prepareCheckout = useCallback(() => prepareCommerceCartCheckout(lines.map(({ product, entry, variant, unresolved }) => {
    if (unresolved || !variant) throw new Error(`${product.name} has changed. Select an available option before checking out.`);
    return { productId: product.id, variantId: variant.id, variant: variant.options, quantity: entry.quantity };
  })), [lines]);
  return { items, lines, pending, loading, count: countEntries(items), subtotal: lines.reduce((sum, line) => sum + line.unitPrice * line.entry.quantity, 0), add, update, clear, prepareCheckout };
}
