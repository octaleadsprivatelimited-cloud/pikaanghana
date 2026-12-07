import { useCallback, useEffect, useId, useRef, useState, type PointerEvent, type KeyboardEvent } from "react";
import { ImageOff, ZoomIn, ZoomOut } from "lucide-react";

export function ProductImageZoom({ src, alt }: { src: string; alt: string }) {
  const frame = useRef<HTMLDivElement>(null);
  const image = useRef<HTMLImageElement>(null);
  const hover = useRef<MediaQueryList | null>(null);
  const reducedMotion = useRef<MediaQueryList | null>(null);
  const animationFrame = useRef(0);
  const pointer = useRef({ x: 0, y: 0 });
  const pointerInside = useRef(false);
  const hoverDismissed = useRef(false);
  const origin = useRef({ x: 50, y: 50 });
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [zoomed, setZoomed] = useState(false);
  const instructions = useId();

  const reset = useCallback(() => {
    window.cancelAnimationFrame(animationFrame.current);
    animationFrame.current = 0;
    pointerInside.current = false;
    setZoomed(false);
  }, []);

  const setOrigin = (x: number, y: number) => {
    origin.current = { x: Math.max(0, Math.min(100, x)), y: Math.max(0, Math.min(100, y)) };
    frame.current?.style.setProperty("--product-zoom-x", `${origin.current.x}%`);
    frame.current?.style.setProperty("--product-zoom-y", `${origin.current.y}%`);
  };

  const followPointer = () => {
    animationFrame.current = 0;
    const box = frame.current?.getBoundingClientRect();
    if (!box?.width || !box.height) return;
    setOrigin((pointer.current.x - box.left) / box.width * 100, (pointer.current.y - box.top) / box.height * 100);
  };

  const canHover = (event: PointerEvent<HTMLDivElement>) => ready && hover.current?.matches && event.pointerType !== "touch";

  useEffect(() => {
    hover.current = window.matchMedia("(hover: hover) and (pointer: fine)");
    reducedMotion.current = window.matchMedia("(prefers-reduced-motion: reduce)");
    const loadedImage = image.current;
    if (loadedImage?.complete) {
      setReady(loadedImage.naturalWidth > 0);
      setFailed(loadedImage.naturalWidth === 0);
    }
    hover.current.addEventListener("change", reset);
    reducedMotion.current.addEventListener("change", reset);
    window.addEventListener("blur", reset);
    window.addEventListener("resize", reset);
    return () => {
      window.cancelAnimationFrame(animationFrame.current);
      hover.current?.removeEventListener("change", reset);
      reducedMotion.current?.removeEventListener("change", reset);
      window.removeEventListener("blur", reset);
      window.removeEventListener("resize", reset);
    };
  }, [reset]);

  const panWithKeyboard = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      reset();
      hoverDismissed.current = true;
      return;
    }
    if (!zoomed) return;
    const step = { ArrowLeft: [-10, 0], ArrowRight: [10, 0], ArrowUp: [0, -10], ArrowDown: [0, 10] }[event.key];
    if (!step) return;
    event.preventDefault();
    setOrigin(origin.current.x + step[0], origin.current.y + step[1]);
  };

  return <div
    ref={frame}
    className="detail-art main product-image-zoom"
    data-zoomed={zoomed}
    data-image-ready={ready && !failed}
    onPointerEnter={event => {
      pointerInside.current = event.pointerType !== "touch";
      hoverDismissed.current = false;
      pointer.current = { x: event.clientX, y: event.clientY };
      if (!canHover(event)) return;
      if (reducedMotion.current?.matches) setOrigin(50, 50);
      else followPointer();
      setZoomed(true);
    }}
    onPointerMove={event => {
      if (event.pointerType === "touch") return;
      pointerInside.current = true;
      pointer.current = { x: event.clientX, y: event.clientY };
      if (!canHover(event) || hoverDismissed.current) return;
      if (!zoomed) setZoomed(true);
      if (reducedMotion.current?.matches) { setOrigin(50, 50); return; }
      if (!animationFrame.current) animationFrame.current = window.requestAnimationFrame(followPointer);
    }}
    onPointerLeave={event => { hoverDismissed.current = false; if (event.pointerType !== "touch") reset(); }}
    onPointerCancel={reset}
  >
    {failed ? <div className="product-image-unavailable" role="img" aria-label={alt}><ImageOff aria-hidden="true" /><span>Image currently unavailable.</span></div> : <img
      ref={image}
      src={src}
      alt={alt}
      fetchPriority="high"
      onLoad={event => {
        const loaded = event.currentTarget.naturalWidth > 0;
        setReady(loaded);
        if (loaded && pointerInside.current && hover.current?.matches && !hoverDismissed.current) {
          if (reducedMotion.current?.matches) setOrigin(50, 50); else followPointer();
          setZoomed(true);
        }
      }}
      onError={() => { setReady(false); setFailed(true); reset(); }}
    />}
    {!failed && <button
      type="button"
      className="product-image-zoom-toggle"
      aria-label={zoomed ? "Zoom out of product image" : "Zoom into product image"}
      aria-pressed={zoomed}
      aria-describedby={instructions}
      disabled={!ready}
      onClick={() => {
        if (zoomed) { reset(); hoverDismissed.current = true; }
        else { hoverDismissed.current = false; setOrigin(50, 50); setZoomed(true); }
      }}
      onKeyDown={panWithKeyboard}
      onBlur={event => { if (!frame.current?.contains(event.relatedTarget)) { reset(); hoverDismissed.current = true; } }}
    >
      {zoomed ? <ZoomOut aria-hidden="true" /> : <ZoomIn aria-hidden="true" />}
      <span>{zoomed ? "Zoom out" : "Zoom in"}</span>
    </button>}
    <span className="sr-only" id={instructions}>Activate to toggle image zoom. While zoomed, use arrow keys to pan and Escape to zoom out.</span>
  </div>;
}
