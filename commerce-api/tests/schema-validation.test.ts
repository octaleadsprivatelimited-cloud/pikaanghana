import { describe, expect, it } from "vitest";
import { checkoutQuoteSchema, mobileOtpRequestSchema, mobileOtpVerifySchema, productSchema } from "../src/schemas.js";

describe("request schema validation", () => {
  it("rejects oversized checkout collections with bounded error output", () => {
    const result = checkoutQuoteSchema.safeParse({
      lines: Array.from({ length: 10_000 }, () => ({ variantId: "invalid", quantity: -1 })),
      postalCode: "500081",
      paymentProvider: "cod",
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues).toEqual([
        expect.objectContaining({ code: "too_big", path: ["lines"], maximum: 100 }),
      ]);
    }
  });

  it("preserves required mobile and verification messages", () => {
    const request = mobileOtpRequestSchema.safeParse({});
    const verification = mobileOtpVerifySchema.safeParse({ mobile: "9876543210" });
    expect(request.success).toBe(false);
    expect(verification.success).toBe(false);
    if (!request.success) expect(request.error.flatten().fieldErrors.mobile).toEqual(["Mobile number is required"]);
    if (!verification.success) expect(verification.error.flatten().fieldErrors.code).toEqual(["Verification code is required"]);
  });

  it("preserves product record values and rejects invalid field values", () => {
    const product = {
      name: "Cotton Kurta",
      slug: "cotton-kurta",
      description: "A comfortable cotton kurta.",
      category: "Kurtas",
      taxRate: 5,
      specifications: { fabric: "Cotton" },
      variants: [{ sku: "KURTA-S", title: "Small", price: 100, mrp: 120, stock: 5, attributes: { size: "S" }, weightGrams: 200 }],
    };
    expect(productSchema.parse(product)).toMatchObject({
      specifications: { fabric: "Cotton" },
      variants: [{ attributes: { size: "S" } }],
    });
    expect(productSchema.safeParse({ ...product, specifications: { fabric: 42 } }).success).toBe(false);
    expect(productSchema.safeParse({ ...product, variants: [{ ...product.variants[0], attributes: { size: 42 } }] }).success).toBe(false);
  });
});
