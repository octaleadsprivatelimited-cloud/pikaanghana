import type { Product } from "@/data/commerce";

export function isColourOption(name: string) {
  return /^(color|colour|shade)$/i.test(name.trim());
}

export const swatches = new Map(
  Object.entries({
    white: "#fff",
    black: "#111",
    blue: "#3976b2",
    red: "#b43235",
    green: "#3b7955",
    yellow: "#eaba34",
    rose: "#c78696",
    ivory: "#f9f3df",
    indigo: "#39477c",
    sage: "#a5b494",
    sand: "#d4bb94",
    plum: "#673660",
    blush: "#e8b5b7",
    pink: "#f09ac1",
    navy: "#182649",
    beige: "#dbc9ac",
    maroon: "#762230",
    olive: "#777648",
    brown: "#785341",
    grey: "#888",
    gray: "#888",
    gold: "#be9538",
    lavender: "#b3a3db",
    purple: "#783c97",
  }),
);

export function productColour(product: Pick<Product, "presentation">, label: string) {
  const custom = product.presentation?.colourSwatches;
  const value = custom?.[label] ?? Object.entries(custom ?? {}).find(([name]) => name.toLowerCase() === label.toLowerCase())?.[1];
  return typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value) ? value : swatches.get(label.toLowerCase());
}

export function ColourDot({ product, name, value }: { product: Product; name: string; value: string }) {
  const colour = isColourOption(name) && productColour(product, value);
  return colour ? <i aria-hidden="true" className="product-colour-dot" style={{ backgroundColor: colour }} /> : null;
}
