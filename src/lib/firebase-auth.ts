import { initializeApp, getApps } from "firebase/app";
import { FacebookAuthProvider, getAuth, GoogleAuthProvider, inMemoryPersistence, OAuthProvider, RecaptchaVerifier, setPersistence, signInWithPhoneNumber, signInWithPopup, signOut, type Auth, type User } from "firebase/auth";
import { commerceApi } from "./commerce-api";

let authPromise: Promise<Auth> | null = null;
let preparedAuth: Auth | null = null;
export const socialProviders = ["google", "apple", "microsoft", "facebook"] as const;
export type SocialProvider = typeof socialProviders[number];
let enabledProviders: SocialProvider[] = [];
let providerRequest: Promise<AuthProviders> | null = null;

export type AuthProviders = {
  google: { enabled: boolean };
  microsoft?: { enabled: boolean };
  facebook?: { enabled: boolean };
  apple?: { enabled: boolean };
  mobileOtp: { enabled: boolean; provider?: string; reason?: string | null };
  firebase: { enabled: boolean; apiKey: string; authDomain: string; projectId: string; appId?: string };
};

export function loadAuthProviders(): Promise<AuthProviders> {
  providerRequest ||= commerceApi<AuthProviders>("/api/v1/auth/providers").finally(() => { providerRequest = null; });
  return providerRequest;
}

export async function prepareFirebaseAuth(method: SocialProvider | "mobile" = "google"): Promise<Auth> {
  return prepareConfiguredAuth(method, await loadAuthProviders());
}

async function prepareConfiguredAuth(method: SocialProvider | "mobile", providers: AuthProviders) {
  const { firebase } = providers;
  enabledProviders = socialProviders.filter(key => providers[key]?.enabled === true);
  const enabled = method === "mobile" ? providers.mobileOtp?.enabled : enabledProviders.includes(method);
  if (!enabled || !firebase?.enabled || !firebase.apiKey || !firebase.authDomain || !firebase.projectId) {
    const label = method.charAt(0).toUpperCase() + method.slice(1);
    throw new Error(`${label} sign-in is not available yet. Please try again later.`);
  }
  if (!authPromise) {
    authPromise = Promise.resolve().then(async () => {
        const existing = getApps().find((candidate) => candidate.name === "pikaanghana-commerce-auth");
        if (existing && (existing.options.projectId !== firebase.projectId || existing.options.apiKey !== firebase.apiKey || existing.options.authDomain !== firebase.authDomain))
          throw new Error("Sign-in settings changed. Reload this page before signing in.");
        const app = existing ?? initializeApp({ apiKey: firebase.apiKey, authDomain: firebase.authDomain, projectId: firebase.projectId, appId: firebase.appId }, "pikaanghana-commerce-auth");
        const auth = getAuth(app);
        await setPersistence(auth, inMemoryPersistence);
        preparedAuth = auth;
        return auth;
      }).catch((error) => { authPromise = null; throw error; });
  }
  const auth = await authPromise;
  if (auth.app.options.projectId !== firebase.projectId || auth.app.options.apiKey !== firebase.apiKey || auth.app.options.authDomain !== firebase.authDomain)
    throw new Error("Sign-in settings changed. Reload this page before signing in.");
  return auth;
}

export async function firebaseAppleCredential() {
  if (!preparedAuth || !enabledProviders.includes("apple")) throw new Error("Apple sign-in is still preparing. Please try again.");
  const provider = new OAuthProvider("apple.com");
  provider.addScope("email");
  provider.addScope("name");
  const result = await signInWithPopup(preparedAuth, provider);
  return result.user.getIdToken(true);
}

export async function firebaseGoogleCredential() {
  // Buttons are enabled only after preparation, so the popup opens directly
  // from the click without waiting for network or persistence setup.
  if (!preparedAuth || !enabledProviders.includes("google")) throw new Error("Google sign-in is still preparing. Please try again.");
  const auth = preparedAuth;
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: "select_account" });
  const result = await signInWithPopup(auth, provider);
  return result.user.getIdToken(true);
}

export async function prepareSocialLogin() {
  const providers = await loadAuthProviders();
  const first = socialProviders.find(key => providers[key]?.enabled);
  if (!first) return [];
  await prepareConfiguredAuth(first, providers);
  return enabledProviders;
}

export async function socialCredential(method: SocialProvider) {
  if (method === "google") return firebaseGoogleCredential();
  if (method === "apple") return firebaseAppleCredential();
  if (!preparedAuth || !enabledProviders.includes(method)) throw new Error("Sign-in is unavailable.");
  const provider = method === "facebook" ? new FacebookAuthProvider() : new OAuthProvider("microsoft.com");
  provider.addScope("email");
  const result = await signInWithPopup(preparedAuth, provider);
  return result.user.getIdToken(true);
}

export function normalizeSignInMobile(value: string) {
  const cleaned = value.trim().replace(/[\s()-]/g, "");
  const mobile = /^\d{10}$/.test(cleaned) ? `+91${cleaned}` : cleaned;
  if (!/^\+91[6-9]\d{9}$/.test(mobile)) throw new Error("Enter a valid 10-digit Indian mobile number.");
  return mobile;
}

export type MobileAuthChallenge = { confirm: (code: string) => Promise<string>; clear: () => void };
export async function firebaseMobileChallenge(value: string, container: HTMLElement): Promise<MobileAuthChallenge> {
  const mobile = normalizeSignInMobile(value);
  const auth = await prepareFirebaseAuth("mobile");
  const verifier = new RecaptchaVerifier(auth, container, { size: "invisible" });
  let cleared = false;
  let verifiedUser: User | null = null;
  const clear = () => { if (!cleared) { cleared = true; verifier.clear(); } };
  try {
    const confirmation = await signInWithPhoneNumber(auth, mobile, verifier);
    return { clear, confirm: async code => {
      if (!/^\d{6}$/.test(code)) throw new Error("Enter the six-digit code from your SMS.");
      if (verifiedUser) return verifiedUser.getIdToken(true);
      const result = await confirmation.confirm(code);
      verifiedUser = result.user;
      const credential = await result.user.getIdToken(true);
      clear();
      return credential;
    } };
  } catch (error) { clear(); throw error; }
}

export function mobileAuthMessage(error: unknown) {
  const code = typeof error === "object" && error !== null && "code" in error ? String(error.code) : "";
  if (code === "auth/invalid-verification-code") return "That code is not correct. Check the SMS and try again.";
  if (["auth/code-expired", "auth/session-expired"].includes(code)) return "This code has expired. Request a new code.";
  if (["auth/too-many-requests", "auth/quota-exceeded", "RATE_LIMITED"].includes(code)) return "Too many attempts. Wait a while before requesting another code.";
  if (code === "auth/invalid-phone-number") return "Enter a valid 10-digit Indian mobile number.";
  if (["auth/captcha-check-failed", "auth/missing-app-credential", "auth/invalid-app-credential"].includes(code)) return "Security verification could not finish. Request a new code and try again.";
  if (code === "auth/network-request-failed") return "Check your connection and try again.";
  return error instanceof Error ? error.message : "Mobile verification could not be completed. Try again.";
}

export async function signOutFirebase() {
  if (!authPromise) return;
  const auth = await authPromise.catch(() => null);
  if (auth) await signOut(auth);
}

export function firebaseAuthMessage(error: unknown) {
  const code = typeof error === "object" && error !== null && "code" in error ? String(error.code) : "";
  if (code === "auth/popup-closed-by-user" || code === "auth/cancelled-popup-request") return "Google sign-in was cancelled. Try again when ready.";
  if (code === "auth/popup-blocked") return "Allow pop-ups for this site, then try Google sign-in again.";
  if (code === "auth/unauthorized-domain") return "Google sign-in is not enabled for this website address. Contact the administrator.";
  if (code === "auth/network-request-failed") return "Check your connection and try Google sign-in again.";
  return error instanceof Error ? error.message : "Google sign-in failed. Please try again.";
}
