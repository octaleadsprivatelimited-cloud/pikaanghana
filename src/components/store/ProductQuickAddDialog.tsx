import type { ProductBag } from "./product-bag";
import { ProductBagStatus } from "./ProductBagStatus";
import { galleryForOptions } from "@/lib/product-gallery";
import { ColourDot } from "@/lib/colour-swatches";
import { isVariantAvailable } from "@/lib/variant-availability";
import { useState, type ReactElement } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { Link } from "@tanstack/react-router";
import { ImageOff, LoaderCircle, ShoppingBag, X } from "lucide-react";
import { money, type Product, type Variant } from "@/data/commerce";
import { priceIncludingTax } from "@/lib/catalog-price";
import { productRouteKey } from "@/lib/product-url";

export type ProductAddHandler = (product: Product, variantId: string) => boolean | Promise<boolean>;

function optionGroups(product: Product) {
  const groups = new Map((product.options || []).map(option => [option.name, [...option.values]]));
  for (const variant of product.variants || []) for (const [name, value] of Object.entries(variant.options)) {
    const values = groups.get(name) || [];
    if (!values.includes(value)) values.push(value);
    groups.set(name, values);
  }
  return [...groups].map(([name, values]) => ({ name, values }));
}

export function ProductQuickAddDialog({ bag, product, onAdd, children }: { bag: ProductBag; product: Product; onAdd: ProductAddHandler; children: ReactElement }) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  return <Dialog.Root open={open} onOpenChange={setOpen}>
    <Dialog.Trigger asChild>{children}</Dialog.Trigger>
    <Dialog.Portal>
      <Dialog.Overlay className="product-quick-add-backdrop" />
      <Dialog.Content className="product-quick-add-dialog">
        <QuickAddOptions bag={bag} product={product} onAdd={onAdd} onClose={() => setOpen(false)} pending={pending} setPending={setPending} />
        <Dialog.Close className="product-quick-add-close" aria-label="Close product options"><X aria-hidden="true" /></Dialog.Close>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}

function QuickAddOptions({ bag, product, onAdd, onClose, pending, setPending }: { bag: ProductBag; product: Product; onAdd: ProductAddHandler; onClose: () => void; pending: boolean; setPending: (value: boolean) => void }) {
  const groups = optionGroups(product);
  const [selected, setSelected] = useState<Record<string, string>>(() => Object.fromEntries(groups.filter(group => group.values.length === 1).map(group => [group.name, group.values[0]])));
  const [variantId, setVariantId] = useState("");
  const [error, setError] = useState("");
  const [failedPhotos, setFailedPhotos] = useState<Set<string>>(() => new Set());
  const variants = product.variants || [];
  const chosen = groups.length ? variants.find(variant => groups.every(group => selected[group.name] && variant.options[group.name] === selected[group.name])) : variants.find(variant => variant.id === variantId);
  const missing = groups.filter(group => !selected[group.name]).map(group => group.name);
  const available = Boolean(chosen && bag.canAdd(chosen));
  const availablePrices = variants.filter(isVariantAvailable).map(variant => variant.price);
  const price = chosen?.price ?? (availablePrices.length ? Math.min(...availablePrices) : product.price);
  const canChoose = (name: string, value: string) => variants.some(variant => bag.canAdd(variant) && variant.options[name] === value && Object.entries(selected).every(([other, selectedValue]) => other === name || variant.options[other] === selectedValue));
  const choose = (name: string, value: string) => {
    setError("");
    setSelected(previous => {
      const next = { ...previous };
      if (next[name] === value) delete next[name]; else next[name] = value;
      return next;
    });
  };
  const add = async () => {
    if (!chosen || !available || pending) return;
    setPending(true); setError("");
    try {
      if (await onAdd(product, chosen.id)) onClose();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Your bag could not be updated. Please try again."); }
    finally { setPending(false); }
  };
  const variantLabel = (variant: Variant) => variant.title || Object.values(variant.options).join(" / ") || variant.sku;
  const preview = galleryForOptions(product.media ?? [], selected, chosen?.id).find(item => item.type === "IMAGE");
  const photo = product.media?.length ? preview?.url : chosen?.image || product.image;

  return <div className="product-quick-add-body" aria-busy={pending}>
    <div className="product-quick-add-intro" data-has-photo={Boolean(photo)}>
      {photo && (failedPhotos.has(photo) ? <div className="product-quick-add-photo-fallback" role="img" aria-label="Product photo unavailable"><ImageOff aria-hidden="true" /></div> : <img src={photo} alt={preview?.alt || chosen?.imageAlt || product.imageAlt || product.name} onError={() => setFailedPhotos(previous => new Set(previous).add(photo))} />)}
      <div><p>{product.category}</p><Dialog.Title>{product.name}</Dialog.Title><strong>{money(priceIncludingTax(price, product.taxRate, product.priceIncludesTax))}</strong><Dialog.Description>Choose your options before adding this piece to your bag.</Dialog.Description></div>
    </div>
    <div className="product-quick-add-selections">
      {groups.map(group => <fieldset key={group.name} disabled={pending}>
        <legend>{group.name}{selected[group.name] && <span>{selected[group.name]}</span>}</legend>
        <div>{group.values.map(value => <button key={value} type="button" aria-pressed={selected[group.name] === value} disabled={!canChoose(group.name, value) && selected[group.name] !== value} onClick={() => choose(group.name, value)}><ColourDot product={product} name={group.name} value={value} />{value}</button>)}</div>
      </fieldset>)}
      {groups.length === 0 && <fieldset disabled={pending}><legend>Choose an option</legend><div className="product-quick-add-variant-list">{variants.map(variant => <button key={variant.id} type="button" aria-pressed={variantId === variant.id} disabled={!bag.canAdd(variant)} onClick={() => { setVariantId(variant.id); setError(""); }}>{variantLabel(variant)} <strong>{money(priceIncludingTax(variant.price, product.taxRate, product.priceIncludesTax))}</strong></button>)}</div></fieldset>}
    </div>
    <ProductBagStatus product={product} bag={bag} showLimits />
    <p className="product-quick-add-hint" aria-live="polite">{missing.length ? `Select ${missing.join(" and ")}.` : chosen ? available ? `${variantLabel(chosen)} · Available` : isVariantAvailable(chosen) ? "Bag limit reached for this option." : "This option is sold out. Choose another option." : "Select an available option."}</p>
    {error && <p className="product-quick-add-error" role="alert">{error}</p>}
    <button className="product-quick-add-confirm purchase-cta" type="button" disabled={!available || pending} onClick={() => { void add(); }}>{pending ? <LoaderCircle className="product-quick-add-spinner" aria-hidden="true" /> : <ShoppingBag aria-hidden="true" />}{pending ? "Adding…" : "Add to bag"}</button>
    <Link className="product-quick-add-details" to="/product/$productId" params={{ productId: productRouteKey(product) }} onClick={onClose}>View full details</Link>
  </div>;
}
