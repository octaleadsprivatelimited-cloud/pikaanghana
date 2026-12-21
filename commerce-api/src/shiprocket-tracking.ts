import crypto from "node:crypto";
import { AppError } from "./errors.js";
import { parseCallbackObject } from "./webhook-ingress.js";

const trackingStatuses = new Map<number, string>([
  [6, "SHIPPED"], [7, "DELIVERED"], [8, "COURIER_CANCELLED"],
  [9, "RETURN_TO_SENDER"], [10, "RETURNED_TO_SENDER"], [12, "LOST"],
  [13, "PICKUP_ERROR"], [17, "OUT_FOR_DELIVERY"], [18, "IN_TRANSIT"],
  [20, "PICKUP_EXCEPTION"], [21, "UNDELIVERED"], [22, "DELAYED"],
  [23, "PARTIAL_DELIVERY"], [24, "DESTROYED"], [25, "DAMAGED"],
  [38, "AT_DESTINATION_HUB"], [40, "RETURN_TO_SENDER"],
  [41, "RETURN_TO_SENDER"], [42, "PICKED_UP"], [45, "COURIER_CANCELLED"],
  [46, "RETURN_TO_SENDER"],
]);

export function verifyShiprocketToken(supplied: unknown, configured?: string) {
  if (!configured || typeof supplied !== "string" || !supplied) return false;
  const digest = (value: string) => crypto.createHash("sha256").update(value).digest();
  return crypto.timingSafeEqual(digest(supplied), digest(configured));
}

// Shiprocket sends tracking timestamps as day month year, in Indian local time.
function trackingDate(value: unknown) {
  if (typeof value !== "string") return undefined;
  const match = /^(\d{2}) (\d{2}) (\d{4}) (\d{2}:\d{2}:\d{2})$/.exec(value);
  const iso = match
    ? `${match[3]}-${match[2]}-${match[1]}T${match[4]}+05:30`
    : value;
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(iso)) return undefined;
  const date = new Date(iso);
  return Number.isFinite(date.getTime()) ? date : undefined;
}

export type ShiprocketTrackingEvent = {
  awb: string;
  eventId: string;
  status: string;
  occurredAt: Date;
};

export function readShiprocketTracking(raw: Buffer): ShiprocketTrackingEvent | null {
  const payload = parseCallbackObject(raw);
  const suppliedAwb = payload.awb ?? payload.awb_code;
  const awb = typeof suppliedAwb === "string" || typeof suppliedAwb === "number" && Number.isSafeInteger(suppliedAwb) ? String(suppliedAwb) : "";
  if (!/^[a-z0-9][a-z0-9-]{0,79}$/i.test(awb))
    throw new AppError(400, "SHIPMENT_REFERENCE_REQUIRED", "A valid shipment AWB is required");
  const suppliedCode = payload.shipment_status_id;
  const code = typeof suppliedCode === "number" || typeof suppliedCode === "string" && /^\d{1,3}$/.test(suppliedCode) ? Number(suppliedCode) : NaN;
  const status = trackingStatuses.get(code);
  if (!status) return null;
  const occurredAt = trackingDate(payload.current_timestamp);
  if (!occurredAt)
    throw new AppError(422, "SHIPMENT_DATE_REQUIRED", "A valid tracking timestamp is required");
  const eventId = crypto.createHash("sha256").update(JSON.stringify([awb, code, occurredAt.toISOString()])).digest("hex");
  return { awb, eventId, status, occurredAt };
}

// Courier exceptions are tracking information. Only delivery milestones can
// change the order; a courier exception cannot cancel or refund an order.
export function shiprocketOrderStatus(current: string, status: string) {
  if (current === "SHIPPED" && status === "OUT_FOR_DELIVERY") return "OUT_FOR_DELIVERY";
  if (["SHIPPED", "OUT_FOR_DELIVERY"].includes(current) && status === "DELIVERED") return "DELIVERED";
  return undefined;
}

export function isCurrentShiprocketTracking(
  currentStatus: string,
  latestTimestamp: number | undefined,
  event: ShiprocketTrackingEvent,
  milestone?: string,
) {
  if (["DELIVERED", "RETURNED_TO_SENDER"].includes(currentStatus)) return false;
  if (currentStatus === "RETURN_TO_SENDER" && !["RETURN_TO_SENDER", "RETURNED_TO_SENDER"].includes(event.status)) return false;
  if (milestone === "DELIVERED") return true;
  return latestTimestamp === undefined || latestTimestamp <= event.occurredAt.getTime();
}
