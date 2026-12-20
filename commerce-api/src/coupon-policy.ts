import { allocateMinor } from "./allocate-minor.js";
import { AppError } from "./errors.js";

export type CouponRule = {
  code: string;
  type: "PERCENTAGE" | "FIXED_AMOUNT" | "FREE_SHIPPING" | "BUY_X_GET_Y";
  value: number;
  minimumSpend: number;
  minimumQuantity?: number;
  maximumDiscount?: number;
  startsAt: number;
  endsAt: number;
  enabled: boolean;
  usageLimit?: number;
  used: number;
  appliesTo?: "ALL_PRODUCTS" | "SELECTED_PRODUCTS" | "SELECTED_COLLECTIONS";
  productIds?: string[];
  collectionIds?: string[];
  customerIds?: string[];
  customerTags?: string[];
  firstOrderOnly?: boolean;
  combinesWithOnlineOffer?: boolean;
  buyQuantity?: number;
  rewardQuantity?: number;
  rewardCycleLimit?: number;
};

export const couponNeedsCustomer = (coupon: CouponRule) => Boolean(coupon.firstOrderOnly || coupon.customerIds?.length || coupon.customerTags?.length);
export const couponCustomerTag = (tag: string) => tag.trim().replace(/\s+/g, " ").toLowerCase();

export function assertCouponCustomer(coupon: CouponRule, customer?: { id: string; tags: string[]; hasOrder: boolean }) {
  if (!couponNeedsCustomer(coupon)) return;
  if (!customer) throw new AppError(422, "COUPON_ACCOUNT_REQUIRED", "Sign in to an eligible customer account to use this coupon.");
  const tags = new Set(customer.tags.map(couponCustomerTag));
  if ((coupon.customerIds?.length || coupon.customerTags?.length) &&
      !coupon.customerIds?.includes(customer.id) && !coupon.customerTags?.some(tag => tags.has(couponCustomerTag(tag)))) {
    throw new AppError(422, "COUPON_NOT_APPLICABLE", "This coupon is not available for your account.");
  }
  if (coupon.firstOrderOnly && customer.hasOrder) {
    throw new AppError(422, "COUPON_FIRST_ORDER_REQUIRED", "This coupon can only be used for your first order.");
  }
}

export function couponBenefit(
  coupon: CouponRule | undefined,
  lines: Array<{ productId: string; unitPrice: number; quantity: number }>,
  now = Date.now(),
  collectionProducts?: ReadonlySet<string>,
) {
  if (!coupon || !coupon.enabled || coupon.startsAt > now || coupon.endsAt < now ||
      (coupon.usageLimit !== undefined && coupon.used >= coupon.usageLimit)) {
    throw new AppError(422, "COUPON_NOT_APPLICABLE", "Coupon is invalid, expired or unavailable");
  }
  const appliesTo = coupon.appliesTo ?? "ALL_PRODUCTS";
  const productIds = appliesTo === "SELECTED_COLLECTIONS" ? collectionProducts ?? new Set<string>() : new Set(coupon.productIds || []);
  const eligibleLines = appliesTo === "ALL_PRODUCTS" ? lines : lines.filter(line => productIds.has(line.productId));
  const eligibleSubtotal = Math.round(eligibleLines.reduce((sum, line) => sum + line.unitPrice * line.quantity, 0) * 100) / 100;
  const eligibleQuantity = eligibleLines.reduce((sum, line) => sum + line.quantity, 0);
  if (eligibleSubtotal <= 0)
    throw new AppError(422, "COUPON_NOT_APPLICABLE", "This coupon does not apply to the products in your bag");
  const minimumQuantity = coupon.minimumQuantity ?? 0;
  if (eligibleQuantity < minimumQuantity)
    throw new AppError(422, "COUPON_MINIMUM_QUANTITY", `Add at least ${minimumQuantity} eligible ${minimumQuantity === 1 ? "item" : "items"} to your bag to use this coupon`, { minimumQuantity, eligibleQuantity });
  if (eligibleSubtotal < coupon.minimumSpend)
    throw new AppError(422, "COUPON_MINIMUM_SPEND", `Spend at least ₹${coupon.minimumSpend.toFixed(2)} on eligible products to use this coupon`);
  let benefit = 0;
  const eligible = new Set(eligibleLines);
  const bases = lines.map(line => eligible.has(line) ? Math.round(line.unitPrice * 100) * line.quantity : 0);
  if (coupon.type === "BUY_X_GET_Y") {
    const buy = coupon.buyQuantity ?? 0, reward = coupon.rewardQuantity ?? 0;
    if (buy < 1 || reward < 1) throw new AppError(422, "COUPON_NOT_APPLICABLE", "This coupon is unavailable.");
    const cycles = Math.min(Math.floor(eligibleQuantity / (buy + reward)), coupon.rewardCycleLimit ?? Infinity);
    if (!cycles) throw new AppError(422, "COUPON_MINIMUM_QUANTITY", `Add at least ${buy + reward} eligible items to use this coupon.`, { minimumQuantity: buy + reward, eligibleQuantity });
    let remaining = reward * cycles;
    const rewarded = new Map<typeof lines[number], number>();
    // Reward the cheapest eligible units. Paid quantities and rewards are
    // disjoint and come from units already present in the same basket.
    for (const line of [...eligibleLines].sort((left, right) => left.unitPrice - right.unitPrice)) {
      if (!remaining) break;
      const count = Math.min(line.quantity, remaining);
      rewarded.set(line, Math.round(line.unitPrice * 100) * count);
      remaining -= count;
    }
    lines.forEach((line, index) => { bases[index] = rewarded.get(line) ?? 0; });
    const rewardedMinor = bases.reduce((sum, amount) => sum + amount, 0);
    const rewardRate = BigInt(Math.round(coupon.value * 100));
    const discountMinor = (BigInt(rewardedMinor) * rewardRate + 5_000n) / 10_000n;
    benefit = Math.min(Number(discountMinor) / 100, coupon.maximumDiscount ?? Infinity);
  } else if (coupon.type === "PERCENTAGE") benefit = Math.min(eligibleSubtotal * coupon.value / 100, coupon.maximumDiscount ?? Infinity);
  else if (coupon.type === "FIXED_AMOUNT") benefit = coupon.value;
  const discount = Math.round(Math.min(eligibleSubtotal, benefit) * 100) / 100;
  const lineDiscounts = allocateMinor(bases, Math.round(discount * 100));
  return { discount, lineDiscounts, eligibleSubtotal, eligibleQuantity, freeShipping: coupon.type === "FREE_SHIPPING", appliesTo };
}
