import { getApps, initializeApp } from "firebase-admin/app";
import { getAuth, type DecodedIdToken } from "firebase-admin/auth";
import { AppError } from "./errors.js";

export type GoogleClaims = { sub: string; email: string; email_verified: boolean; name?: string; picture?: string; aud: string | string[]; iss: string; exp: number; iat?: number; auth_time?: number };
type Verify = (token: string, projectId: string) => Promise<DecodedIdToken>;
const verifyWithAdmin: Verify = async (token, projectId) => {
  const name = `commerce-auth-${projectId}`;
  const app = getApps().find(app => app.name === name) || initializeApp({ projectId }, name);
  return getAuth(app).verifyIdToken(token);
};
export function createFirebaseGoogleVerifier(verify: Verify = verifyWithAdmin) {
  return async (token: string, projectId: string): Promise<GoogleClaims> => {
    if (!/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(projectId) || process.env.FIREBASE_AUTH_EMULATOR_HOST)
      throw new AppError(503, "GOOGLE_AUTH_NOT_CONFIGURED", "Firebase Google sign-in is not configured securely");
    try {
      const claims = await verify(token, projectId);
      const identities = claims.firebase?.identities?.["google.com"];
      const subject = Array.isArray(identities) && identities.length === 1 ? identities[0] : undefined;
      const now = Math.floor(Date.now() / 1000);
      if (claims.aud !== projectId || claims.iss !== `https://securetoken.google.com/${projectId}` ||
          claims.firebase?.sign_in_provider !== "google.com" || claims.email_verified !== true ||
          typeof subject !== "string" || !subject.trim() || typeof claims.email !== "string" || !claims.email.trim() ||
          !Number.isFinite(claims.auth_time) || claims.auth_time < now - 300 || claims.auth_time > now + 30)
        throw new Error("Invalid Firebase Google identity");
      return { sub: subject.trim(), email: claims.email.trim().toLowerCase(), email_verified: true,
        name: claims.name, picture: claims.picture, aud: projectId, iss: claims.iss, exp: claims.exp, iat: claims.iat, auth_time: claims.auth_time };
    } catch {
      throw new AppError(401, "INVALID_GOOGLE_TOKEN", "Firebase Google credential could not be verified");
    }
  };
}
export const verifyFirebaseGoogleToken = createFirebaseGoogleVerifier();

export type SocialProvider = "apple" | "microsoft" | "facebook";
export function createFirebaseSocialVerifier(provider: SocialProvider, verify: Verify = verifyWithAdmin) {
  const key = provider.toUpperCase();
  const providerId = provider + ".com";
  return async (token: string, projectId: string) => {
    if (!/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(projectId) || process.env.FIREBASE_AUTH_EMULATOR_HOST)
      throw new AppError(503, `${key}_AUTH_NOT_CONFIGURED`, "Social sign-in is unavailable.");
    try {
      const claims = await verify(token, projectId);
      const identities = claims.firebase?.identities?.[providerId];
      const now = Math.floor(Date.now() / 1000);
      if (claims.aud !== projectId || claims.iss !== `https://securetoken.google.com/${projectId}` ||
          claims.firebase?.sign_in_provider !== providerId || claims.email_verified !== true ||
          !Array.isArray(identities) || identities.length !== 1 || typeof identities[0] !== "string" || !/^[A-Za-z0-9._-]{1,128}$/.test(identities[0]) ||
          typeof claims.email !== "string" || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(claims.email) || claims.email.length > 254 ||
          !Number.isFinite(claims.exp) || claims.exp <= now || !Number.isFinite(claims.auth_time) || claims.auth_time < now - 300 || claims.auth_time > now + 30)
        throw new Error("Invalid Firebase Social identity");
      return { subject: identities[0], email: claims.email.toLowerCase(), name: claims.name, audience: projectId, authTime: claims.auth_time };
    } catch {
      throw new AppError(401, `INVALID_${key}_TOKEN`, "Social credential expired or could not be verified.");
    }
  };
}
export const createFirebaseAppleVerifier = (verify?: Verify) => createFirebaseSocialVerifier("apple", verify);
export const verifyFirebaseAppleToken = createFirebaseAppleVerifier();

export type PhoneClaims = {
  sub: string;
  phone: string;
  aud: string;
  iss: string;
  exp: number;
  auth_time: number;
};

/** SMS challenges are issued and consumed by Firebase; this accepts only a
 * freshly verified Firebase Phone credential, never a client supplied OTP. */
export function createFirebasePhoneVerifier(verify: Verify = verifyWithAdmin) {
  return async (token: string, projectId: string): Promise<PhoneClaims> => {
    if (!/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(projectId) || process.env.FIREBASE_AUTH_EMULATOR_HOST)
      throw new AppError(503, "MOBILE_OTP_NOT_CONFIGURED", "Mobile sign-in is not configured securely");
    try {
      const claims = await verify(token, projectId);
      const now = Math.floor(Date.now() / 1000);
      const phone = claims.phone_number;
      const identities = claims.firebase?.identities?.phone;
      if (claims.aud !== projectId || claims.iss !== `https://securetoken.google.com/${projectId}` ||
          claims.firebase?.sign_in_provider !== "phone" ||
          typeof claims.sub !== "string" || !/^[^\s]{1,128}$/.test(claims.sub) || claims.uid !== claims.sub ||
          typeof phone !== "string" || !/^\+91[6-9]\d{9}$/.test(phone) ||
          !Array.isArray(identities) || identities.length !== 1 || identities[0] !== phone ||
          !Number.isFinite(claims.exp) || claims.exp <= now || !Number.isFinite(claims.iat) || claims.iat > now + 30 ||
          !Number.isFinite(claims.auth_time) || claims.auth_time < now - 300 || claims.auth_time > now + 30)
        throw new Error("Invalid Firebase Phone identity");
      return { sub: claims.sub, phone, aud: projectId, iss: claims.iss, exp: claims.exp, auth_time: claims.auth_time };
    } catch {
      throw new AppError(401, "INVALID_MOBILE_TOKEN", "Mobile verification expired or could not be verified. Request a new code.");
    }
  };
}

export const verifyFirebasePhoneToken = createFirebasePhoneVerifier();
