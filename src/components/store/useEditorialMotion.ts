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
    let geometry: { x: number; y: number; endX: number; endY: number; scale: number; start: number; end: number } | null = null;
    let position = window.scrollY;
    let lastTime = 0;
    const setFlag = (name: string, value: boolean) => {
      if (root.dataset[name] !== String(value)) root.dataset[name] = String(value);
    };

    // Smooth only the lettering. Wheel, touch, keyboard and scroll restoration stay native.
    const draw = (time: number) => {
      frame = 0;
      const y = Math.max(0, window.scrollY);
      if (!geometry || !overlay) {
        setFlag("headerSurface", y > 48);
        return;
      }
      const { x, y: top, endX, endY, scale, start, end } = geometry;
      const goal = Math.max(start, Math.min(end, y));
      const elapsed = Math.min(48, time - lastTime || 16);
      lastTime = time;
      position += (goal - position) * (1 - Math.exp(-elapsed / 62));
      if (Math.abs(goal - position) < .35 || y > end + 160) position = goal;
      else frame = requestAnimationFrame(draw);
      const t = Math.min(1, Math.max(0, (position - start) / (end - start)));
      const eased = t * t * (3 - 2 * t);
      setFlag("headerSurface", t > .82);
      setFlag("wordmarkDocked", t === 1);
      if (t === 1) return;
      const size = 1 + (scale - 1) * eased;
      const left = x + (endX - x) * eased;
      // Keep large letters below the navigation until they fit the centre gap.
      const yOffset = top + (endY - top) * eased * eased;
      overlay.style.transform = `translate3d(${left}px, ${yOffset}px, 0) scale(${size})`;
    };
    const schedule = () => {
      if (geometry && position === geometry.end && window.scrollY >= geometry.end) return;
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
        schedule();
        return;
      }
      const sourceBox = source.getBoundingClientRect();
      const targetBox = target.getBoundingClientRect();
      const headerBox = header.getBoundingClientRect();
      if (!sourceBox.width || !targetBox.width) return;
      const typography = getComputedStyle(source);
      overlay.style.fontFamily = typography.fontFamily;
      overlay.style.fontWeight = typography.fontWeight;
      overlay.style.fontSize = typography.fontSize;
      overlay.style.lineHeight = typography.lineHeight;
      overlay.style.letterSpacing = typography.letterSpacing;
      const height = masthead.parentElement?.offsetHeight ?? window.innerHeight;
      const start = Math.min(180, height * .2);
      const end = Math.min(520, height * .57);
      geometry = {
        x: sourceBox.left,
        y: sourceBox.top + window.scrollY,
        endX: targetBox.left,
        endY: targetBox.top - headerBox.top,
        scale: targetBox.width / sourceBox.width,
        start, end,
      };
      position = Math.max(start, Math.min(end, window.scrollY));
      cancelAnimationFrame(frame);
      draw(performance.now());
      root.dataset.wordmarkMotion = "true";
    };

    measure();
    void document.fonts.ready.then(() => { if (active) measure(); });
    const resize = new ResizeObserver(measure);
    const measuredElements = [root, source, target, masthead?.parentElement, header, root.querySelector(".home-header .brand"), root.querySelector(".announcement"), ...root.querySelectorAll(".home-header .brand img")];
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
        if (entry.boundingClientRect.top < 0 || reducedMotion.matches || entry.target.matches("[data-theme-code-reveal='none'] .store-theme-block")) continue;
        const animation = entry.target.animate(
          [{ opacity: 0.45, transform: "translateY(16px)" }, { opacity: 1, transform: "translateY(0)" }],
          { duration: 540, easing: "cubic-bezier(.2,.65,.3,1)" },
        );
        animations.add(animation);
        void animation.finished.then(() => animations.delete(animation), () => animations.delete(animation));
      }
    }, { threshold: 0, rootMargin: "0px 0px 32px" });
    root.querySelectorAll("[data-reveal], .home-product-card").forEach(element => reveal.observe(element));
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
