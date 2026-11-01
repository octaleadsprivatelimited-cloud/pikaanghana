import { useEffect, useState } from "react";
import type { Product } from "@/data/commerce";

function imageUrl(value: string | undefined) {
  const source = value?.trim();
  if (!source || source.startsWith("#")) return undefined;
  try {
    const url = new URL(source, "https://pikaanghana.invalid");
    return url.protocol === "https:" || url.protocol === "http:" ? source : undefined;
  } catch {
    return undefined;
  }
}

export function ProductCardImage({ product }: { product: Pick<Product, "image" | "imageAlt" | "images" | "name"> }) {
  const primary = imageUrl(product.image);
  if (!primary) return null;
  const seen = new Set([new URL(primary, "https://pikaanghana.invalid").href]);
  const secondary = product.images?.map(image => imageUrl(image.url)).find(source => {
    if (!source) return false;
    const resolved = new URL(source, "https://pikaanghana.invalid").href;
    if (seen.has(resolved)) return false;
    seen.add(resolved);
    return true;
  });
  return <CardImageLayers key={JSON.stringify([primary, secondary])} primary={primary} secondary={secondary} alt={product.imageAlt || product.name} />;
}

function CardImageLayers({ primary, secondary, alt }: { primary: string; secondary?: string; alt: string }) {
  const [hoverAvailable, setHoverAvailable] = useState(false);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!secondary) return;
    const hover = window.matchMedia("(hover: hover) and (pointer: fine)");
    const update = () => setHoverAvailable(hover.matches);
    update();
    hover.addEventListener("change", update);
    return () => hover.removeEventListener("change", update);
  }, [secondary]);

  const finishLoading = async (image: HTMLImageElement) => {
    try { await image.decode(); } catch { /* A loaded image is still usable if explicit decoding is unsupported. */ }
    if (image.isConnected && image.complete && image.naturalWidth > 0) setReady(true);
  };

  return <div className="product-card-images" data-secondary-ready={ready && hoverAvailable && !failed}>
    <img className="product-card-image product-card-image-primary" src={primary} alt={alt} loading="lazy" decoding="async" />
    {secondary && hoverAvailable && !failed && <img
      className="product-card-image product-card-image-secondary"
      src={secondary}
      alt=""
      aria-hidden="true"
      loading="lazy"
      decoding="async"
      onLoad={event => { void finishLoading(event.currentTarget); }}
      onError={() => { setFailed(true); setReady(false); }}
    />}
  </div>;
}
