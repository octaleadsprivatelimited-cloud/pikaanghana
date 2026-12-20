import { notificationText as text } from "./email-template-safety.js";

export { renderTransactionalEmail as renderEmailNotification } from "./email-templates.js";

type NotificationPayload = Record<string, unknown>;

export function renderSmsNotification(
  template: string,
  payload: NotificationPayload,
) {
  if (template === "auth.mobile_otp") {
    const code = String(payload.code || "");
    if (!/^\d{6}$/.test(code))
      throw new Error("Mobile OTP notification has an invalid code");
    const requestedExpiry = Number(payload.expiresInMinutes),
      expiresInMinutes =
        Number.isInteger(requestedExpiry) &&
        requestedExpiry >= 1 &&
        requestedExpiry <= 30
          ? requestedExpiry
          : 5,
      storeName = text(payload.storeName, "our store", 60);
    return `${code} is your ${storeName} verification code. It expires in ${expiresInMinutes} minutes. Do not share it.`;
  }
  const body = text(payload.message, "", 1000);
  if (!body) throw new Error("SMS notification has no message");
  return body;
}
