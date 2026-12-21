import crypto from "node:crypto";
import { z } from "zod";
import { csvCellInput as cellInput, readValidatedCsv, spreadsheetCsvCell as csvCell } from "./spreadsheet-csv.js";
import { AppError } from "./errors.js";
import { productSchema } from "./schemas.js";
import type { StoredProduct, StoredVariant } from "./store.js";

export const catalogCsvImportRows = 200;
export const catalogCsvImportBytes = 200 * 1024;
export const catalogCsvExportRows = 10_000;
const catalogCsvExportBytes = 5 * 1024 * 1024;
const csvHeader = [
  "handle", "name", "description", "category", "brand", "tax_rate", "hsn_code", "seo_title", "seo_description", "specifications",
  "sku", "variant_title", "price", "compare_at_price", "weight_grams", "attributes", "variant_active",
];
export function exportCatalogCsv(products: StoredProduct[]) {
  const lines = [csvHeader.join(",") + "\r\n"];
  let bytes = Buffer.byteLength(lines[0]!);
  for (const product of products) {
    for (const variant of [...product.variants].sort((a, b) => a.sku.localeCompare(b.sku))) {
      const line = [
        product.slug, product.name, product.description, product.category, product.brand ?? "", String(product.taxRate),
        product.hsnCode ?? "", product.seoTitle ?? "", product.seoDescription ?? "", JSON.stringify(product.specifications),
        variant.sku, variant.title, variant.price.toFixed(2), variant.mrp.toFixed(2), String(variant.weightGrams),
        JSON.stringify(variant.attributes), String(variant.active),
      ].map(csvCell).join(",") + "\r\n";
      bytes += Buffer.byteLength(line);
      if (lines.length > catalogCsvExportRows || bytes > catalogCsvExportBytes)
        throw new AppError(422, "CATALOG_EXPORT_LIMIT", "The export is too large. Filter the product list and try again.");
      lines.push(line);
    }
  }
  return "\uFEFF" + lines.join("");
}

function readCsv(text: string) {
  return readValidatedCsv(text, { maxBytes: catalogCsvImportBytes, maxRows: catalogCsvImportRows, namespace: "CATALOG", columns: csvHeader, entity: "catalog" });
}

const finiteDecimal = (value = "") => /^\d+(?:\.\d{1,2})?$/.test(value.trim()) ? Number(value) : NaN;
const optionalText = (value = "") => value.trim() || undefined;
function jsonObject(value = "") {
  if (!value.trim()) return {};
  try { return JSON.parse(value) as unknown; } catch { return null; }
}

type ProductColumns = Pick<StoredProduct, "slug" | "name" | "description" | "category" | "brand" | "taxRate" | "hsnCode" | "seoTitle" | "seoDescription" | "specifications">;
type VariantColumns = Omit<StoredVariant, "id" | "stock" | "reserved">;
type CatalogRow = { number: number; product: ProductColumns; variant: VariantColumns };
type CatalogIssue = { row: number; message: string };
type CatalogGroup = { row: number; product: ProductColumns; variants: CatalogRow[] };
export type CatalogCsvInput = ReturnType<typeof parseCatalogCsv>;
export type CatalogCsvPlan = ReturnType<typeof planCatalogCsv>;

export const catalogCsvRequest = z.object({ csv: z.string().min(1).max(catalogCsvImportBytes), previewToken: z.string().regex(/^[a-f0-9]{64}$/).optional() }).strict();
export const catalogCsvQuery = z.object({
  search: z.string().trim().max(200).default(""), category: z.string().trim().max(100).default(""),
  status: z.enum(["ALL", "ACTIVE", "DRAFT", "ARCHIVED"]).default("ALL"), template: z.enum(["true", "false"]).default("false"),
}).strict();

export function parseCatalogCsv(csv: string) {
  const rows = readCsv(csv);
  const issues: CatalogIssue[] = [];
  const groups = new Map<string, CatalogGroup>();
  const skuRows = new Map<string, number>();
  for (const { number, cells } of rows) {
    if (cells.length !== csvHeader.length) { issues.push({ row: number, message: `Expected ${csvHeader.length} columns.` }); continue; }
    const [slug, name, description, category, brand, taxRate, hsn, seoTitle, seoDescription, specifications,
      sku, title, price, mrp, weight, attributes, active] = cells.map(cellInput);
    const variantActive = active?.trim().toLowerCase();
    const parsed = productSchema.safeParse({
      slug: slug?.trim(), name, description, category: category?.trim(), brand: optionalText(brand), taxRate: finiteDecimal(taxRate),
      hsnCode: optionalText(hsn), seoTitle: optionalText(seoTitle), seoDescription: optionalText(seoDescription), specifications: jsonObject(specifications),
      variants: [{ sku, title, price: finiteDecimal(price), mrp: finiteDecimal(mrp), weightGrams: /^\d+$/.test(weight?.trim() || "") ? Number(weight) : NaN,
        attributes: jsonObject(attributes), stock: 0, reserved: 0, active: variantActive === "true" ? true : variantActive === "false" ? false : null }],
    });
    if (!parsed.success) {
      const details = parsed.error.issues.map(issue => `${issue.path.filter(part => part !== 0).join(".")}: ${issue.message}`);
      issues.push({ row: number, message: details.join("; ") });
      continue;
    }
    const { variants, media: _media, status: _status, ...product } = parsed.data;
    if (product.slug.length > 191) { issues.push({ row: number, message: "Product handle must be at most 191 characters." }); continue; }
    const { id: _id, stock: _stock, reserved: _reserved, ...variant } = variants[0]!;
    const key = variant.sku.toLowerCase();
    const previousSku = skuRows.get(key);
    if (previousSku) { issues.push({ row: number, message: `This SKU is also listed in record ${previousSku}.` }); continue; }
    skuRows.set(key, number);
    const group = groups.get(product.slug);
    const row = { number, product, variant };
    if (!group) groups.set(product.slug, { row: number, product, variants: [row] });
    else if (JSON.stringify(product) !== JSON.stringify(group.product))
      issues.push({ row: number, message: `Use the same product details as record ${group.row} for this handle.` });
    else group.variants.push(row);
  }
  return { groups: [...groups.values()], issues, rows: rows.length };
}

export function planCatalogCsv(input: CatalogCsvInput, candidates: StoredProduct[]) {
  const issues = [...input.issues];
  const productsByHandle = new Map(candidates.map(product => [product.slug, product]));
  const variantOwners = new Map(candidates.flatMap(product => product.variants.map(variant => [variant.sku.toLowerCase(), { product, variant }] as const)));
  const operations = input.groups.map(group => {
    const existing = productsByHandle.get(group.product.slug);
    const variants = group.variants.map(entry => {
      const owner = variantOwners.get(entry.variant.sku.toLowerCase());
      if (owner && owner.product.id !== existing?.id) issues.push({ row: entry.number, message: "This SKU belongs to a different product handle." });
      return { data: entry.variant, existing: owner?.product.id === existing?.id ? owner?.variant : undefined };
    });
    const touched = new Set(variants.map(variant => variant.existing?.id));
    const untouched = existing?.variants.filter(variant => !touched.has(variant.id)) ?? [];
    if (variants.length + untouched.length > 200) issues.push({ row: group.row, message: "A product can have up to 200 variants." });
    if (existing?.status === "ACTIVE" && !variants.some(variant => variant.data.active) && !untouched.some(variant => variant.active))
      issues.push({ row: group.row, message: "An active product must keep at least one active variant." });
    return { data: group.product, existing, variants };
  });
  return { operations, issues: issues.sort((left, right) => left.row - right.row), rows: input.rows };
}

export function catalogCsvPreview(plan: CatalogCsvPlan, csv: string, actorId: string, secret: string) {
  const review = plan.operations.map(({ data, existing, variants }) => ({
    handle: data.slug, name: data.name, action: existing ? "UPDATE" : "CREATE",
    newVariants: variants.filter(variant => !variant.existing).length, updatedVariants: variants.filter(variant => variant.existing).length,
  }));
  const versions = plan.operations.map(({ existing }) => existing ? [
    existing.id, existing.status, existing.updatedAt,
    [...existing.variants].sort((a, b) => a.id.localeCompare(b.id)).map(variant => [variant.id, variant.sku, variant.active]),
  ] : null);
  const token = plan.issues.length ? null : crypto.createHmac("sha256", secret).update(JSON.stringify(["catalog-csv-v1", actorId, csv, versions])).digest("hex");
  return { review, rows: plan.rows, issues: plan.issues.slice(0, 40), issueCount: plan.issues.length, previewToken: token };
}

export function validateCatalogCsvApply(preview: ReturnType<typeof catalogCsvPreview>, token: string) {
  if (preview.issueCount) throw new AppError(422, "CATALOG_CSV_ISSUES", "Fix the CSV validation errors before importing.");
  if (!preview.previewToken || !/^[a-f0-9]{64}$/.test(token) || !crypto.timingSafeEqual(Buffer.from(preview.previewToken, "hex"), Buffer.from(token, "hex")))
    throw new AppError(409, "CATALOG_CSV_CHANGED", "The CSV or catalog changed after preview. Preview again before importing.");
}

export function assertCatalogCsvPermissions(plan: CatalogCsvPlan, permissions: string[]) {
  if (permissions.includes("*")) return;
  if (!permissions.includes("products:create") && plan.operations.some(operation => !operation.existing))
    throw new AppError(403, "FORBIDDEN", "You do not have permission to create products in this file.");
  if (!permissions.includes("products:update") && plan.operations.some(operation => operation.existing))
    throw new AppError(403, "FORBIDDEN", "You do not have permission to update products in this file.");
}
