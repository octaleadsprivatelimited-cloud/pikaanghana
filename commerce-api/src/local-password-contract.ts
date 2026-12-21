export const localPasswordPath = "/api/v1/auth/local-password";
export const localPasswordOwnerPath = "/api/v1/admin/local-password/outbox";
export const localPasswordMinimum = 14;
export const localPasswordMaximum = 128;
export const localPasswordFixtureDomain = "example.test";

export type LocalPasswordStatus = { enabled: boolean; enrolled: boolean; canEnroll: boolean };
export type LocalPasswordDelivery = { id: string; email: string; purpose: "REGISTER" | "RECOVER"; expiresAt: string; revealed: boolean };
export type LocalPasswordLink = { purpose: LocalPasswordDelivery["purpose"]; token: string; expiresAt: string };
