import { useEffect, useRef } from "react";

/** Header navigation is a nonmodal disclosure: focus starts inside it and
 * moving to another page control closes it without stealing that focus. */
export function useStoreNavigation(open: boolean, onClose: () => void) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const trigger = triggerRef.current;
    const panel = panelRef.current;
    const mobile = window.matchMedia("(max-width: 800px)");
    if (!mobile.matches) { closeRef.current(); return; }
    let restoreFocus = true;
    const close = (restore: boolean) => { restoreFocus = restore; closeRef.current(); };
    const keydown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault(); close(true);
    };
    const focusin = (event: FocusEvent) => {
      const target = event.target;
      if (!(target instanceof Node) || panel?.contains(target) || trigger?.contains(target)) return;
      close(target instanceof Element && target.classList.contains("mobile-menu-backdrop"));
    };
    const resize = () => {
      if (mobile.matches) return;
      restoreFocus = false;
      if (panel?.contains(document.activeElement)) trigger?.closest("header")?.querySelector<HTMLAnchorElement>("a.brand")?.focus();
      closeRef.current();
    };
    document.body.classList.add("mobile-overlay-open");
    panel?.querySelector<HTMLElement>("a[href], button:not([disabled]), summary")?.focus({ preventScroll: true });
    document.addEventListener("keydown", keydown);
    document.addEventListener("focusin", focusin);
    mobile.addEventListener("change", resize);
    return () => {
      document.body.classList.remove("mobile-overlay-open");
      document.removeEventListener("keydown", keydown);
      document.removeEventListener("focusin", focusin);
      mobile.removeEventListener("change", resize);
      if (restoreFocus && trigger?.isConnected) trigger.focus({ preventScroll: true });
    };
  }, [open]);

  return { triggerRef, panelRef };
}
