import { useEffect, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { ImageOff } from "lucide-react";
import type { Product } from "@/data/commerce";
import { productRouteKey } from "@/lib/product-url";

function galleryImages(product: Product) {
  const seen = new Set<string>();
  return [
    ...(product.image ? [{ url: product.image, alt: product.imageAlt || product.name }] : []),
    ...(product.images || []),
  ].filter(image => {
    try {
      const url = new URL(image.url.trim(), "https://pikaanghana.invalid");
      if (!image.url.trim() || image.url.trim().startsWith("#") || !["http:", "https:"].includes(url.protocol) || seen.has(url.href)) return false;
      seen.add(url.href);
      return true;
    } catch { return false; }
  });
}

export function ProductCardGallery({ product, onSelect }: { product: Product; onSelect: () => void }) {
  const images = galleryImages(product);
  return <GalleryFrames key={images.map(image => image.url).join("|")} product={product} images={images} onSelect={onSelect} />;
}

function GalleryFrames({ product, images, onSelect }: { product: Product; images: Array<{ url: string; alt: string }>; onSelect: () => void }) {
  const [selected, setSelected] = useState(0);
  const [hovering, setHovering] = useState(false);
  const [displayed, setDisplayed] = useState(0);
  const [ready, setReady] = useState<Set<number>>(() => new Set());
  const [failed, setFailed] = useState<Set<number>>(() => new Set());
  const finePointer = useRef<MediaQueryList | null>(null);
  const touch = useRef<{ x: number; y: number } | null>(null);
  const suppressClick = useRef(false);
  const requested = hovering && selected === 0 && images.length > 1 ? 1 : selected;
  const desired = failed.has(requested) ? images.findIndex((_, index) => !failed.has(index)) : requested;

  useEffect(() => {
    const query = window.matchMedia("(hover: hover) and (pointer: fine)");
    finePointer.current = query;
    const update = () => { if (!query.matches) setHovering(false); };
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  useEffect(() => { if (ready.has(desired)) setDisplayed(desired); }, [desired, ready]);

  const loaded = async (image: HTMLImageElement, index: number) => {
    try { await image.decode(); } catch { /* naturalWidth confirms a usable image even without explicit decode support. */ }
    if (image.isConnected && image.complete && image.naturalWidth > 0) setReady(previous => new Set(previous).add(index));
  };
  const choose = (index: number) => { setHovering(false); setSelected(index); };
  const hasDisplayed = ready.has(displayed) && !failed.has(displayed);

  return <div className="home-product-gallery" aria-busy={images.length > 0 && desired >= 0 && !ready.has(desired)}>
    <Link
      className="home-product-photo-link"
      to="/product/$productId"
      params={{ productId: productRouteKey(product) }}
      aria-label={`View ${product.name}`}
      onClick={event => {
        if (suppressClick.current) { event.preventDefault(); suppressClick.current = false; return; }
        onSelect();
      }}
      onPointerEnter={event => { if (finePointer.current?.matches && event.pointerType !== "touch") setHovering(true); }}
      onPointerLeave={() => setHovering(false)}
      onPointerDown={event => { if (event.pointerType !== "touch") suppressClick.current = false; }}
      onFocus={event => { if (event.currentTarget.matches(":focus-visible") && finePointer.current?.matches) setHovering(true); }}
      onBlur={() => setHovering(false)}
      onTouchStart={event => {
        suppressClick.current = false;
        touch.current = event.touches.length === 1 ? { x: event.touches[0].clientX, y: event.touches[0].clientY } : null;
      }}
      onTouchEnd={event => {
        const start = touch.current;
        touch.current = null;
        const end = event.changedTouches[0];
        if (!start || !end || images.length < 2) return;
        const x = end.clientX - start.x, y = end.clientY - start.y;
        if (Math.abs(x) < 42 || Math.abs(x) < Math.abs(y) * 1.5) return;
        suppressClick.current = true;
        choose((selected + (x < 0 ? 1 : -1) + images.length) % images.length);
      }}
      onTouchCancel={() => { touch.current = null; }}
    >
      {images.map((image, index) => (index === 0 || index === desired || ready.has(index)) && !failed.has(index) && <img
        key={image.url}
        ref={element => {
          if (!element?.complete || ready.has(index) || failed.has(index)) return;
          if (element.naturalWidth > 0) void loaded(element, index);
          else setFailed(previous => previous.has(index) ? previous : new Set(previous).add(index));
        }}
        className={`home-product-photo${index === displayed && hasDisplayed ? " is-visible" : ""}`}
        src={image.url}
        alt={index === displayed ? image.alt || product.name : ""}
        aria-hidden={index !== displayed}
        loading="lazy"
        decoding="async"
        onLoad={event => { void loaded(event.currentTarget, index); }}
        onError={() => setFailed(previous => new Set(previous).add(index))}
      />)}
      {!hasDisplayed && <span className="home-product-photo-placeholder" aria-hidden="true">
        {images.length === 0 || desired < 0 ? <><ImageOff /><span>Image unavailable</span></> : product.glyph}
      </span>}
    </Link>
    {images.length > 1 && <div className="home-product-gallery-dots" role="group" aria-label={`Photos of ${product.name}`}>
      {images.map((image, index) => <button key={image.url} type="button" aria-label={`Show photo ${index + 1} of ${images.length} for ${product.name}`} aria-pressed={displayed === index && hasDisplayed} disabled={failed.has(index)} onClick={() => choose(index)}><span /></button>)}
    </div>}
    {failed.has(requested) && <span className="sr-only" role="status">That photo is unavailable.</span>}
  </div>;
}
