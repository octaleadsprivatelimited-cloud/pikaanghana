import { z } from "zod";
import { orderExportDates } from "./orders-export.js";
import type { StoredOrder } from "./store.js";

export const couponReportLimit = 500;
export const couponUnpaidStatuses = ["PENDING", "PAYMENT_PENDING"] as const;
export const couponClosedStatuses = ["CANCELLED", "FAILED"] as const;
export const couponReportSchema = z.object({
  from: z.iso.date(),
  to: z.iso.date(),
}).strict().refine(({ from, to }) => from <= to && Date.parse(to) - Date.parse(from) <= 365 * 86_400_000, {
  message: "Choose a start and end date within a 366-day range",
  path: ["to"],
});
export type CouponReportQuery = z.infer<typeof couponReportSchema>;

export type CouponReportRow = {
  code: string;
  currency: string;
  placed: number;
  unpaid: number;
  closed: number;
  orders: number;
  orderValue: number;
  itemDiscount: number;
  itemDiscountUnknown: number;
  freeShippingOrders: number;
};

export function couponReport(rows: CouponReportRow[]) {
  return { rows: rows.slice(0, couponReportLimit), truncated: rows.length > couponReportLimit };
}

export function summarizeCouponOrders(orders: Iterable<StoredOrder>, query: CouponReportQuery) {
  const { from, until } = orderExportDates(query);
  const groups = new Map<string, CouponReportRow>();
  for (const order of orders) {
    const code = order.couponCode;
    const date = new Date(order.createdAt);
    if (!code || date < from! || date >= until!) continue;
    const currency = order.payment?.currency || "INR";
    const key = `${code}:${currency}`;
    let row = groups.get(key);
    if (!row) {
      row = { code, currency, placed: 0, unpaid: 0, closed: 0, orders: 0, orderValue: 0, itemDiscount: 0, itemDiscountUnknown: 0, freeShippingOrders: 0 };
      groups.set(key, row);
    }
    row.placed++;
    if (couponUnpaidStatuses.some(status => order.status === status)) {
      row.unpaid++;
    } else if (couponClosedStatuses.some(status => order.status === status)) {
      row.closed++;
    } else {
      row.orders++;
      row.orderValue += Math.round(order.total * 100);
      const discounts = order.invoiceSnapshot?.discounts;
      if (typeof discounts?.coupon === "number") row.itemDiscount += Math.round(discounts.coupon * 100);
      else row.itemDiscountUnknown++;
      if (discounts?.couponFreeShipping) row.freeShippingOrders++;
    }
  }
  const rows = [...groups.values()].sort((a, b) => b.orders - a.orders || b.placed - a.placed || a.code.localeCompare(b.code) || a.currency.localeCompare(b.currency));
  return couponReport(rows.map(row => ({ ...row, orderValue: row.orderValue / 100, itemDiscount: row.itemDiscount / 100 })));
}
