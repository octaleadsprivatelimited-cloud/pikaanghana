import { JSDOM } from "jsdom";
import { act, createElement, type ReactNode } from "react";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mobileSource = "../../src/components/store/MobileCredentialForm.tsx";
const emailSource = "../../src/components/portal/AdminEmailTemplatesWorkspace.tsx";
const profileSource = "../../src/components/portal/CustomerPortal.tsx";
const firebaseSource = "../../src/lib/firebase-auth.ts";
const apiSource = "../../src/lib/commerce-api.ts";
let dom: JSDOM, host: HTMLDivElement, root: Root | undefined;
let prepare: ReturnType<typeof vi.fn>, send: ReturnType<typeof vi.fn>, confirm: ReturnType<typeof vi.fn>, clear: ReturnType<typeof vi.fn>;
beforeEach(() => {
  vi.resetModules(); dom = new JSDOM("<!doctype html><body></body>", { url: "https://pikaanghana.example", pretendToBeVisual: true });
  for (const name of ["window", "document", "navigator", "HTMLElement", "HTMLInputElement", "Event", "Node"] as const) vi.stubGlobal(name, name === "window" ? dom.window : (dom.window as unknown as Record<string, unknown>)[name]);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  prepare = vi.fn(async () => ({})); confirm = vi.fn(async () => "verified-fixture-token"); clear = vi.fn(); send = vi.fn(async () => ({ confirm, clear }));
  vi.doMock(firebaseSource, () => ({ prepareFirebaseAuth: prepare, firebaseGoogleCredential: vi.fn(async () => "verified-google-fixture"), firebaseAuthMessage: (reason: unknown) => reason instanceof Error ? reason.message : "Verification failed", signOutFirebase: vi.fn(), firebaseMobileChallenge: send, mobileAuthMessage: (reason: unknown) => reason instanceof Error ? reason.message : "Verification failed", normalizeSignInMobile: (value: string) => { if (!/^(?:\+91)?[6-9]\d{9}$/.test(value)) throw new Error("Enter a valid mobile number"); return value.startsWith("+") ? value : `+91${value}`; } }));
  vi.doMock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
  vi.doMock("@tanstack/react-router", () => ({ Link: (props: { children: ReactNode; to: string }) => createElement("a", { href: props.to }, props.children) }));
  host = document.createElement("div"); document.body.append(host);
});
afterEach(async () => { if (root) await act(async () => { root!.unmount(); }); root = undefined; for (const path of [firebaseSource, apiSource, "@tanstack/react-router", "sonner"]) vi.doUnmock(path); dom.window.close(); vi.unstubAllGlobals(); });
async function mount(path: string, name: string, props: Record<string, unknown> = {}) { const module = await import(path), { createRoot } = await import("react-dom/client"); root = createRoot(host); await act(async () => { root!.render(createElement(module[name], props)); }); }
async function value(selector: string, text: string) { const input = host.querySelector<HTMLInputElement>(selector)!; await act(async () => { Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value")!.set!.call(input, text); input.dispatchEvent(new dom.window.Event("input", { bubbles: true })); }); }
async function click(selector: string) { await act(async () => { host.querySelector<HTMLButtonElement>(selector)!.click(); }); }

describe("prepared authentication and email UI", () => {
  it("shows the remaining cooldown after changing the requested number instead of a silently inactive submit", async () => {
    await mount(mobileSource, "MobileCredentialForm", { onCredential: vi.fn() });
    await value('input[type="tel"]', "9876543210"); await click('button[type="submit"]');
    await click('.mobile-auth-actions button:last-child');
    const submit = host.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    expect(submit.disabled).toBe(true);
    expect(submit.textContent).toMatch(/\d+s/);
    expect(send).toHaveBeenCalledTimes(1);
  });
  it("requires DELETE confirmation and connected phone proof for a phone-only account", async () => {
    const writes: Array<{ path: string; body: unknown }> = [];
    const api = vi.fn(async (path: string, init: RequestInit = {}) => {
      if (init.method === "DELETE") { writes.push({ path, body: JSON.parse(String(init.body)) }); return { deleted: true, retainedOrders: 0 }; }
      return { google: { enabled: false, linked: false }, mobileOtp: { enabled: true, linked: true, mobile: "+919876543210" } };
    });
    vi.doMock(apiSource, () => ({ commerceApi: api, CommerceApiError: class extends Error {}, sessionExpiredEvent: "session-expired", clearAccessToken: vi.fn(), commerceDownload: vi.fn() }));
    await mount(profileSource, "ProfileSettings");
    expect(host.querySelector<HTMLFieldSetElement>(".account-delete-mobile fieldset")!.disabled).toBe(true);
    await value('input[autocomplete="off"]', "DELETE");
    await click('.account-delete-mobile button[type="submit"]');
    expect(send).toHaveBeenCalledWith("+919876543210", expect.anything());
    await value('input[autocomplete="one-time-code"]', "123456"); await click('.account-delete-mobile button[type="submit"]');
    expect(writes).toEqual([{ path: "/api/v1/account", body: { confirmation: "DELETE", mobileCredential: "verified-fixture-token" } }]);
  });

  it("shows email instructions and hides provider linking in customer settings", async () => {
    const api = vi.fn(async () => ({ google: { enabled: true, linked: false }, mobileOtp: { enabled: true, linked: false } }));
    vi.doMock(apiSource, () => ({ commerceApi: api, CommerceApiError: class extends Error {}, sessionExpiredEvent: "session-expired", clearAccessToken: vi.fn(), commerceDownload: vi.fn() }));
    await mount(profileSource, "ProfileSettings");
    expect(host.querySelector(".account-security")?.textContent).toContain("Email sign-in");
    expect(host.textContent).not.toMatch(/Connect mobile sign-in|Connect Google sign-in/);
    expect(send).not.toHaveBeenCalled();
  });

  it("submits the checkout email and code and starts the resend countdown", async () => {
    vi.stubGlobal("FormData", dom.window.FormData);
    const session = { user: { role: "CUSTOMER" }, accessToken: "fixture" };
    const api = vi.fn().mockResolvedValueOnce({ accepted: true }).mockResolvedValueOnce(session);
    vi.doMock(apiSource, () => ({ commerceApi: api }));
    const onSignedIn = vi.fn();
    await mount("../../src/components/store/EmailLogin.tsx", "EmailLogin", { onSignedIn });
    const email = "shopper@example.test";
    await value('[name=email]', email);
    await click('button[type=submit]');
    expect(host.querySelector<HTMLButtonElement>('[name=resend]')?.disabled).toBe(true);
    await value('[name=code]', "012345");
    await click('button[type=submit]');
    expect(api.mock.calls.map(([path, init]) => [path, JSON.parse(init.body)])).toEqual([
      ["/api/v1/auth/email/request", { email, purpose: "LOGIN" }],
      ["/api/v1/auth/email/verify", { email, purpose: "LOGIN", code: "012345" }],
    ]);
    expect(onSignedIn).toHaveBeenCalledWith(session);
  });

  it("leaves mobile verification disabled when configuration is unavailable", async () => {
    prepare.mockRejectedValue(new Error("Mobile sign-in is not available yet."));
    await mount(mobileSource, "MobileCredentialForm", { onCredential: vi.fn() });
    expect(host.textContent).toContain("not available yet"); expect(host.querySelector<HTMLFieldSetElement>("fieldset")!.disabled).toBe(true);
    expect(send).not.toHaveBeenCalled();
  });
  it("exchanges only the provider credential after a code is verified and prevents immediate resend", async () => {
    const exchange = vi.fn(async () => {});
    await mount(mobileSource, "MobileCredentialForm", { onCredential: exchange });
    await value('input[type="tel"]', "9876543210"); await click('button[type="submit"]');
    expect(send).toHaveBeenCalledWith("+919876543210", expect.anything()); expect(exchange).not.toHaveBeenCalled();
    expect(host.querySelector<HTMLButtonElement>(".mobile-auth-actions button")!.disabled).toBe(true);
    await value('input[autocomplete="one-time-code"]', "123456"); await click('button[type="submit"]');
    expect(confirm).toHaveBeenCalledWith("123456"); expect(exchange).toHaveBeenCalledWith("verified-fixture-token");
    expect(host.textContent).toContain("verification completed");
  });
  it("keeps the entered code and verified challenge available after a temporary exchange failure", async () => {
    const exchange = vi.fn().mockRejectedValueOnce(new Error("Connection interrupted")).mockResolvedValueOnce(undefined);
    await mount(mobileSource, "MobileCredentialForm", { onCredential: exchange, lockedMobile: "+919876543210" });
    await click('button[type="submit"]'); await value('input[autocomplete="one-time-code"]', "123456"); await click('button[type="submit"]');
    expect(host.querySelector('[role="alert"]')!.textContent).toBe("Connection interrupted");
    await click('button[type="submit"]'); expect(exchange).toHaveBeenCalledTimes(2); expect(send).toHaveBeenCalledTimes(1);
  });
  it("locks a challenge's number until the customer explicitly changes it", async () => {
    await mount(mobileSource, "MobileCredentialForm", { onCredential: vi.fn() });
    await value('input[type="tel"]', "9876543210"); await click('button[type="submit"]');
    expect(host.querySelector<HTMLInputElement>('input[type="tel"]')!.readOnly).toBe(true);
    await click('.mobile-auth-actions button:last-child');
    expect(clear).toHaveBeenCalled(); expect(host.querySelector<HTMLInputElement>('input[type="tel"]')!.readOnly).toBe(false);
  });
  it("renders sample email previews in a script-disabled frame and never invokes a send endpoint", async () => {
    const api = vi.fn(async () => ({ items: [{ id: "account.registered", label: "Welcome", requiredFields: ["name"], subject: "Welcome to pikaanghana", html: "<h1>Welcome</h1>", text: "Welcome, customer" }] }));
    vi.doMock(apiSource, () => ({ commerceApi: api }));
    await mount(emailSource, "AdminEmailTemplatesWorkspace");
    expect(host.querySelector("iframe")!.getAttribute("sandbox")).toBe("");
    expect(host.querySelector("iframe")!.getAttribute("referrerpolicy")).toBe("no-referrer");
    expect(host.textContent).toContain("Previewing never sends an email");
    await click('.email-template-controls button'); expect(host.querySelector("pre")!.textContent).toBe("Welcome, customer");
    expect(api).toHaveBeenCalledTimes(1); expect(api).toHaveBeenCalledWith("/api/v1/admin/email/templates");
  });
});
