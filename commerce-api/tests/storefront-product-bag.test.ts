import { describe, expect, it } from "vitest";

const source = "../../src/components/store/product-bag.ts";

describe("storefront bag quantities", () => {
  it("counts all options of one product without counting other items", async () => {
    const { productBag } = await import(source);
    const small = { id: "s", stock: 2 };
    const large = { id: "l", stock: 9 };
    const product = { id: "dress", variants: [small, large], maxPerOrder: 4, maxPerCustomer: 3 };
    const items = [
      { productId: "dress", variantId: "s", quantity: 2 },
      { productId: "shoes", variantId: "m", quantity: 4 },
    ];
    const bag = productBag(product, items);
    expect(bag.quantity).toBe(2);
    expect(bag.remaining(small)).toBe(0);
    expect(bag.remaining(large)).toBe(1);
    expect(bag.atLimit).toBe(false);
    const full = productBag(product, [...items, { productId: "dress", variantId: "l", quantity: 1 }]);
    expect(full.atLimit).toBe(true);
    expect(full.remaining(large)).toBe(0);
    expect(productBag({ ...product, maxPerOrder: 2, maxPerCustomer: null }, items).atLimit).toBe(true);
    expect(productBag({ ...product, maxPerOrder: null, maxPerCustomer: null }, items).remaining(large)).toBe(9);
  });
});
