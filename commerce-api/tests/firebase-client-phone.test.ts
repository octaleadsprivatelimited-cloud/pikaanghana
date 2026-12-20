import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const source = "../../src/lib/firebase-auth.ts";
const apiSource = "../../src/lib/commerce-api.ts";
let providers: Record<string, unknown>;
let sdk: { initialize: ReturnType<typeof vi.fn>; popup: ReturnType<typeof vi.fn>; send: ReturnType<typeof vi.fn>; clear: ReturnType<typeof vi.fn>; confirm: ReturnType<typeof vi.fn>; token: ReturnType<typeof vi.fn> };
beforeEach(() => {
  vi.resetModules();
  providers = { google: { enabled: true }, mobileOtp: { enabled: true }, firebase: { enabled: true, projectId: "pikaanghana-test", apiKey: "fixture-public-key", authDomain: "pikaanghana-test.firebaseapp.com" } };
  const app = { options: (providers.firebase as Record<string, unknown>) };
  sdk = { initialize: vi.fn(() => app), popup: vi.fn(), send: vi.fn(), clear: vi.fn(), confirm: vi.fn(), token: vi.fn(async () => "verified-provider-token") };
  sdk.confirm.mockResolvedValue({ user: { getIdToken: sdk.token } });
  sdk.send.mockResolvedValue({ confirm: sdk.confirm });
  vi.doMock(apiSource, () => ({ commerceApi: vi.fn(async () => providers) }));
  vi.doMock("firebase/app", () => ({ getApps: () => [], initializeApp: sdk.initialize }));
  vi.doMock("firebase/auth", () => ({ getAuth: () => ({ app }), inMemoryPersistence: {}, setPersistence: vi.fn(async () => {}), signOut: vi.fn(), signInWithPopup: sdk.popup, signInWithPhoneNumber: sdk.send,
    GoogleAuthProvider: class { setCustomParameters() {} }, RecaptchaVerifier: class { clear = sdk.clear; } }));
});
afterEach(() => { for (const path of [apiSource, "firebase/app", "firebase/auth"]) vi.doUnmock(path); });

describe("provider-ready browser authentication", () => {
  it("does not initialize or contact Firebase for disabled sign-in methods", async () => {
    providers = { google: { enabled: false }, mobileOtp: { enabled: false }, firebase: { enabled: false } };
    const auth = await import(source);
    await expect(auth.prepareFirebaseAuth()).rejects.toThrow("not available yet");
    await expect(auth.prepareFirebaseAuth("mobile")).rejects.toThrow("not available yet");
    expect(sdk.initialize).not.toHaveBeenCalled(); expect(sdk.send).not.toHaveBeenCalled(); expect(sdk.popup).not.toHaveBeenCalled();
  });
  it("requires an enabled Google method even when Firebase Phone is configured", async () => {
    (providers.google as { enabled: boolean }).enabled = false;
    const auth = await import(source);
    await auth.prepareFirebaseAuth("mobile");
    await expect(auth.firebaseGoogleCredential()).rejects.toThrow("still preparing");
    expect(sdk.popup).not.toHaveBeenCalled();
  });
  it("normalizes Indian numbers, rejects invalid input and creates a real provider challenge", async () => {
    const auth = await import(source);
    await expect(auth.firebaseMobileChallenge("123", {})).rejects.toThrow("valid 10-digit");
    expect(sdk.send).not.toHaveBeenCalled();
    const challenge = await auth.firebaseMobileChallenge("98765 43210", {});
    expect(sdk.send).toHaveBeenCalledWith(expect.anything(), "+919876543210", expect.anything());
    await expect(challenge.confirm("123")).rejects.toThrow("six-digit");
    expect(sdk.confirm).not.toHaveBeenCalled();
    expect(await challenge.confirm("123456")).toBe("verified-provider-token");
    expect(sdk.confirm).toHaveBeenCalledWith("123456"); expect(sdk.clear).toHaveBeenCalledTimes(1);
  });
  it("retains a verified provider identity for retrying the store exchange without consuming another SMS code", async () => {
    const auth = await import(source), challenge = await auth.firebaseMobileChallenge("9876543210", {});
    await challenge.confirm("123456"); await challenge.confirm("123456");
    expect(sdk.confirm).toHaveBeenCalledTimes(1); expect(sdk.token).toHaveBeenCalledTimes(2);
    challenge.clear(); expect(sdk.clear).toHaveBeenCalledTimes(1);
  });
  it("clears reCAPTCHA on provider failure and preserves accurate wrong/expired-code messages", async () => {
    sdk.send.mockRejectedValueOnce({ code: "auth/too-many-requests" });
    const auth = await import(source);
    await expect(auth.firebaseMobileChallenge("9876543210", {})).rejects.toMatchObject({ code: "auth/too-many-requests" });
    expect(sdk.clear).toHaveBeenCalledTimes(1);
    expect(auth.mobileAuthMessage({ code: "auth/invalid-verification-code" })).toContain("not correct");
    expect(auth.mobileAuthMessage({ code: "auth/code-expired" })).toContain("expired");
  });
});
