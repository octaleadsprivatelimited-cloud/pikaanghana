import { swatches } from "@/lib/colour-swatches";
import { useMemo, useState } from "react";
import type { Product } from "@/data/commerce";
import { priceIncludingTax } from "@/lib/catalog-price";
import { isVariantAvailable } from "@/lib/variant-availability";
import { variantOption } from "@/lib/catalog-filters";

const groups = {
  Size: ["size", "apparel size"],
  Colour: ["colour", "color", "shade"],
  Brand: ["brand"],
  Fabric: ["fabric", "material", "fabric type"],
  Fit: ["fit", "fit type"],
  Occasion: ["occasion", "wear occasion"],
  Pattern: ["pattern", "print", "print or pattern type"],
  Sleeve: ["sleeve", "sleeves", "sleeve length"],
  Neckline: ["neck", "neckline", "neck type"],
  Length: ["length", "dress length", "kurta length"],
  Style: ["style", "silhouette", "shape"],
  "Sleeve style": ["sleeve styling", "sleeve style"],
  "Waist rise": ["rise", "waist rise"],
  Closure: ["closure", "fastening"],
  Weave: ["weave", "weave type"],
  Embellishment: ["work", "embellishment", "ornamentation"],
  "Fabric care": ["wash care", "fabric care"],
  Gender: ["gender", "ideal for"],
  Discount: [],
};
type Group = keyof typeof groups;
type Selection = Partial<Record<Group, string[]>>;
type Constraints = {
  min: string;
  max: string;
  inStock: boolean;
  attributes: Record<string, string>;
};
const names = Object.keys(groups) as Group[];
const aliases = new Map(
  names.flatMap((name) => groups[name].map((key) => [key, name] as const)),
);
const sizes = [
  "XXS",
  "XS",
  "S",
  "M",
  "L",
  "XL",
  "XXL",
  "2XL",
  "XXXL",
  "3XL",
  "4XL",
  "5XL",
];
export function hasFashionFacet(name: string) {
  return aliases.has(name.toLowerCase().trim().replace(/[_-]/g, " "));
}

function fields(entries: Array<[string, string]>) {
  const result = new Map<Group, string>();
  for (const [name, value] of entries) {
    const group = aliases.get(name.toLowerCase().trim().replace(/[_-]/g, " "));
    if (group && value.trim()) result.set(group, value.trim());
  }
  return result;
}

// Product snapshots are immutable. Keep their index across search and category changes.
const productIndex = new WeakMap<Product, ReturnType<typeof buildIndex>>();
function indexProduct(product: Product) {
  const cached = productIndex.get(product);
  if (cached) return cached;
  const item = buildIndex(product);
  productIndex.set(product, item);
  return item;
}

function buildIndex(product: Product) {
  const common = fields(Object.entries(product.specifications ?? {}));
  for (const field of product.presentation?.metafields ?? []) {
    if (field.type === "text")
      for (const [group, value] of fields([
        [field.label, field.value],
        [field.key, field.value],
      ]))
        common.set(group, value);
  }
  if (product.brand) common.set("Brand", product.brand);
  const text = [product.name, ...(product.presentation?.tags ?? [])].join(" ");
  const hints: Partial<Record<Group, RegExp>> = {
    Occasion:
      /\b(festive|everyday|casual|wedding|party|formal|office|sports)\b/i,
    Length: /\b(mini|midi|maxi|ankle length|knee length)\b/i,
    Fabric:
      /\b(cotton|linen|silk|chiffon|viscose|denim|rayon|georgette)(?: blend)?\b/i,
    Pattern: /\b(floral|striped|printed|solid|checked|paisley)\b/i,
    Style: /\b(wrap|a-line|flared|bodycon)\b/i,
    Sleeve: /\b(sleeveless|short sleeve|long sleeve|full sleeve)\b/i,
    Neckline: /\b(v-neck|round neck|square neck|boat neck)\b/i,
  };
  for (const group of Object.keys(hints) as Group[]) {
    const hint = text.match(hints[group]!)?.[0];
    if (hint && !common.has(group))
      common.set(group, hint[0]!.toUpperCase() + hint.slice(1).toLowerCase());
  }
  const rows = (product.variants?.length ? product.variants : [undefined]).map(
    (variant) => {
      const values = new Map(common);
      if (variant)
        for (const [key, value] of fields(Object.entries(variant.options)))
          values.set(key, value);
      const { price, mrp } = variant ?? product;
      if (mrp > price && mrp > 0) {
        const percent = Math.floor(((mrp - price) * 100) / mrp);
        const tier = Math.floor(percent / 10) * 10;
        values.set(
          "Discount",
          tier >= 90
            ? "90% or more"
            : tier
              ? tier + "–" + (tier + 9) + "% off"
              : "Under 10% off",
        );
      }
      return {
        variant,
        values,
        price: priceIncludingTax(
          price,
          product.taxRate,
          product.priceIncludesTax,
        ),
      };
    },
  );
  return { product, rows };
}

export function useFashionFilters(
  base: Product[],
  { min, max, inStock, attributes }: Constraints,
) {
  const [selection, setSelection] = useState<Selection>({});
  const index = useMemo(() => base.map(indexProduct), [base]);
  const result = useMemo(() => {
    const products: Product[] = [];
    const colours = new Map<string, string>();
    const counts = new Map<Group, Map<string, number>>();
    const required = Object.entries(attributes);
    const active = names.filter((name) => selection[name]?.length);
    // Exclude a facet's own selection from its counts. Count each product once per value.
    for (const { product, rows } of index) {
      const seen = new Map<Group, Set<string>>();
      let matched = false;
      for (const { variant, values, price } of rows) {
        if (
          (min && price < Number(min)) ||
          (max && price > Number(max)) ||
          (inStock && (!variant || !isVariantAvailable(variant))) ||
          required.some(
            ([key, value]) =>
              !variant || variantOption(variant, [key]) !== value,
          )
        )
          continue;
        const misses = active.filter(
          (name) => !selection[name]!.includes(values.get(name) ?? ""),
        );
        if (misses.length > 1) continue;
        if (!misses.length) matched = true;
        for (const [name, value] of values) {
          if (misses.length && misses[0] !== name) continue;
          if (name === "Colour" && !colours.has(value)) {
            const hex = product.presentation?.colourSwatches?.[value];
            if (typeof hex === "string" && /^#[0-9a-f]{6}$/i.test(hex)) colours.set(value, hex);
          }
          if (!seen.has(name)) seen.set(name, new Set());
          seen.get(name)!.add(value);
        }
      }
      if (matched) products.push(product);
      for (const [name, values] of seen) {
        if (!counts.has(name)) counts.set(name, new Map());
        const options = counts.get(name)!;
        for (const value of values)
          options.set(value, (options.get(value) ?? 0) + 1);
      }
    }
    const facets = names.flatMap((name) => {
      const options = counts.get(name) ?? new Map<string, number>();
      const selected = selection[name] ?? [];
      const values = [...new Set([...options.keys(), ...selected])].sort(
        (a, b) => {
          if (name === "Size") {
            const sizeRank = (value: string) =>
              sizes.includes(value) ? sizes.indexOf(value) : sizes.length;
            if (sizeRank(a) !== sizeRank(b)) return sizeRank(a) - sizeRank(b);
          }
          if (name === "Discount")
            return (parseInt(a, 10) || 0) - (parseInt(b, 10) || 0);
          return a.localeCompare(b, "en", { numeric: true });
        },
      );
      return values.length ? [{ name, selected, values, options }] : [];
    });
    return { products, facets, colours };
  }, [index, selection, min, max, inStock, attributes]);
  const toggle = (name: Group, value: string) =>
    setSelection((previous) => {
      const current = previous[name] ?? [];
      return {
        ...previous,
        [name]: current.includes(value)
          ? current.filter((item) => item !== value)
          : [...current, value],
      };
    });
  const chips = result.facets.flatMap(({ name, selected }) =>
    selected.map((value) => ({
      key: name + ":" + value,
      label: name + " · " + value,
      remove: () => toggle(name, value),
    })),
  );
  return {
    ...result,
    selection,
    toggle,
    chips,
    count: chips.length,
    clear: () => setSelection({}),
    clearGroup: (name: Group) =>
      setSelection((previous) => ({ ...previous, [name]: [] })),
  };
}

export function FashionFilters({
  model,
}: {
  model: ReturnType<typeof useFashionFilters>;
}) {
  return (
    <div className="fashion-filters">
      {model.facets.map(({ name, selected, values, options }) => (
        <details
          key={name}
          open={name === "Size" || name === "Colour" || selected.length > 0}
        >
          <summary>
            {name}
            {selected.length > 0 && " (" + selected.length + ")"}
          </summary>
          <div className="fashion-options" role="group" aria-label={name}>
            {values.map((value) => {
              const colour =
                name === "Colour" && (model.colours.get(value) ?? swatches.get(value.toLowerCase()));
              return (
                <label key={value}>
                  <input
                    type="checkbox"
                    checked={selected.includes(value)}
                    onChange={() => model.toggle(name, value)}
                  />
                  <span>
                    {colour && (
                      <i
                        aria-hidden="true"
                        className="fashion-swatch"
                        style={{ backgroundColor: colour }}
                      />
                    )}
                    {value}
                  </span>
                  <small>{options.get(value) ?? 0}</small>
                </label>
              );
            })}
          </div>
          {selected.length > 0 && (
            <button
              type="button"
              className="fashion-clear"
              onClick={() => model.clearGroup(name)}
            >
              Clear {name.toLowerCase()}
            </button>
          )}
        </details>
      ))}
    </div>
  );
}
