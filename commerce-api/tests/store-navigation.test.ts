import { JSDOM } from "jsdom";
import { act, createElement, useState } from "react";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const source = "../../src/components/store/useStoreNavigation.ts";
let dom: JSDOM, host: HTMLDivElement, root: Root | undefined;
let media: { matches: boolean; addEventListener: (name: string, callback: () => void) => void; removeEventListener: (name: string, callback: () => void) => void; change: (value: boolean) => void };
beforeEach(() => {
  dom = new JSDOM("<!doctype html><body></body>", { pretendToBeVisual: true });
  for (const name of ["window", "document", "navigator", "HTMLElement", "Element", "Node", "KeyboardEvent"] as const) vi.stubGlobal(name, name === "window" ? dom.window : (dom.window as unknown as Record<string, unknown>)[name]);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const listeners = new Set<() => void>();
  media = { matches: true, addEventListener: (_name, callback) => { listeners.add(callback); }, removeEventListener: (_name, callback) => { listeners.delete(callback); }, change: value => { media.matches = value; listeners.forEach(callback => callback()); } };
  Object.defineProperty(window, "matchMedia", { value: () => media });
  host = document.createElement("div"); document.body.append(host);
});
afterEach(async () => { if (root) await act(async () => { root!.unmount(); }); root = undefined; dom.window.close(); vi.unstubAllGlobals(); });
async function mount() {
  const { useStoreNavigation } = await import(source);
  function NavigationFixture() {
    const [open, setOpen] = useState(false);
    const navigation = useStoreNavigation(open, () => setOpen(false));
    return createElement("div", {}, createElement("header", {}, createElement("a", { href: "/", className: "brand" }, "pikaanghana"), createElement("button", { ref: navigation.triggerRef, onClick: () => setOpen(value => !value), "aria-expanded": open }, "Menu")),
      open && createElement("div", { ref: navigation.panelRef, role: "dialog", "aria-modal": false }, createElement("a", { href: "/shop" }, "Shop"), createElement("a", { href: "/account" }, "Account")), createElement("button", { className: "background" }, "Page control"));
  }
  const { createRoot } = await import("react-dom/client"); root = createRoot(host);
  await act(async () => { root!.render(createElement(NavigationFixture)); });
}
async function open() { await act(async () => { const trigger = host.querySelector<HTMLButtonElement>("header button")!; trigger.focus(); trigger.click(); }); }

describe("storefront navigation disclosure", () => {
  it("moves focus to menu links, then restores the trigger on Escape", async () => {
    await mount(); await open();
    expect(host.querySelector('[role="dialog"]')!.contains(document.activeElement)).toBe(true);
    expect(document.body.classList.contains("mobile-overlay-open")).toBe(true);
    await act(async () => { document.activeElement!.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    expect(host.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(host.querySelector("header button"));
    expect(document.body.classList.contains("mobile-overlay-open")).toBe(false);
  });
  it("closes and releases scrolling when changing to desktop width", async () => {
    await mount(); await open(); await act(async () => { media.change(false); });
    expect(host.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(host.querySelector("a.brand"));
    expect(document.body.classList.contains("mobile-overlay-open")).toBe(false);
  });
  it("closes when focus leaves without pulling focus away from the chosen page control", async () => {
    await mount(); await open(); await act(async () => { host.querySelector<HTMLButtonElement>(".background")!.focus(); });
    expect(host.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(host.querySelector(".background"));
  });
  it("does not open a hidden mobile menu at desktop width", async () => {
    media.matches = false; await mount(); await open();
    expect(host.querySelector('[role="dialog"]')).toBeNull();
    expect(document.body.classList.contains("mobile-overlay-open")).toBe(false);
  });
});
