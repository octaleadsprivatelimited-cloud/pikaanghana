import { useEffect, type RefObject } from "react";

/** Keep scrolling native: only the decorative wordmark moves, without React scroll renders. */
export function useEditorialMotion(rootRef: RefObject<HTMLDivElement | null>) {
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const desktopMotion = window.matchMedia("(min-width: 1001px) and (prefers-reduced-motion: no-preference)");
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const source = root.querySelector<HTMLElement>("[data-wordmark-source]");
    const target = root.querySelector<HTMLElement>(".home-header .brand span");
    const overlay = root.querySelector<HTMLElement>("[data-wordmark-overlay]");
    const masthead = root.querySelector<HTMLElement>(".hero-masthead");
    const header = root.querySelector<HTMLElement>(".home-header");
    let frame = 0;
    let active = true;
    let geometry: {
      left: number; top: number; scale: number; targetLeft: number;
      targetDocumentTop: number; targetInset: number; targetHeight: number; distance: number;
    } | null = null;

    const draw = () => {
      frame = 0;
      root.dataset.headerSurface = String(window.scrollY > 48);
      if (!geometry || !overlay || !desktopMotion.matches) return;
      const progress = Math.min(1, Math.max(0, window.scrollY / geometry.distance));
      // A gentle ease-out lets the name settle before the first collection enters view.
      const eased = 1 - Math.pow(1 - progress, 2);
      const targetTop = Math.max(geometry.targetInset, geometry.targetDocumentTop - window.scrollY);
      const left = geometry.left + (geometry.targetLeft - geometry.left) * eased;
      const top = geometry.top + (targetTop - geometry.top) * eased;
      const scale = geometry.scale + (1 - geometry.scale) * eased;
      overlay.style.transform = `translate3d(${left}px, ${top}px, 0) scale(${scale})`;
      // Blend away before the moving letters overlap the always-visible header name.
      const clearance = top - targetTop - geometry.targetHeight;
      overlay.style.opacity = String(Math.min(1, Math.max(0, clearance / 60)));
      root.dataset.wordmarkDocked = String(progress >= 1);
    };
    const schedule = () => {
      if (!frame) frame = window.requestAnimationFrame(draw);
    };
    const measure = () => {
      if (!active || !source || !target || !overlay || !masthead || !header) return;
      if (!desktopMotion.matches) {
        geometry = null;
        delete root.dataset.wordmarkMotion;
        delete root.dataset.wordmarkDocked;
        overlay.style.removeProperty("transform");
        overlay.style.removeProperty("opacity");
        draw();
        return;
      }
      const sourceBox = source.getBoundingClientRect();
      const targetBox = target.getBoundingClientRect();
      const headerBox = header.getBoundingClientRect();
      const announcement = root.querySelector<HTMLElement>(".announcement")?.getBoundingClientRect();
      if (!sourceBox.width || !targetBox.width) return;
      const typography = window.getComputedStyle(target);
      overlay.style.font = typography.font;
      overlay.style.letterSpacing = typography.letterSpacing;
      geometry = {
        left: sourceBox.left,
        top: sourceBox.top + window.scrollY,
        scale: sourceBox.width / targetBox.width,
        targetLeft: targetBox.left,
        targetDocumentTop: announcement
          ? announcement.top + window.scrollY + announcement.height + targetBox.top - headerBox.top
          : targetBox.top + window.scrollY,
        targetInset: targetBox.top - headerBox.top,
        targetHeight: targetBox.height,
        distance: Math.max(280, Math.min(440, masthead.offsetHeight + 120)),
      };
      draw();
      root.dataset.wordmarkMotion = "true";
    };

    measure();
    void document.fonts.ready.then(() => { if (active) measure(); });
    const resize = new ResizeObserver(measure);
    const measuredElements = [source, target, header, root.querySelector(".home-header .brand"), root.querySelector(".announcement"), ...root.querySelectorAll(".home-header .brand img")];
    measuredElements.forEach(element => { if (element) resize.observe(element); });
    // A custom logo may finish loading after a direct visit at a restored scroll position.
    header?.addEventListener("load", measure, true);
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", measure, { passive: true });
    desktopMotion.addEventListener("change", measure);

    const animations = new Set<Animation>();
    const reveal = new IntersectionObserver((entries, observer) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        observer.unobserve(entry.target);
        if (reducedMotion.matches || entry.target.matches("[data-theme-code-reveal='none'] .store-theme-block")) continue;
        const animation = entry.target.animate(
          [{ opacity: 0.25, transform: "translateY(26px)" }, { opacity: 1, transform: "translateY(0)" }],
          { duration: 700, easing: "cubic-bezier(.2,.65,.3,1)" },
        );
        animations.add(animation);
        void animation.finished.then(() => animations.delete(animation), () => animations.delete(animation));
      }
    }, { threshold: 0.08 });
    root.querySelectorAll("[data-reveal]").forEach(element => reveal.observe(element));
    const stopAnimations = () => { if (reducedMotion.matches) animations.forEach(animation => animation.cancel()); };
    reducedMotion.addEventListener("change", stopAnimations);

    return () => {
      active = false;
      window.cancelAnimationFrame(frame);
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", measure);
      header?.removeEventListener("load", measure, true);
      desktopMotion.removeEventListener("change", measure);
      reducedMotion.removeEventListener("change", stopAnimations);
      resize.disconnect();
      reveal.disconnect();
      animations.forEach(animation => animation.cancel());
      delete root.dataset.wordmarkMotion;
      delete root.dataset.wordmarkDocked;
      delete root.dataset.headerSurface;
    };
  }, [rootRef]);
}
