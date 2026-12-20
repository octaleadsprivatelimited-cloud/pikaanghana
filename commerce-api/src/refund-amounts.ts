import { AppError } from "./errors.js";

export const refundMinorUnits = (value: number) => Math.round(value * 100);

export function requireRefundAmount(value: number) {
  const minor = refundMinorUnits(value);
  if (!Number.isFinite(value) || value < 0.01 || !Number.isSafeInteger(minor) || Math.abs(value * 100 - minor) >= 0.000001)
    throw new AppError(422, "REFUND_AMOUNT_INVALID", "Refund amount must be at least ₹0.01 in whole paise");
  return minor;
}
