import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { X } from "lucide-react";

// Claim before mounting so two eligible offers cannot open in the same render.
let activeOffer: symbol | null = null;

function visitorIsBusy() {
  if (document.visibilityState === "hidden") return true;
  const active = document.activeElement;
  if (active instanceof HTMLElement && (active.isContentEditable || active.matches("input, textarea, select") || active.closest("form"))) return true;
  return [...document.querySelectorAll<HTMLElement>(
    '[role="dialog"], dialog[open], .cart-drawer, .search-float',
  )].some(element => element.getClientRects().length > 0 && getComputedStyle(element).visibility !== "hidden");
}

/** Offers wait for shopping controls and other dialogs, then use a real modal. */
export function OfferDialog({ open, onClose, onShown, headline, body, eyebrow, className, overlayClassName = "", style, children }: {
  open: boolean;
  onClose: () => void;
  onShown?: () => void;
  headline: string;
  body: string;
  eyebrow: string;
  className: string;
  overlayClassName?: string;
  style?: CSSProperties;
  children: ReactNode;
}) {
  const [available, setAvailable] = useState(false);
  const claim = useRef(Symbol("store-offer"));
  const returnFocus = useRef<HTMLElement | null>(null);
  const shown = useRef(false);
  useEffect(() => {
    if (!open) { setAvailable(false); return; }
    const identity = claim.current;
    let timer = 0;
    let stopped = false;
    let lastInteraction = 0;
    const attempt = () => {
      window.clearTimeout(timer);
      if (stopped) return;
      if ((!activeOffer || activeOffer === identity) && !visitorIsBusy() && Date.now() - lastInteraction >= 800) {
        activeOffer = identity;
        stopped = true;
        setAvailable(true);
      } else timer = window.setTimeout(attempt, 400);
    };
    const interacted = () => { lastInteraction = Date.now(); attempt(); };
    const observer = new MutationObserver(attempt);
    observer.observe(document.body, { childList: true, subtree: true });
    document.addEventListener("pointerdown", interacted, true);
    document.addEventListener("keydown", interacted, true);
    document.addEventListener("focusin", attempt);
    document.addEventListener("focusout", attempt);
    document.addEventListener("visibilitychange", attempt);
    attempt();
    return () => {
      stopped = true;
      if (activeOffer === identity) activeOffer = null;
      window.clearTimeout(timer);
      observer.disconnect();
      document.removeEventListener("pointerdown", interacted, true);
      document.removeEventListener("keydown", interacted, true);
      document.removeEventListener("focusin", attempt);
      document.removeEventListener("focusout", attempt);
      document.removeEventListener("visibilitychange", attempt);
    };
  }, [open]);
  useEffect(() => {
    if (open && available && !shown.current) {
      shown.current = true;
      onShown?.();
    }
  }, [open, available, onShown]);

  return <Dialog.Root open={open && available} onOpenChange={value => { if (!value) onClose(); }}>
    <Dialog.Portal>
      <Dialog.Overlay className={`promo-backdrop ${overlayClassName}`} />
      <Dialog.Content
        className={`store-offer-dialog ${className}`}
        data-store-offer-dialog="true"
        style={style}
        onOpenAutoFocus={() => { returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null; }}
        onCloseAutoFocus={event => {
          event.preventDefault();
          if (returnFocus.current?.isConnected) returnFocus.current.focus({ preventScroll: true });
        }}
      >
        <Dialog.Close type="button" className={className.includes("campaign-popup") ? "campaign-popup-close" : undefined} aria-label="Close offer"><X aria-hidden="true" /></Dialog.Close>
        <div>
          <small>{eyebrow}</small>
          <Dialog.Title asChild><h2>{headline}</h2></Dialog.Title>
          <Dialog.Description asChild><p>{body}</p></Dialog.Description>
          {children}
        </div>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
