import { isVariantAvailable } from "@/lib/variant-availability";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { commerceApi } from "@/lib/commerce-api";
import { hydrateCommerceCart } from "@/lib/cart-state";
import { storefrontPreview } from "@/lib/storefront-preview";
import { useStoreProducts } from "@/lib/store-products";
import { useRecommendations } from "@/lib/promotions";
import { productPath } from "@/lib/product-url";
import { money } from "@/data/commerce";

type SavedLine = { variantId: string; quantity: number; title: string; name: string };
type Workspace = { note: string; savedItems: SavedLine[] };
type LineAction =
  | { action: "save"; variantId: string; quantity: number }
  | { action: "replace"; variantId: string; nextVariantId: string; quantity: number }
  | { action: "restore" | "discard"; variantId: string };

export function useCartWorkspace() {
  const [workspace, setWorkspace] = useState<Workspace>({ note: "", savedItems: [] });
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const reload = useCallback(() => {
    if (storefrontPreview) return;
    void commerceApi<Workspace>("/api/v1/cart/workspace").then(value => {
      setWorkspace(value);
      setLoaded(true);
    }).catch(() => setLoaded(false));
  }, []);
  useEffect(() => {
    reload();
    const reset = () => { setLoaded(false); setWorkspace({ note: "", savedItems: [] }); reload(); };
    window.addEventListener("pikaanghana-commerce-auth", reset);
    return () => window.removeEventListener("pikaanghana-commerce-auth", reset);
  }, [reload]);
  const saveNote = async (note: string) => {
    setBusy(true);
    try {
      const saved = await commerceApi<{ note: string }>("/api/v1/cart/workspace", { method: "PUT", body: JSON.stringify({ note }) });
      setWorkspace(value => ({ ...value, note: saved.note }));
      toast.success(saved.note ? "Delivery note saved" : "Delivery note removed");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "The note could not be saved.");
    } finally { setBusy(false); }
  };
  const update = async (action: LineAction) => {
    setBusy(true);
    try {
      const saved = await commerceApi<Workspace>("/api/v1/cart/workspace/line", { method: "POST", body: JSON.stringify(action) });
      setWorkspace(saved);
      await hydrateCommerceCart();
      toast.success({ save: "Saved for later", replace: "Bag option updated", restore: "Moved back to your bag", discard: "Saved item removed" }[action.action]);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "The bag could not be updated.");
      await hydrateCommerceCart();
      reload();
    } finally { setBusy(false); }
  };
  return { ...workspace, busy, loaded, update, saveNote };
}

export function CartSavedItems({ workspace }: { workspace: ReturnType<typeof useCartWorkspace> }) {
  return workspace.savedItems.length > 0 && <section className="bag-extras" aria-label="Saved for later">
    <h2>Saved for later</h2>
    <ul>{workspace.savedItems.map(item => <li key={item.variantId}>
      <span>{item.name} · {item.title} × {item.quantity}</span>
      <button type="button" disabled={workspace.busy} onClick={() => void workspace.update({ action: "restore", variantId: item.variantId })}>Move to bag</button>
      <button type="button" disabled={workspace.busy} onClick={() => void workspace.update({ action: "discard", variantId: item.variantId })}>Remove</button>
    </li>)}</ul>
  </section>;
}

export function CartNote({ savedNote, disabled, save }: { savedNote: string; disabled: boolean; save: (note: string) => Promise<void> }) {
  const [note, setNote] = useState(savedNote);
  return <form className="bag-note" onSubmit={event => { event.preventDefault(); void save(note.trim()); }}>
    <label>Delivery note<textarea value={note} onChange={event => setNote(event.target.value)} maxLength={500} rows={2} disabled={disabled} /></label>
    <button className="primary" type="submit" disabled={disabled || note.trim() === savedNote}>Save note</button>
  </form>;
}

export function CartRecommendations({ excluded }: { excluded: string[] }) {
  const products = useStoreProducts();
  const suggested = useRecommendations(8, excluded);
  const entries = suggested.flatMap(item => {
    const product = products.find(candidate => candidate.id === item.product.id);
    return product?.variants?.some(isVariantAvailable) && !excluded.includes(product.id) ? [product] : [];
  }).slice(0, 4);
  return entries.length > 0 && <section className="bag-extras"><h2>You may also like</h2><div className="bag-recommendations">{entries.map(product => <a key={product.id} href={productPath(product)}>
    {product.image && <img src={product.image} alt={product.imageAlt || product.name} loading="lazy" />}<b>{product.name}</b><span>{money(product.price)}</span>
  </a>)}</div></section>;
}
