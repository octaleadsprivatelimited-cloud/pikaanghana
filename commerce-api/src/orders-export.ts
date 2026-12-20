import { z } from "zod";
import { AppError } from "./errors.js";
import { archiveViewSchema } from "./order-workspace.js";

const orderStatuses = ["PENDING", "PAYMENT_PENDING", "PAID", "CONFIRMED", "PROCESSING", "PACKED", "SHIPPED", "OUT_FOR_DELIVERY", "DELIVERED", "CANCELLED", "RETURN_REQUESTED", "RETURN_APPROVED", "RETURNED", "REFUND_PENDING", "REFUNDED", "FAILED"] as const;
export const orderExportSchema = z.object({
  status: z.enum(orderStatuses).optional(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  archive: archiveViewSchema.optional(),
  queue: z.literal("new").optional(),
}).strict().refine(query => !query.from || !query.to || query.from <= query.to, "The end date must be on or after the start date");

export type OrderExportQuery = z.infer<typeof orderExportSchema>;
export const orderExportLimit = 5_000;
export function orderExportDates(query: OrderExportQuery) {
  const from = query.from ? new Date(`${query.from}T00:00:00+05:30`) : undefined;
  const until = query.to ? new Date(new Date(`${query.to}T00:00:00+05:30`).getTime() + 86_400_000) : undefined;
  return { from, until };
}

type ExportOrder = {
  number: string; status: string; createdAt: Date | string; subtotal: unknown; discount: unknown;
  tax: unknown; shipping: unknown; total: unknown; currency: string;
};

export function exportOrdersCsv(orders: ExportOrder[]) {
  if (orders.length > orderExportLimit)
    throw new AppError(422, "ORDER_EXPORT_LIMIT", "Choose a smaller date range or status to export up to 5,000 orders.");
  const cell = (value: string) => {
    const safe = /^[\s\uFEFF]*[=+\-@＝＋－＠]|^[\t\r\n]/u.test(value) ? `'${value}` : value;
    return `"${safe.replaceAll('"', '""')}"`;
  };
  return ["Order,Status,Placed at (UTC),Subtotal,Discount,Tax,Shipping,Total,Currency", ...orders.map(order => [
    order.number, order.status, new Date(order.createdAt).toISOString(), Number(order.subtotal).toFixed(2), Number(order.discount).toFixed(2),
    Number(order.tax).toFixed(2), Number(order.shipping).toFixed(2), Number(order.total).toFixed(2), order.currency,
  ].map(cell).join(",")), ""].join("\r\n");
}
