import { ProductColours } from "./ProductColours";
import { isColourOption } from "@/lib/colour-swatches";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Archive,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Box,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Copy,
  ImagePlus,
  Layers3,
  Package,
  Plus,
  RefreshCw,
  Save,
  Search,
  Trash2,
  UploadCloud,
  X,
} from "lucide-react";
import { toast } from "sonner";
import {
  money,
  productTypeTemplates,
  type ProductType,
  type VariantOption,
} from "@/data/commerce";
import { CommerceApiError, commerceApi } from "@/lib/commerce-api";
import { useStorefrontConfig } from "@/lib/storefront-config";
import { notifyStoreCatalogChanged } from "@/lib/store-products";
import { useMediaStorage, type MediaStorageState } from "@/lib/media-storage";
import { MediaStorageStatus } from "./MediaStorageStatus";
import type { CatalogCategory } from "../../../commerce-api/src/category-hierarchy-contract";
import { AdminRecordHistory } from "./AdminRecordHistory";
import { AdminCatalogCsv } from "./AdminCatalogCsv";
import { InventoryCountsPanel, InventoryDiscrepanciesPanel, InventoryValuationPanel } from "./AdminInventoryReports";
import { AdminProductDescription, AdminProductPresentation } from "./AdminProductPresentation";
import { LocalCatalogAssistant } from "./LocalCommerceAssistant";
import { safeProductAsset, type ProductAssetKind, type ProductPresentation, type ProductPresentationFields } from "../../../commerce-api/src/product-presentation-contract";
import "./admin-catalog-operations.css";

type ProductStatus = "DRAFT" | "ACTIVE" | "ARCHIVED";
type Pagination = {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  hasNextPage?: boolean;
  hasPreviousPage?: boolean;
};
type Facet = { value: string; count: number };
type ProductListItem = {
  id: string;
  name: string;
  slug: string;
  status: ProductStatus;
  category: string;
  brand?: string;
  thumbnail?: { url: string; alt: string } | string | null;
  variantCount: number;
  activeVariantCount: number;
  totalOnHand: number;
  totalReserved: number;
  available: number;
  priceRange: { min: number; max: number };
  createdAt: string;
  updatedAt: string;
};
type ProductListResponse = {
  items: ProductListItem[];
  pagination: Pagination;
  facets: { statuses: Facet[]; categories: Facet[]; brands: Facet[] };
};
type ProductMedia = {
  id: string;
  url: string;
  alt: string;
  type: ProductAssetKind;
  position: number;
  variantId?: string | null;
  colour?: string | null;
};
type QueuedImage = { file: File; colour?: string; key: string };
type LinkedProductImage = { colour?: string; localKey: string; url: string; alt: string; type: ProductAssetKind };
type ProductVariant = {
  id?: string;
  sku: string;
  title: string;
  price: number;
  mrp: number;
  active: boolean;
  attributes: Record<string, string>;
  weightGrams: number;
  barcode?: string | null;
  dimensions?: { lengthMm: number; widthMm: number; heightMm: number } | null;
  unitCost?: number | null;
  inventory: {
    onHand: number;
    reserved: number;
    available: number;
    inventoryTracked?: boolean;
    lowStockAt: number;
    lowStock: boolean;
  };
};
const purchaseLimits = [
  { key: "maxPerOrder", label: "Units per order" },
  { key: "maxPerCustomer", label: "Units per customer across orders" },
] as const;
type PurchaseLimit = typeof purchaseLimits[number]["key"];
const validLimit = (value: string) => !value || (/^[0-9]+$/.test(value) && Number(value) >= 1 && Number(value) <= 100_000);

type ProductDetail = ProductPresentationFields & {
  maxPerOrder?: number | null;
  maxPerCustomer?: number | null;
  id: string;
  name: string;
  slug: string;
  description: string;
  category: string;
  brand?: string;
  status: ProductStatus;
  taxRate: number;
  hsnCode?: string;
  specifications: Record<string, string>;
  seoTitle?: string;
  seoDescription?: string;
  options: VariantOption[];
  media: ProductMedia[];
  variants: ProductVariant[];
  createdAt: string;
  updatedAt: string;
};
type EditorVariant = ProductVariant & { originalOnHand: number; localKey: string };
type ProductDraft = Record<PurchaseLimit, string> & Omit<ProductDetail, PurchaseLimit | "id" | "createdAt" | "updatedAt" | "variants"> & {
  id?: string;
  updatedAt?: string;
  variants: EditorVariant[];
};

const emptyPagination: Pagination = { page: 1, limit: 25, total: 0, totalPages: 1 };
const defaultInventory = { onHand: 0, reserved: 0, available: 0, lowStockAt: 5, lowStock: true };

function slugify(value: string) {
  return value.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
}

function optionKey(attributes: Record<string, string>, options: VariantOption[]) {
  return options.map((option) => `${option.name}:${attributes[option.name] || ""}`).join("|");
}

function combinations(options: VariantOption[]) {
  if (!options.length) return [{}] as Record<string, string>[];
  return options.reduce<Record<string, string>[]>((rows, option) => {
    const values = option.values.map((value) => value.trim()).filter(Boolean).slice(0, 20);
    return rows.flatMap((row) => values.map((value) => ({ ...row, [option.name.trim()]: value })));
  }, [{}]).slice(0, 200);
}

function inferType(product?: ProductDetail): ProductType {
  if (!product || !product.options.length) return "standard";
  const names = product.options.map((option) => option.name.toLowerCase());
  const values = product.options.flatMap((option) => option.values).map((value) => value.toLowerCase());
  if (names.some((name) => name.includes("size")) && values.some((value) => /^(?:xs|s|m|l|xl|xxl|xxxl)$/.test(value))) return "apparel";
  return "custom";
}

function makeSku(type: ProductType, index: number) {
  return `PG-${type.slice(0, 3).toUpperCase()}-${Date.now().toString().slice(-6)}-${String(index + 1).padStart(3, "0")}`;
}

function freshDraft(): ProductDraft {
  const attributes: Record<string, string> = {};
  return {
    maxPerOrder: "",
    maxPerCustomer: "",
    name: "",
    slug: "",
    description: "",
    storefrontEnabled: true,
    publishAt: null,
    category: "",
    brand: "",
    status: "DRAFT",
    taxRate: 18,
    hsnCode: "",
    specifications: {},
    seoTitle: "",
    seoDescription: "",
    options: [],
    media: [],
    variants: [{
      localKey: crypto.randomUUID(),
      sku: makeSku("standard", 0),
      title: "Default",
      price: 0,
      mrp: 0,
      active: true,
      attributes,
      weightGrams: 500,
      inventory: { ...defaultInventory },
      originalOnHand: 0,
    }],
  };
}

function detailToDraft(product: ProductDetail): ProductDraft {
  return {
    ...product,
    maxPerOrder: String(product.maxPerOrder ?? ""),
    maxPerCustomer: String(product.maxPerCustomer ?? ""),
    options: product.options.map((option) => ({ ...option, values: [...option.values] })),
    media: [...product.media].sort((left, right) => left.position - right.position),
    variants: product.variants.map((variant) => ({
      ...variant,
      localKey: variant.id || crypto.randomUUID(),
      attributes: { ...variant.attributes },
      inventory: { ...variant.inventory },
      originalOnHand: variant.inventory.onHand,
    })),
  };
}

function localDateTime(value: string | null | undefined) {
  if (!value) return "";
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

function imageUrl(item: ProductListItem) {
  return typeof item.thumbnail === "string" ? item.thumbnail : item.thumbnail?.url;
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
}

function AuthRequired() {
  return (
    <div className="catalog-state panel">
      <AlertTriangle />
      <h3>Administrator sign-in required</h3>
      <p>Sign in with a staff account that can manage products and inventory.</p>
      <a className="primary" href="/login">Sign in</a>
    </div>
  );
}

export function AdminProductsWorkspace({ canImport = true, canCreate = true, canUpdate = true, canDelete = true, canQueueCatalog = false }: {
  canImport?: boolean; canCreate?: boolean; canUpdate?: boolean; canDelete?: boolean; canQueueCatalog?: boolean;
}) {
  const [response, setResponse] = useState<ProductListResponse>({
    items: [], pagination: emptyPagination, facets: { statuses: [], categories: [], brands: [] },
  });
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("ALL");
  const [category, setCategory] = useState("");
  const [sortBy, setSortBy] = useState("updatedAt");
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [editingId, setEditingId] = useState<string | "new" | null>(null);
  const [managedCategories, setManagedCategories] = useState<string[]>([]);
  const [showCsv, setShowCsv] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [bulkStatus, setBulkStatus] = useState<ProductStatus>("ACTIVE");
  const [applying, setApplying] = useState(false);
  const [actionError, setActionError] = useState("");
  const listRevision = useRef(0);
  const authenticated = typeof window !== "undefined" && Boolean(sessionStorage.getItem("pikaanghana_commerce_access_token"));

  const load = useCallback(async () => {
    const revision = ++listRevision.current;
    if (!authenticated) { setLoading(false); return; }
    setLoading(true); setError("");
    try {
      const params = new URLSearchParams({ search, status, sortBy, sortOrder: sortBy === "name" ? "asc" : "desc", page: String(page), limit: "25" });
      if (category) params.set("category", category);
      const result = await commerceApi<ProductListResponse>(`/api/v1/admin/products?${params}`);
      if (listRevision.current !== revision) return;
      setResponse(result);
      if (page > Math.max(1, result.pagination.totalPages)) setPage(Math.max(1, result.pagination.totalPages));
    } catch (reason) {
      if (listRevision.current === revision) setError(reason instanceof Error ? reason.message : "Products could not be loaded");
    } finally { if (listRevision.current === revision) setLoading(false); }
  }, [authenticated, category, page, search, sortBy, status]);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 250);
    return () => { window.clearTimeout(timer); listRevision.current += 1; };
  }, [load]);

  useEffect(() => {
    if (!authenticated || !editingId) return;
    const controller = new AbortController();
    void commerceApi<CatalogCategory[]>("/api/v1/admin/category-hierarchy", { signal: controller.signal }).then(result => {
      if (!controller.signal.aborted && Array.isArray(result)) setManagedCategories(result.map(category => category.name));
    }).catch(() => {});
    return () => controller.abort();
  }, [authenticated, editingId]);

  const applyStatus = async () => {
    if (!canUpdate || !selected.length || applying || loading || (bulkStatus === "ARCHIVED" && !canDelete)) return;
    const products = response.items.filter(item => selected.includes(item.id)).map(({ id, updatedAt }) => ({ id, updatedAt }));
    if (products.length !== selected.length) return;
    if (bulkStatus === "ARCHIVED" && !window.confirm(`Archive ${products.length} selected ${products.length === 1 ? "product" : "products"}?`)) return;
    setApplying(true); setActionError("");
    try {
      const result = await commerceApi<{ changed: number }>("/api/v1/admin/products/bulk-status", { method: "PATCH", body: JSON.stringify({ status: bulkStatus, products }) });
      const count = result.changed;
      toast.success(count ? `${count} ${count === 1 ? "product" : "products"} updated` : "Selected products already have this status");
      notifyStoreCatalogChanged();
      setSelected([]);
      await load();
    } catch (reason) {
      setActionError(reason instanceof Error ? reason.message : "The selected products could not be updated");
      // Preserve a valid selection to let staff remove an ineligible product and retry.
    } finally { setApplying(false); }
  };

  if (!authenticated) return <AuthRequired />;
  if (editingId) return <ProductEditor key={editingId} productId={editingId} categories={[...new Set([...managedCategories, ...response.facets.categories.map(item => item.value)])]}
    canDuplicate={canCreate} canEdit={editingId === "new" ? canCreate : canUpdate} canDelete={canDelete}
    onDuplicate={setEditingId} onClose={() => { setEditingId(null); void load(); }} />;

  const activeCount = response.facets.statuses.find((item) => item.value === "ACTIVE")?.count || 0;
  const draftCount = response.facets.statuses.find((item) => item.value === "DRAFT")?.count || 0;
  const archivedCount = response.facets.statuses.find((item) => item.value === "ARCHIVED")?.count || 0;
  return (
    <div className="catalog-workspace">
      <div className="editor-top catalog-heading">
        <div><p className="portal-eyebrow">Catalog</p><h2>Products</h2><span>Manage products, options, variants, pricing, media and availability.</span></div>
        <div className="catalog-csv-actions">
          <button className="secondary" type="button" aria-expanded={showCsv} onClick={() => setShowCsv(open => !open)}>Catalog CSV</button>
          {canCreate && <button className="primary" type="button" onClick={() => setEditingId("new")}><Plus /> Add product</button>}
        </div>
      </div>
      {showCsv && <AdminCatalogCsv filters={{ search: search.trim().slice(0, 200), status, category }} canImport={canImport} canQueue={canQueueCatalog} onImported={() => { notifyStoreCatalogChanged(); void load(); }} />}
      <div className="catalog-summary">
        <article className="panel"><Package /><span><small>All products</small><b>{response.pagination.total}</b></span></article>
        <article className="panel"><CheckCircle2 /><span><small>Active</small><b>{activeCount}</b></span></article>
        <article className="panel"><Layers3 /><span><small>Draft</small><b>{draftCount}</b></span></article>
        <article className="panel"><Archive /><span><small>Archived</small><b>{archivedCount}</b></span></article>
      </div>
      <section className="panel catalog-browser">
        <div className="catalog-tabs" role="tablist" aria-label="Product status">
          {["ALL", "ACTIVE", "DRAFT", "ARCHIVED"].map((value) => <button type="button" role="tab" aria-selected={status === value} className={status === value ? "active" : ""} key={value} disabled={applying} onClick={() => { setSelected([]); setStatus(value); setPage(1); }}>{value === "ALL" ? "All" : value[0] + value.slice(1).toLowerCase()}</button>)}
        </div>
        <div className="catalog-toolbar">
          <label><Search /><input value={search} disabled={applying} onChange={(event) => { setSelected([]); setSearch(event.target.value); setPage(1); }} placeholder="Search products, SKU, category or brand" aria-label="Search products" /></label>
          <select value={category} disabled={applying} onChange={(event) => { setSelected([]); setCategory(event.target.value); setPage(1); }} aria-label="Filter by category"><option value="">All categories</option>{response.facets.categories.map((item) => <option key={item.value} value={item.value}>{item.value} ({item.count})</option>)}</select>
          <select value={sortBy} disabled={applying} onChange={(event) => { setSelected([]); setSortBy(event.target.value); setPage(1); }} aria-label="Sort products"><option value="updatedAt">Recently updated</option><option value="name">Product name</option><option value="inventory">Inventory</option></select>
          <button type="button" className="secondary catalog-refresh" onClick={() => { setSelected([]); void load(); }} disabled={loading || applying} aria-label="Refresh products"><RefreshCw className={loading ? "spin" : ""} /></button>
        </div>
        {actionError && <p className="catalog-alert" role="alert"><AlertTriangle />{actionError}</p>}
        {canUpdate && selected.length > 0 && <div className="catalog-bulk-actions">
          <span role="status">{selected.length} selected</span>
          <select aria-label="Status for selected products" value={bulkStatus} disabled={applying || loading} onChange={event => setBulkStatus(event.target.value as ProductStatus)}>
            <option value="ACTIVE">Publish</option><option value="DRAFT">Move to draft</option>{canDelete && <option value="ARCHIVED">Archive</option>}
          </select>
          <button type="button" className="primary" disabled={applying || loading} onClick={() => void applyStatus()}>{applying ? "Applying…" : "Apply to selected"}</button>
          <button type="button" className="secondary" disabled={applying} onClick={() => setSelected([])}>Clear selection</button>
        </div>}
        {error ? (
          <div className="catalog-state"><AlertTriangle /><h3>Products could not be loaded</h3><p>{error}</p><button className="secondary" type="button" onClick={() => void load()}>Try again</button></div>
        ) : loading && !response.items.length ? (
          <div className="catalog-state"><RefreshCw className="spin" /><h3>Loading products…</h3></div>
        ) : response.items.length ? (
          <div className="catalog-table-wrap" aria-busy={loading}>
            <table className="catalog-table"><thead><tr>{canUpdate && <th scope="col"><input type="checkbox" aria-label="Select products on this page" disabled={loading || applying} checked={response.items.every(item => selected.includes(item.id))}
              onChange={event => setSelected(event.target.checked ? response.items.map(item => item.id) : [])} ref={element => { if (element) element.indeterminate = selected.length > 0 && selected.length < response.items.length; }} /></th>}<th>Product</th><th>Status</th><th>Inventory</th><th>Variants</th><th>Price</th><th>Updated</th><th /></tr></thead>
              <tbody>{response.items.map((product) => <tr key={product.id}>
                {canUpdate && <td><input type="checkbox" aria-label={`Select ${product.name}`} disabled={loading || applying} checked={selected.includes(product.id)}
                  onChange={event => { const checked = event.target.checked; setSelected(current => checked ? [...current, product.id] : current.filter(id => id !== product.id)); }} /></td>}
                <td><button type="button" className="catalog-product-cell" disabled={applying} onClick={() => { setSelected([]); setEditingId(product.id); }}>{imageUrl(product) ? <img src={imageUrl(product)} alt={typeof product.thumbnail === "object" ? product.thumbnail?.alt || "" : ""} /> : <span><ImagePlus /></span>}<i><b>{product.name}</b><small>{product.category}{product.brand ? ` · ${product.brand}` : ""}</small></i></button></td>
                <td><span className={`catalog-status ${product.status.toLowerCase()}`}>{product.status[0] + product.status.slice(1).toLowerCase()}</span></td>
                <td><b className={product.available <= 5 ? "catalog-low" : ""}>{product.available} available</b><small>{product.totalOnHand} on hand · {product.totalReserved} reserved</small></td>
                <td>{product.activeVariantCount} / {product.variantCount}</td>
                <td>{product.priceRange.min === product.priceRange.max ? money(product.priceRange.min) : `${money(product.priceRange.min)} – ${money(product.priceRange.max)}`}</td>
                <td>{formatDate(product.updatedAt)}</td>
                <td><button type="button" aria-label={`${canUpdate ? "Edit" : "View"} ${product.name}`} disabled={applying} onClick={() => { setSelected([]); setEditingId(product.id); }}><ChevronRight /></button></td>
              </tr>)}</tbody>
            </table>
          </div>
        ) : (
          <div className="catalog-state"><Search /><h3>No matching products</h3><p>{search || category || status !== "ALL" ? "Try clearing a search or filter." : canCreate ? "Create your first product to begin selling." : "Products will appear here when added to the catalog."}</p>{canCreate && !search && !category && status === "ALL" && <button className="primary" type="button" onClick={() => setEditingId("new")}><Plus /> Add product</button>}</div>
        )}
        <PaginationBar pagination={response.pagination} loading={loading || applying} onPage={next => { setSelected([]); setPage(next); }} noun="products" />
      </section>
    </div>
  );
}

function PaginationBar({ pagination, loading, onPage, noun }: { pagination: Pagination; loading: boolean; onPage: (page: number) => void; noun: string }) {
  const pages = Math.max(1, pagination.totalPages);
  const start = pagination.total ? (pagination.page - 1) * pagination.limit + 1 : 0;
  const end = Math.min(pagination.total, pagination.page * pagination.limit);
  return <nav className="catalog-pagination" aria-label={`${noun} pages`}><small>{pagination.total ? `${start}–${end} of ${pagination.total} ${noun}` : `0 ${noun}`}</small><span><button type="button" disabled={loading || pagination.page <= 1} onClick={() => onPage(Math.max(1, pagination.page - 1))}><ChevronLeft /> Previous</button><b>Page {pagination.page} of {pages}</b><button type="button" disabled={loading || pagination.page >= pages} onClick={() => onPage(Math.min(pages, pagination.page + 1))}>Next <ChevronRight /></button></span></nav>;
}

export function ProductEditor({ productId, categories, onClose, canEdit = true, canDuplicate = true, canDelete = true, onDuplicate }: {
  productId: string | "new"; categories: string[]; onClose: () => void; canEdit?: boolean; canDuplicate?: boolean; canDelete?: boolean; onDuplicate?: (id: string) => void;
}) {
  const isNew = productId === "new";
  const [draft, setDraft] = useState<ProductDraft>(() => freshDraft());
  const [type, setType] = useState<ProductType>("standard");
  const [loading, setLoading] = useState(!isNew);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [specifications, setSpecifications] = useState("");
  const [files, setFiles] = useState<QueuedImage[]>([]);
  const [linkedImages, setLinkedImages] = useState<LinkedProductImage[]>([]);
  const [uploadMessage, setUploadMessage] = useState("");
  const [slugTouched, setSlugTouched] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const inventoryAdjustmentKeys = useRef(new Map<string, { delta: number; key: string }>());
  const persistedProductId = useRef<string | undefined>(isNew ? undefined : productId);
  const saveInFlight = useRef(false);
  const duplicateKey = useRef<{ updatedAt: string; id: string } | null>(null);
  const storage = useMediaStorage();

  const load = useCallback(async () => {
    if (isNew) return;
    setLoading(true); setError("");
    try {
      const product = await commerceApi<ProductDetail>(`/api/v1/admin/products/${productId}`);
      persistedProductId.current = product.id;
      setDraft(detailToDraft(product));
      setLinkedImages([]);
      inventoryAdjustmentKeys.current.clear();
      setType(inferType(product));
      setSpecifications(Object.entries(product.specifications).map(([key, value]) => `${key}: ${value}`).join("\n"));
      setSlugTouched(true);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Product could not be loaded"); }
    finally { setLoading(false); }
  }, [isNew, productId]);

  useEffect(() => { void load(); }, [load]);

  const updateDraft = <K extends keyof ProductDraft>(key: K, value: ProductDraft[K]) => setDraft((current) => ({ ...current, [key]: value }));
  const updatePresentation = (patch: Partial<ProductPresentation>) => setDraft(current => ({ ...current, presentation: { ...current.presentation, ...patch } }));
  const updateVariant = (localKey: string, patch: Partial<EditorVariant>) => setDraft((current) => ({ ...current, variants: current.variants.map((variant) => variant.localKey === localKey ? { ...variant, ...patch, inventory: patch.inventory ? { ...patch.inventory } : variant.inventory } : variant) }));

  const applyOptions = (nextOptions: VariantOption[], selectedType = type) => {
    const clean = nextOptions.map((option) => ({ name: option.name.trim(), values: [...new Set(option.values.map((value) => value.trim()).filter(Boolean))] })).filter((option) => option.name);
    setDraft((current) => {
      const oldByKey = new Map<string, EditorVariant>();
      for (const variant of current.variants) {
        const key = optionKey(variant.attributes, current.options);
        const saved = oldByKey.get(key);
        if (!saved || (!saved.active && variant.active)) oldByKey.set(key, variant);
      }
      const base = current.variants.find((variant) => variant.active) || current.variants[0];
      const nextActive = combinations(clean).map((attributes, index) => {
        const existing = oldByKey.get(optionKey(attributes, clean));
        if (existing) return { ...existing, active: true, attributes, title: Object.values(attributes).join(" / ") || "Default" };
        return {
          localKey: crypto.randomUUID(), sku: makeSku(selectedType, index), title: Object.values(attributes).join(" / ") || "Default",
          price: base?.price || 0, mrp: base?.mrp || 0, active: true, attributes, weightGrams: base?.weightGrams || 500,
          inventory: { ...defaultInventory }, originalOnHand: 0,
        };
      });
      const retainedInactive = current.variants.filter((variant) => variant.id && !nextActive.some((active) => active.id === variant.id)).map((variant) => ({ ...variant, active: false }));
      return { ...current, options: clean, variants: [...nextActive, ...retainedInactive] };
    });
  };

  const chooseType = (nextType: ProductType) => {
    setType(nextType);
    applyOptions(productTypeTemplates[nextType].options.map((option) => ({ ...option, values: [...option.values] })), nextType);
  };

  const colourOption = draft.options.find(option => isColourOption(option.name));
  const colours = colourOption?.values ?? [];
  const setSwatch = (name: string, hex: string) => {
    const entries = Object.entries(draft.presentation?.colourSwatches ?? {}).filter(([key]) => key.toLowerCase() !== name.toLowerCase());
    updatePresentation({ colourSwatches: { ...Object.fromEntries(entries), [name]: hex } });
  };
  const changeColours = (values: string[]) => {
    const name = colourOption?.name ?? "Colour";
    const options = colourOption
      ? draft.options.flatMap(option => option === colourOption ? (values.length ? [{ name, values }] : []) : [option])
      : [...draft.options, { name, values }];
    // Adding the first shade or removing the last is a one-to-one change.
    // Preserve the existing SKU, media references, inventory and price.
    if (!colourOption || !values.length) {
      setDraft(current => ({ ...current, options, variants: current.variants.map(variant => {
        if (!variant.active) return variant;
        const attributes = { ...variant.attributes };
        if (values.length) attributes[name] = values[0];
        else delete attributes[name];
        return { ...variant, attributes, title: Object.values(attributes).join(" / ") || "Default" };
      }) }));
    } else {
      // Keep sparse size ranges and inactive combinations intact.
      setDraft(current => {
        const added = values.find(value => !colours.includes(value));
        if (!added) {
          const variants = current.variants.flatMap(variant => {
            if (!variant.active || values.includes(variant.attributes[name])) return [variant];
            return variant.id ? [{ ...variant, active: false }] : [];
          });
          return { ...current, options, variants };
        }
        const variants = [...current.variants];
        const combinations = new Set<string>();
        for (const source of current.variants) {
          if (!source.active) continue;
          const attributes = { ...source.attributes, [name]: added };
          const key = optionKey(attributes, options);
          if (combinations.has(key)) continue;
          combinations.add(key);
          const previous = variants.findIndex(item => optionKey(item.attributes, options) === key);
          if (previous >= 0) {
            variants[previous] = { ...variants[previous], active: true };
          } else {
            variants.push({
              localKey: crypto.randomUUID(), sku: makeSku(type, variants.length),
              title: Object.values(attributes).join(" / "), attributes, active: true,
              price: source.price, mrp: source.mrp, weightGrams: source.weightGrams,
              inventory: { ...defaultInventory }, originalOnHand: 0,
            });
          }
        }
        return { ...current, options, variants };
      });
    }
  };
  const addOption = () => applyOptions([...draft.options, { name: `Option ${draft.options.length + 1}`, values: ["Value 1"] }], "custom");
  const changeOption = (index: number, patch: Partial<VariantOption>) => {
    const next = draft.options.map((option, optionIndex) => optionIndex === index ? { ...option, ...patch } : option);
    applyOptions(next, type);
  };

  const validationError = useMemo(() => {
    if (draft.name.trim().length < 2) return "Enter a product name.";
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(draft.slug)) return "Enter a valid URL handle using lowercase letters, numbers and hyphens.";
    if (draft.description.trim().length < 10) return "Add a product description of at least 10 characters.";
    const invalidLimit = purchaseLimits.find(({ key }) => !validLimit(draft[key]));
    if (invalidLimit) return `${invalidLimit.label} must be a whole number from 1 to 100,000 or blank.`;
    if (draft.category.trim().length < 2) return "Choose or enter an item category.";
    const active = draft.variants.filter((variant) => variant.active);
    if (draft.variants.length > 200) return "Keep up to 200 variants including inactive entries.";
    if (!active.length) return "At least one active variant is required.";
    if (new Set(active.map((variant) => variant.sku.trim().toLowerCase())).size !== active.length) return "Every active variant needs a unique SKU.";
    if (active.some((variant) => variant.sku.trim().length < 3)) return "Every active variant needs a SKU of at least 3 characters.";
    if (active.some((variant) => variant.price <= 0 || variant.mrp < variant.price)) return "Variant prices must be positive and MRP cannot be below selling price.";
    if (active.some((variant) => !Number.isInteger(variant.inventory.onHand) || variant.inventory.onHand < variant.inventory.reserved)) return "On-hand stock must be a whole number and cannot be below reserved stock.";
    if (draft.variants.some(variant => variant.barcode && !/^[A-Za-z0-9][A-Za-z0-9-]{0,63}$/.test(variant.barcode))) return "Barcodes must use up to 64 letters, digits or hyphens.";
    const barcodes = draft.variants.flatMap(variant => variant.barcode ? [variant.barcode.toLowerCase()] : []);
    if (new Set(barcodes).size !== barcodes.length) return "Each variant barcode must be unique.";
    if (draft.variants.some(variant => variant.dimensions && Object.values(variant.dimensions).some(mm => !Number.isInteger(mm) || mm < 1 || mm > 10_000))) return "Enter all three package dimensions in whole millimetres, or leave them blank.";
    if (draft.variants.some(variant => variant.unitCost != null && (variant.unitCost < 0 || variant.unitCost > 99_999_999.99 || Math.abs(variant.unitCost * 100 - Math.round(variant.unitCost * 100)) > 0.00001))) return "Enter unit cost in rupees with up to two decimal places.";
    return "";
  }, [draft]);

  const productPayload = (current: ProductDraft) => ({
    name: current.name.trim(), slug: current.slug, description: current.description.trim(), category: current.category.trim(),
    brand: current.brand?.trim() || undefined, status: current.status, taxRate: Number(current.taxRate), hsnCode: current.hsnCode?.trim() || undefined,
    specifications: Object.fromEntries(specifications.split("\n").map((line) => line.split(":")) .map(([key, ...value]) => [key?.trim(), value.join(":").trim()]).filter(([key, value]) => key && value)),
    seoTitle: current.seoTitle?.trim() || undefined, seoDescription: current.seoDescription?.trim() || undefined,
    presentation: current.presentation ? { ...current.presentation,
      colourSwatches: Object.fromEntries(Object.entries(current.presentation.colourSwatches ?? {}).filter(([label]) =>
        current.variants.some(variant => variant.active && Object.entries(variant.attributes).some(([name, value]) =>
          isColourOption(name) && value.toLowerCase() === label.toLowerCase())))),
      tags: current.presentation.tags?.map(tag => tag.trim()).filter(Boolean) } : undefined,
    maxPerOrder: current.maxPerOrder ? Number(current.maxPerOrder) : null,
    maxPerCustomer: current.maxPerCustomer ? Number(current.maxPerCustomer) : null,
    storefrontEnabled: current.storefrontEnabled,
    publishAt: current.publishAt,
    expectedUpdatedAt: current.updatedAt,
    media: [
      ...current.media.map((media, position) => ({ ...media, position, colour: media.colour || undefined, variantId: media.variantId || undefined })),
      ...linkedImages.map((image, index) => ({ url: image.url, alt: image.alt, type: image.type, colour: image.colour, position: current.media.length + index })),
    ],
    variants: current.variants.map((variant) => ({
      ...(variant.id ? { id: variant.id } : {}), sku: variant.sku.trim(), title: variant.title.trim(), price: Number(variant.price), mrp: Number(variant.mrp), active: variant.active,
      stock: variant.id ? variant.originalOnHand : variant.inventory.onHand, reserved: variant.inventory.reserved, attributes: variant.attributes, weightGrams: Number(variant.weightGrams),
      barcode: variant.barcode, dimensions: variant.dimensions, unitCost: variant.unitCost,
    })),
  });

  const save = async () => {
    if (saveInFlight.current) return;
    if (validationError) { setError(validationError); return; }
    if ([...draft.media, ...files, ...linkedImages].some(item => item.colour && !activeColours(draft).includes(item.colour))) {
      setError("A photo belongs to a removed colour. Reassign or remove it in Media before saving.");
      return;
    }
    if (draft.media.length + files.length + linkedImages.length > 30) { setError("A product can have up to 30 images. Remove an image before saving."); return; }
    saveInFlight.current = true;
    setSaving(true); setError(""); setUploadMessage("");
    const snapshot = draft;
    const queuedFiles = [...files];
    let changed = false;
    try {
      const existingId = persistedProductId.current || snapshot.id;
      const saved = await commerceApi<ProductDetail>(existingId ? `/api/v1/admin/products/${existingId}` : "/api/v1/admin/products", { method: existingId ? "PUT" : "POST", body: JSON.stringify(productPayload(snapshot)) });
      persistedProductId.current = saved.id;
      changed = true;
      // Acknowledge metadata and generated IDs before any later request can fail.
      // Existing inventory targets stay separate from the metadata response.
      let acknowledged: ProductDraft = {
        ...snapshot, id: saved.id, updatedAt: saved.updatedAt, media: saved.media,
        variants: saved.variants.map(variant => {
          const local = snapshot.variants.find(item => item.id === variant.id || item.sku.trim().toLowerCase() === variant.sku.toLowerCase());
          const pendingInventory = Boolean(local?.id && local.inventory.onHand !== local.originalOnHand);
          return {
            ...variant, localKey: local?.localKey || variant.id || crypto.randomUUID(),
            inventory: pendingInventory && local ? { ...variant.inventory, onHand: local.inventory.onHand, available: local.inventory.onHand - variant.inventory.reserved } : { ...variant.inventory },
            originalOnHand: pendingInventory && local ? local.originalOnHand : variant.inventory.onHand,
          };
        }),
      };
      setDraft(acknowledged);
      setLinkedImages([]);
      const adjustments = acknowledged.variants.filter((variant) => variant.id && variant.inventory.onHand !== variant.originalOnHand);
      for (const variant of adjustments) {
        const variantId = variant.id!;
        const delta = variant.inventory.onHand - variant.originalOnHand;
        const previousOperation = inventoryAdjustmentKeys.current.get(variantId);
        const operation = previousOperation?.delta === delta
          ? previousOperation
          : { delta, key: crypto.randomUUID() };
        inventoryAdjustmentKeys.current.set(variantId, operation);
        const adjusted = await commerceApi<AdjustmentResponse>(`/api/v1/admin/inventory/${variantId}`, {
          method: "PATCH", headers: { "Idempotency-Key": operation.key },
          body: JSON.stringify({ quantity: delta, reason: "Stock correction from product editor" }),
        });
        acknowledged = {
          ...acknowledged,
          variants: acknowledged.variants.map((currentVariant) => currentVariant.id === variantId ? {
            ...currentVariant,
            inventory: { ...currentVariant.inventory, ...adjusted.inventory },
            originalOnHand: adjusted.inventory.onHand,
          } : currentVariant),
        };
        setDraft(acknowledged);
        inventoryAdjustmentKeys.current.delete(variantId);
      }
      const uploadErrors: string[] = [];
      if (queuedFiles.length && !storage.uploadsEnabled) uploadErrors.push("Uploads are unavailable. Queued files were kept; check the image storage settings and try again.");
      else for (let index = 0; index < queuedFiles.length; index++) {
        const queued = queuedFiles[index]!;
        const { file, colour } = queued;
        setUploadMessage(`Converting and uploading image ${index + 1} of ${queuedFiles.length}…`);
        const body = new FormData(); body.append("image", file); body.append("alt", [snapshot.name, colour, "product image"].filter(Boolean).join(" ").slice(0, 200)); body.append("position", String(acknowledged.media.length));
        if (colour) body.append("colour", colour);
        try {
          const uploaded = await commerceApi<{ media: ProductMedia }>(`/api/v1/admin/products/${saved.id}/media/upload`, { method: "POST", body });
          acknowledged = { ...acknowledged, media: [...acknowledged.media.filter(media => media.id !== uploaded.media.id), uploaded.media].sort((left, right) => left.position - right.position) };
          setDraft(acknowledged);
          setFiles(current => {
            const remaining = [...current];
            const position = remaining.indexOf(queued);
            if (position >= 0) remaining.splice(position, 1);
            return remaining;
          });
        }
        catch (reason) { uploadErrors.push(`${file.name}: ${reason instanceof Error ? reason.message : "upload failed"}`); }
      }
      let latest: ProductDetail;
      try { latest = await commerceApi<ProductDetail>(`/api/v1/admin/products/${saved.id}`); }
      catch (reason) {
        const message = reason instanceof Error ? reason.message : "Latest details could not be reloaded";
        setError(`Product saved, but latest details could not be reloaded: ${message}. Confirmed uploads were kept; retry to continue.${uploadErrors.length ? ` ${uploadErrors.join("; ")}` : ""}`);
        toast.warning("Product saved; latest details could not be refreshed");
        return;
      }
      setDraft(detailToDraft(latest)); inventoryAdjustmentKeys.current.clear(); setSpecifications(Object.entries(latest.specifications).map(([key, value]) => `${key}: ${value}`).join("\n")); setUploadMessage("");
      if (uploadErrors.length) { setError(`Product saved, but ${uploadErrors.length} image upload${uploadErrors.length === 1 ? "" : "s"} failed: ${uploadErrors.join("; ")}`); toast.warning("Product saved with image upload errors"); }
      else { toast.success(existingId ? "Product updated" : "Product created"); if (isNew) onClose(); }
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Product could not be saved"); }
    finally { if (changed) notifyStoreCatalogChanged(); saveInFlight.current = false; setSaving(false); setUploadMessage(""); }
  };

  const archive = async () => {
    if (!draft.id || !canDelete || saving || !window.confirm(`Archive “${draft.name}”? It will be hidden from the storefront.`)) return;
    setSaving(true); setError("");
    try { await commerceApi(`/api/v1/admin/products/${draft.id}`, { method: "DELETE" }); notifyStoreCatalogChanged(); toast.success("Product archived"); onClose(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Product could not be archived"); }
    finally { setSaving(false); }
  };

  const duplicate = async () => {
    if (!draft.id || !draft.updatedAt || !canDuplicate || !onDuplicate || saving) return;
    const updatedAt = draft.updatedAt;
    if (!duplicateKey.current || duplicateKey.current.updatedAt !== updatedAt) duplicateKey.current = { updatedAt, id: crypto.randomUUID() };
    setSaving(true); setError("");
    try {
      const result = await commerceApi<{ id: string }>(`/api/v1/admin/products/${draft.id}/duplicate`, { method: "POST", body: JSON.stringify({ requestId: duplicateKey.current.id, updatedAt }) });
      notifyStoreCatalogChanged(); toast.success("Draft copy created with zero stock"); onDuplicate(result.id);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Product could not be duplicated"); }
    finally { setSaving(false); }
  };

  const removeProduct = async () => {
    if (!draft.id || !draft.updatedAt || draft.status !== "ARCHIVED" || !canDelete || saving ||
      !window.confirm(`Permanently delete “${draft.name}”? This cannot be undone.`)) return;
    setSaving(true); setError("");
    try {
      await commerceApi(`/api/v1/admin/products/${draft.id}/permanent`, { method: "DELETE", body: JSON.stringify({ updatedAt: draft.updatedAt }) });
      notifyStoreCatalogChanged(); toast.success("Product deleted"); onClose();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Product could not be deleted"); }
    finally { setSaving(false); }
  };

  const removeVariant = async (variant: EditorVariant) => {
    if (!draft.id || !draft.updatedAt || !variant.id || variant.active || !canDelete || saving ||
      !window.confirm(`Permanently delete variant “${variant.sku}”?`)) return;
    setSaving(true); setError("");
    try {
      const result = await commerceApi<{ id: string; updatedAt: string }>(`/api/v1/admin/products/${draft.id}/variants/${variant.id}`, {
        method: "DELETE", body: JSON.stringify({ updatedAt: draft.updatedAt }),
      });
      setDraft(current => ({ ...current, updatedAt: result.updatedAt, variants: current.variants.filter(item => item.id !== result.id) }));
      notifyStoreCatalogChanged();
      toast.success("Inactive variant deleted");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Variant could not be deleted"); }
    finally { setSaving(false); }
  };

  const reorderMedia = async (index: number, direction: -1 | 1) => {
    if (!draft.id) return;
    const target = index + direction; if (target < 0 || target >= draft.media.length) return;
    const next = [...draft.media]; [next[index], next[target]] = [next[target]!, next[index]!];
    setSaving(true); setError("");
    try {
      await commerceApi(`/api/v1/admin/products/${draft.id}/media/order`, { method: "PUT", body: JSON.stringify({ mediaIds: next.map((media) => media.id) }) });
      notifyStoreCatalogChanged();
      const saved = await commerceApi<ProductDetail>(`/api/v1/admin/products/${draft.id}`);
      setDraft(current => ({ ...current, media: next.map((item, position) => ({ ...item, position })), updatedAt: saved.updatedAt })); toast.success("Media order updated");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Image order could not be updated"); }
    finally { setSaving(false); }
  };

  const updateMedia = async (media: ProductMedia) => {
    if (!draft.id) return;
    setSaving(true); setError("");
    try { await commerceApi(`/api/v1/admin/products/${draft.id}/media/${media.id}`, { method: "PATCH", body: JSON.stringify({ alt: media.alt, colour: media.colour || null, variantId: media.variantId || null }) }); const saved = await commerceApi<ProductDetail>(`/api/v1/admin/products/${draft.id}`); setDraft(current => ({ ...current, updatedAt: saved.updatedAt })); notifyStoreCatalogChanged(); toast.success("Media details updated"); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Image details could not be updated"); }
    finally { setSaving(false); }
  };

  const removeMedia = async (media: ProductMedia) => {
    if (!draft.id || !window.confirm("Detach this image from the product? The published file will be retained.")) return;
    setSaving(true); setError("");
    try { await commerceApi(`/api/v1/admin/products/${draft.id}/media/${media.id}`, { method: "DELETE" }); const saved = await commerceApi<ProductDetail>(`/api/v1/admin/products/${draft.id}`); notifyStoreCatalogChanged(); setDraft(current => ({ ...current, media: current.media.filter(item => item.id !== media.id), updatedAt: saved.updatedAt })); toast.success("Media detached. Published file retained."); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Image could not be removed"); }
    finally { setSaving(false); }
  };

  if (loading) return <div className="catalog-state panel"><RefreshCw className="spin" /><h3>Loading product…</h3></div>;
  if (error && !draft.id && !isNew) return <div className="catalog-state panel"><AlertTriangle /><h3>Product could not be opened</h3><p>{error}</p><span><button type="button" className="secondary" onClick={onClose}>Back</button><button type="button" className="primary" onClick={() => void load()}>Try again</button></span></div>;

  const activeVariants = draft.variants.filter((variant) => variant.active);
  return (
    <div className="product-admin-editor">
      <div className="editor-top product-editor-heading"><div><button type="button" className="catalog-back" onClick={onClose} disabled={saving}><ArrowLeft /> Products</button><p className="portal-eyebrow">{draft.id ? draft.status : "New product"}</p><h2>{draft.id ? draft.name : "Add product"}</h2><span>{draft.id ? `Saved product · ${activeVariants.length} active variants` : "Create a flexible product with inventory tracked per variant."}</span></div><div>
        {draft.id && onDuplicate && canDuplicate && <button type="button" className="secondary" onClick={() => void duplicate()} disabled={saving}><Copy /> Duplicate as draft</button>}
        {draft.id && canDelete && (draft.status === "ARCHIVED" ? <button type="button" className="secondary danger" onClick={() => void removeProduct()} disabled={saving}><Trash2 /> Delete permanently</button> : <button type="button" className="secondary danger" onClick={() => void archive()} disabled={saving}><Archive /> Archive</button>)}
        {canEdit && <button type="button" className="primary" onClick={() => void save()} disabled={saving || Boolean(validationError)}>{saving ? <RefreshCw className="spin" /> : <Save />}{saving ? "Saving…" : "Save"}</button>}
      </div></div>
      {(error || validationError) && <p className="catalog-alert" role="alert"><AlertTriangle />{error || validationError}</p>}
      <fieldset disabled={saving || !canEdit} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}><div className="product-admin-layout">
        <div className="product-admin-main">
          <section className="panel product-admin-card"><header><div><h3>Product information</h3><p>The customer-facing title, description and item classification.</p></div></header>
            <label>Title<input value={draft.name} onChange={(event) => { const name = event.target.value; setDraft((current) => ({ ...current, name, slug: slugTouched ? current.slug : slugify(name) })); }} placeholder="e.g. Handloom wrap dress" /></label>
            <AdminProductDescription value={draft.description} formatted={draft.presentation?.descriptionFormat === "formatted"} onChange={value => updateDraft("description", value)} onFormat={formatted => updatePresentation({ descriptionFormat: formatted ? "formatted" : "plain" })} />
            <div className="product-form-grid"><label>Item type / category<input list="admin-product-categories" value={draft.category} onChange={(event) => updateDraft("category", event.target.value)} placeholder="e.g. Dresses or Kurtas & Sets" /><datalist id="admin-product-categories">{categories.map((item) => <option value={item} key={item} />)}</datalist></label><label>Brand / vendor<input value={draft.brand || ""} onChange={(event) => updateDraft("brand", event.target.value)} placeholder="Store brand" /></label></div>
            {canEdit && <LocalCatalogAssistant key={draft.id || "draft"} id={draft.id} name={draft.name} category={draft.category} details={draft.description}
              relatedIds={draft.presentation?.relationships?.related ?? []} onRelated={related => updatePresentation({ relationships: { ...draft.presentation?.relationships, related } })} onApply={value => {
              updateDraft("description", value); updatePresentation({ descriptionFormat: "plain" });
            }} />}
          </section>
          {draft.id && <AdminRecordHistory key={draft.id} kind="product" id={draft.id} />}
          <AdminProductPresentation productId={draft.id} value={draft.presentation ?? {}} onChange={updatePresentation} />

          <section className="panel product-admin-card"><header><div><h3>Selling model</h3><p>Start with a template, then customize the option names and values.</p></div></header><div className="product-type-grid">{(Object.keys(productTypeTemplates) as ProductType[]).map((item) => <button type="button" key={item} className={type === item ? "active" : ""} onClick={() => chooseType(item)}><b>{item === "apparel" ? "L · XL" : item === "custom" ? "+" : "1"}</b><span>{productTypeTemplates[item].label}</span><small>{productTypeTemplates[item].description}</small></button>)}</div></section>
          <section className="panel product-admin-card"><header><div><h3>Options</h3><p>Every combination becomes a controlled sellable variant.</p></div><button type="button" className="secondary" onClick={addOption} disabled={draft.options.length >= 3}><Plus /> Add option</button></header>{draft.options.length ? <div className="product-options">{draft.options.map((option, index) => option === colourOption ? <p key={index}>Manage {option.name} below.</p> : <div key={index}><label>Option name<input value={option.name} onChange={(event) => changeOption(index, { name: event.target.value })} /></label><label>Values<input value={option.values.join(", ")} onChange={(event) => changeOption(index, { values: event.target.value.split(",") })} aria-label={`${option.name} values`} /></label><button type="button" aria-label={`Remove ${option.name}`} onClick={() => applyOptions(draft.options.filter((_, itemIndex) => itemIndex !== index), type)}><X /></button></div>)}</div> : <p className="product-empty-inline">One standard variant; no customer selection required.</p>}</section>
          <ProductColours values={colours} colours={draft.presentation?.colourSwatches}
            blocked={(!colourOption && draft.options.length >= 3) || colours.length >= 20 ||
              (colours.length + 1) * draft.options.filter(option => option !== colourOption).reduce((total, option) => total * option.values.length, 1) > 200}
            onAdd={(name, hex) => { changeColours([...colours, name]); setSwatch(name, hex); }}
            onChange={setSwatch}
            onRemove={name => changeColours(colours.filter(value => value !== name))} />
          <ProductMediaEditor draft={draft} files={files} linkedImages={linkedImages} onLinkedImages={setLinkedImages} saving={saving} uploadMessage={uploadMessage} fileInput={fileInput} onFiles={setFiles} onDraft={setDraft} onReorder={reorderMedia} onUpdate={updateMedia} onRemove={removeMedia} storage={storage} />
          <section className="panel product-admin-card">
            <header><div><h3>Purchase limits</h3>
              <p id="product-limit-help">Count all sizes and colours together. Leave a field blank for no extra limit.</p>
            </div></header>
            <div className="product-form-grid">
              {purchaseLimits.map(({ key, label }) => (
                <label key={key}>{label}
                  <input type="text" inputMode="numeric" name={key} value={draft[key]} placeholder="No limit"
                    aria-invalid={!validLimit(draft[key])} aria-describedby={validLimit(draft[key]) ? "product-limit-help" : `${key}-error`}
                    onChange={event => updateDraft(key, event.target.value.trim())} />
                  {!validLimit(draft[key]) && <span id={`${key}-error`}>Enter a whole number from 1 to 100,000 or clear this field.</span>}
                </label>
              ))}
            </div>
          </section>
          <VariantTable variants={draft.variants} onUpdate={updateVariant} onDelete={canDelete ? removeVariant : undefined} />
          <section className="panel product-admin-card"><header><div><h3>Specifications & search</h3><p>Structured details and optional search preview content.</p></div></header><label>Specifications, one “Label: Value” per line<textarea value={specifications} onChange={(event) => setSpecifications(event.target.value)} placeholder="Material: Linen&#10;Country of origin: India" /></label><div className="product-form-grid"><label>SEO title<input maxLength={70} value={draft.seoTitle || ""} onChange={(event) => updateDraft("seoTitle", event.target.value)} placeholder={draft.name || "Product title"} /></label><label>URL handle<input value={draft.slug} onChange={(event) => { setSlugTouched(true); updateDraft("slug", slugify(event.target.value)); }} placeholder="product-url-handle" /><small>Public URL: /product/{draft.slug || "your-product-name"}</small><small>Generated from the title for new products. Edit this handle to customize the URL.</small></label></div><label>SEO description<textarea maxLength={170} value={draft.seoDescription || ""} onChange={(event) => updateDraft("seoDescription", event.target.value)} /></label></section>
        </div>
        <aside><section className="panel product-admin-card product-publish"><header><div><h3>Publishing</h3><p>Storefront visibility and tax treatment.</p></div></header><label>Status<select value={draft.status} onChange={(event) => updateDraft("status", event.target.value as ProductStatus)}><option value="DRAFT">Draft</option><option value="ACTIVE">Active</option><option value="ARCHIVED">Archived</option></select></label><label className="catalog-checkbox"><input type="checkbox" checked={draft.storefrontEnabled !== false} onChange={event => updateDraft("storefrontEnabled", event.target.checked)} /> Available in the online store</label><label>Publish date and time (your time zone)<input type="datetime-local" step={60} value={localDateTime(draft.publishAt)} onChange={event => updateDraft("publishAt", event.target.value ? new Date(event.target.value).toISOString() : null)} /><small>Active online products appear at the scheduled time. Leave blank to publish immediately.</small></label><label>GST rate (%)<input type="number" min="0" max="100" step="0.01" value={draft.taxRate} onChange={(event) => updateDraft("taxRate", Number(event.target.value))} /></label><label>HSN code<input inputMode="numeric" value={draft.hsnCode || ""} onChange={(event) => updateDraft("hsnCode", event.target.value.replace(/\D/g, "").slice(0, 8))} placeholder="4–8 digits" /></label><dl><div><dt>Selling model</dt><dd>{productTypeTemplates[type].label}</dd></div><div><dt>Options</dt><dd>{draft.options.length}</dd></div><div><dt>Active variants</dt><dd>{activeVariants.length}</dd></div><div><dt>Images</dt><dd>{draft.media.length + files.length + linkedImages.length}</dd></div></dl></section></aside>
      </div></fieldset>
    </div>
  );
}

type MediaEditorProps = {
  draft: ProductDraft;
  files: QueuedImage[];
  linkedImages: LinkedProductImage[];
  onLinkedImages: (images: LinkedProductImage[]) => void;
  saving: boolean;
  uploadMessage: string;
  fileInput: React.RefObject<HTMLInputElement | null>;
  onFiles: (files: QueuedImage[]) => void;
  onDraft: React.Dispatch<React.SetStateAction<ProductDraft>>;
  onReorder: (index: number, direction: -1 | 1) => Promise<void>;
  onUpdate: (media: ProductMedia) => Promise<void>;
  onRemove: (media: ProductMedia) => Promise<void>;
  storage: MediaStorageState;
};

function activeColours(draft: ProductDraft) {
  return [...new Set(draft.variants.filter(item => item.active).flatMap(item =>
    Object.entries(item.attributes).filter(([key]) => isColourOption(key)).map(([, value]) => value)))];
}

function UploadPreview({ file }: { file: File }) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    const preview = URL.createObjectURL(file);
    setUrl(preview);
    return () => URL.revokeObjectURL(preview);
  }, [file]);
  return url ? <img src={url} alt={file.name} /> : <ImagePlus />;
}

function ProductMediaEditor({ draft, files, linkedImages, onLinkedImages, saving, uploadMessage, fileInput, onFiles, onDraft, onReorder, onUpdate, onRemove, storage }: MediaEditorProps) {
  const [linkedUrl, setLinkedUrl] = useState("");
  const [linkedAlt, setLinkedAlt] = useState("");
  const [linkedError, setLinkedError] = useState("");
  const [assetType, setAssetType] = useState<ProductAssetKind>("IMAGE");
  const [libraryQuery, setLibraryQuery] = useState("");
  const [library, setLibrary] = useState<Array<{ url: string; alt: string; type: ProductAssetKind; productName: string }>>([]);
  const [libraryMessage, setLibraryMessage] = useState("");
  const loadLibrary = async () => {
    setLibraryMessage("Searching media library…");
    try {
      const entries = await commerceApi<typeof library>(`/api/v1/admin/products/media/library?q=${encodeURIComponent(libraryQuery.trim())}`);
      setLibrary(entries); setLibraryMessage(entries.length ? "" : "No media matched your search.");
    } catch { setLibrary([]); setLibraryMessage("The media library could not be loaded."); }
  };
  const colours = activeColours(draft);
  const [target, setTarget] = useState("");
  const uploadColour = colours.includes(target) ? target : "";
  const colourSelect = (value: string | null | undefined, change: (colour?: string) => void) =>
    (colours.length > 0 || value) && <label>Photo colour
      <select value={value || ""} onChange={event => change(event.target.value || undefined)}>
        <option value="">Shared</option>
        {value && !colours.includes(value) && <option disabled value={value}>{value} (removed)</option>}
        {colours.map(name => <option key={name}>{name}</option>)}
      </select>
    </label>;
  const mediaCount = draft.media.length + files.length + linkedImages.length;
  const queueAsset = (url: string, alt: string, asset: ProductAssetKind) => {
    setLinkedError("");
    if (saving || mediaCount >= 30) { setLinkedError("A product can have up to 30 media items."); return false; }
    if (!safeProductAsset(url, asset) || url.length > 2000) { setLinkedError(asset === "MODEL" ? "Enter the store path of a hosted OBJ model, such as /models/sample.obj." : "Enter an HTTPS URL or a path on this store."); return false; }
    if (draft.media.some(item => item.type === asset && item.url === url) || linkedImages.some(item => item.type === asset && item.url === url)) {
      setLinkedError("This media is already attached or queued.");
      return false;
    }
    onLinkedImages([...linkedImages, { localKey: crypto.randomUUID(), url, type: asset, colour: asset === "IMAGE" ? uploadColour || undefined : undefined, alt: (alt.trim() || `${draft.name.trim() || "Product"} ${asset.toLowerCase()}`).slice(0, 200) }]);
    return true;
  };
  const addImageUrl = () => { if (queueAsset(linkedUrl.trim(), linkedAlt, assetType)) { setLinkedUrl(""); setLinkedAlt(""); } };
  const changeMedia = (id: string, patch: Partial<ProductMedia>) => onDraft((current) => ({ ...current, media: current.media.map((media) => media.id === id ? { ...media, ...patch } : media) }));
  const removeFile = (index: number) => onFiles(files.filter((_, itemIndex) => itemIndex !== index));
  return <section className="panel product-admin-card product-media"><header><div><h3>Media</h3><p>Uploaded images are converted to WebP. Reorder them to choose the storefront cover.</p></div><button type="button" className="secondary" onClick={() => fileInput.current?.click()} disabled={saving || !storage.uploadsEnabled || mediaCount >= 30}><ImagePlus /> Add images{uploadColour && ` · ${uploadColour}`}</button></header>
    <MediaStorageStatus storage={storage} />
    {colours.length > 0 && <div className="media-colour-batch">
      <label>Upload images for
        <select value={uploadColour} onChange={event => setTarget(event.target.value)}>
          <option value="">Shared across colours</option>
          {colours.map(name => <option key={name} value={name}>{name} ({[...draft.media, ...files, ...linkedImages].filter(item => item.colour === name).length})</option>)}
        </select>
      </label>
      <small>Choose a colour, then add multiple images. Repeat for each colour and save the product. The first photo for each colour appears first. {mediaCount}/30 media items.</small>
    </div>}
    <input ref={fileInput} className="product-file-input" type="file" accept="image/jpeg,image/png,image/webp,image/avif,image/heic" multiple disabled={saving || !storage.uploadsEnabled} onChange={event => {
      const batch = Array.from(event.target.files || []);
      event.target.value = "";
      if (mediaCount + batch.length > 30) { setLinkedError(`Select at most ${30 - mediaCount} more images. No files were added.`); return; }
      if (batch.some(file => file.size > 10 * 1024 * 1024)) { setLinkedError("Choose images up to 10 MB each. No files were added."); return; }
      setLinkedError("");
      onFiles([...files, ...batch.map(file => ({ file, key: crypto.randomUUID(), colour: uploadColour || undefined }))]);
    }} />
    <div className="product-form-grid" style={{ paddingTop: 16 }}>
      <label>Media type<select value={assetType} onChange={event => setAssetType(event.target.value as ProductAssetKind)}><option value="IMAGE">Image</option><option value="VIDEO">Video</option><option value="MODEL">Interactive 3D model (OBJ)</option></select></label>
      <label>Media URL<input value={linkedUrl} onChange={(event) => { setLinkedUrl(event.target.value); setLinkedError(""); }} inputMode="url" autoCapitalize="none" autoCorrect="off" spellCheck={false} placeholder={assetType === "MODEL" ? "/models/product.obj" : assetType === "VIDEO" ? "https://example.com/product.mp4" : "https://example.com/product.webp"} maxLength={2000} disabled={saving || mediaCount >= 30} aria-describedby="product-image-url-help" aria-invalid={Boolean(linkedError)} /></label>
      <label>Media description (optional)<input value={linkedAlt} onChange={(event) => setLinkedAlt(event.target.value)} maxLength={200} placeholder={draft.name || "Describe the product image"} disabled={saving || mediaCount >= 30} /></label>
    </div>
    <div className="product-upload-status" style={{ flexWrap: "wrap" }}><button type="button" className="secondary" onClick={addImageUrl} disabled={saving || mediaCount >= 30 || !linkedUrl.trim()}><Plus />{assetType === "IMAGE" ? " Add image URL" : " Add media URL"}</button><span id="product-image-url-help" style={{ flex: "1 1 220px" }}>Media is attached when you save. Use a direct video file URL for playback.</span></div>
    <details className="catalog-media-library"><summary>Reuse media from the library</summary><div className="product-form-grid"><label>Search by product or media description<input maxLength={120} value={libraryQuery} onChange={event => setLibraryQuery(event.target.value)} /></label><button type="button" className="secondary" onClick={() => void loadLibrary()}>Search media</button></div>
      {libraryMessage && <p role="status">{libraryMessage}</p>}
      {library.length > 0 && <ul className="catalog-choice-list">{library.map(item => <li key={`${item.type}:${item.url}`}><span>{item.productName} · {item.alt}</span><button type="button" className="secondary" disabled={mediaCount >= 30 || saving} onClick={() => queueAsset(item.url, item.alt, item.type)}>Use {item.type.toLowerCase()}</button></li>)}</ul>}
    </details>
    {linkedError && <p className="catalog-alert" role="alert">{linkedError}</p>}
    {!mediaCount ? <button type="button" className="product-dropzone" disabled={saving || !storage.uploadsEnabled} onClick={() => fileInput.current?.click()}><UploadCloud /><b>Upload product images</b><span>JPEG, PNG, WebP, AVIF or HEIC · up to 10 MB each</span></button> : <div className="product-media-grid">
      {draft.media.map((media, index) => <article key={media.id}><div>{media.type === "IMAGE" ? <img src={media.url} alt={media.alt} /> : <span>{media.type === "MODEL" ? "3D model" : "Video"}</span>}{media.type === "IMAGE" && draft.media.findIndex(item => item.type === "IMAGE") === index && <em>Cover</em>}</div><label>Alt text<input value={media.alt} onChange={(event) => changeMedia(media.id, { alt: event.target.value })} /></label>
        {media.type === "IMAGE" && colourSelect(media.colour, colour => changeMedia(media.id, { colour, variantId: null }))}
        <label>Variant<select value={media.variantId || ""} onChange={(event) => changeMedia(media.id, { variantId: event.target.value || null, colour: undefined })}><option value="">All variants</option>{draft.variants.filter((variant) => variant.active && variant.id).map((variant) => <option key={variant.id} value={variant.id}>{variant.title}</option>)}</select></label><footer><button type="button" disabled={saving || index === 0} aria-label="Move image up" onClick={() => void onReorder(index, -1)}><ArrowUp /></button><button type="button" disabled={saving || index === draft.media.length - 1} aria-label="Move image down" onClick={() => void onReorder(index, 1)}><ArrowDown /></button><button type="button" disabled={saving} onClick={() => void onUpdate(media)}><Save /> Details</button><button type="button" disabled={saving} className="danger-text" aria-label="Remove image" onClick={() => void onRemove(media)}><Trash2 /></button></footer></article>)}
      {linkedImages.map((image, index) => <article className="product-media-pending" key={image.localKey}><div>{image.type === "IMAGE" ? <img src={image.url} alt={image.alt} referrerPolicy="no-referrer" /> : <span>{image.type === "MODEL" ? "3D model" : "Video"}</span>}<em>On save</em></div><b>{image.alt}</b>
        {image.type === "IMAGE" && colourSelect(image.colour, colour => onLinkedImages(linkedImages.map(row => row === image ? { ...row, colour } : row)))}
        <small title={image.url} style={{ whiteSpace: "normal", overflowWrap: "anywhere" }}>{image.url}</small><footer><button type="button" disabled={saving} onClick={() => onLinkedImages(linkedImages.filter((entry) => entry.localKey !== image.localKey))} aria-label={`Remove queued image ${index + 1}`}><Trash2 /> Remove</button></footer></article>)}
      {files.map(({file, key, colour}, index) => <article className="product-media-pending" key={key}><div><UploadPreview file={file} /><em>On save</em></div><b>{file.name}</b>
        {colourSelect(colour, value => onFiles(files.map(entry => entry.key === key ? { ...entry, colour: value } : entry)))}
        <small>{(file.size / 1024 / 1024).toFixed(1)} MB · queued for WebP conversion</small><footer><button type="button" disabled={saving} onClick={() => removeFile(index)} aria-label={`Remove ${file.name}`}><Trash2 /></button></footer></article>)}
    </div>}
    {uploadMessage && <p className="product-upload-status"><RefreshCw className="spin" />{uploadMessage}</p>}
  </section>;
}

function VariantTable({ variants, onUpdate, onDelete }: { variants: EditorVariant[]; onUpdate: (key: string, patch: Partial<EditorVariant>) => void; onDelete?: (variant: EditorVariant) => Promise<void> }) {
  const weightUnit = useStorefrontConfig().weightUnit ?? "g";
  const gramsPerUnit = weightUnit === "kg" ? 1_000 : 1;
  const [selection, setSelection] = useState<string[]>([]);
  const [action, setAction] = useState("price");
  const [bulkValue, setBulkValue] = useState("");
  const active = variants.filter((variant) => variant.active);
  const inactive = variants.filter((variant) => !variant.active);
  const rows = [...active, ...inactive];
  const selected = rows.filter(row => selection.includes(row.localKey));
  const amount = Number(bulkValue) * (action === "weightGrams" ? gramsPerUnit : 1);
  const weightStep = 1 / gramsPerUnit;
  const bulkValid = bulkValue.trim() !== "" && Number.isFinite(amount) && (action === "unitCost" ? amount >= 0 : amount > 0) && (action !== "weightGrams" || Math.abs(amount - Math.round(amount)) < 1e-7 && amount <= 100_000);
  return <section className="panel product-admin-card product-variants">
    <header><div><h3>Variants</h3><p>{active.length} active sellable combination{active.length === 1 ? "" : "s"}. Reserved stock is protected.</p></div></header>
    {rows.length > 1 && <div className="variant-bulk-controls">
      <label>Bulk variant field <select value={action} onChange={event => setAction(event.target.value)}><option value="price">Selling price</option><option value="mrp">Compare-at price</option><option value="unitCost">Unit cost</option><option value="weightGrams">Weight ({weightUnit})</option></select></label>
      <label>Bulk value <input type="number" min="0" step={action === "weightGrams" ? weightStep : "0.01"} value={bulkValue} onChange={event => setBulkValue(event.target.value)} /></label>
      <button className="secondary" type="button" disabled={!selected.length || !bulkValid} onClick={() => {
        for (const variant of selected) onUpdate(variant.localKey, { [action]: action === "weightGrams" ? Math.round(amount) : amount });
        setSelection([]); setBulkValue("");
      }}>Apply to selected variants</button>
      <span>Changes apply when you save the product.</span>
    </div>}
    <div className="product-variant-scroll"><table>
      <thead><tr><th>Variant</th><th>SKU</th><th>Barcode</th><th>Price</th><th>MRP</th><th>Unit cost</th><th>On hand</th><th>Reserved</th><th>Weight</th><th>Package (mm)</th><th>Sell</th>{onDelete && <th>Actions</th>}</tr></thead>
      <tbody>{rows.map(variant => <tr key={variant.localKey} className={variant.active ? "" : "inactive"}>
        <td>{rows.length > 1 && <input type="checkbox" aria-label={`Select ${variant.title} variant`} checked={selection.includes(variant.localKey)} onChange={event => setSelection(current => event.target.checked ? [...current, variant.localKey] : current.filter(key => key !== variant.localKey))} />}
          <b>{variant.title || "Default"}</b>{Object.keys(variant.attributes).length > 0 && <small>{Object.entries(variant.attributes).map(([key, value]) => `${key}: ${value}`).join(" · ")}</small>}</td>
        <td><input aria-label={`${variant.title} SKU`} value={variant.sku} onChange={event => onUpdate(variant.localKey, { sku: event.target.value })} /></td>
        <td><input aria-label={`${variant.title} barcode`} maxLength={64} value={variant.barcode ?? ""} onChange={event => onUpdate(variant.localKey, { barcode: event.target.value || null })} /></td>
        <td><span className="catalog-money-input"><i>₹</i><input aria-label={`${variant.title} price`} type="number" min="0.01" step="0.01" value={variant.price} onChange={event => onUpdate(variant.localKey, { price: Number(event.target.value) })} /></span></td>
        <td><span className="catalog-money-input"><i>₹</i><input aria-label={`${variant.title} MRP`} type="number" min="0.01" step="0.01" value={variant.mrp} onChange={event => onUpdate(variant.localKey, { mrp: Number(event.target.value) })} /></span></td>
        <td><input aria-label={`${variant.title} unit cost`} type="number" min="0" step="0.01" value={variant.unitCost ?? ""} onChange={event => onUpdate(variant.localKey, { unitCost: event.target.value === "" ? null : Number(event.target.value) })} />
          {variant.unitCost != null && variant.price > 0 && <small>Unit margin {money(variant.price - variant.unitCost)} · {((variant.price - variant.unitCost) * 100 / variant.price).toFixed(1)}%</small>}
        </td>
        <td>{variant.inventory.inventoryTracked === false ? <small>Tracking off</small> : <input aria-label={`${variant.title} on hand`} type="number" min={variant.inventory.reserved} step="1" value={variant.inventory.onHand} onChange={event => {
          const onHand = Number(event.target.value);
          onUpdate(variant.localKey, { inventory: { ...variant.inventory, onHand, available: onHand - variant.inventory.reserved, lowStock: onHand - variant.inventory.reserved <= variant.inventory.lowStockAt } });
        }} />}</td>
        <td><b>{variant.inventory.reserved}</b></td>
        <td><span className="catalog-weight-input"><input aria-label={`${variant.title} weight in ${weightUnit}`} type="number" min={weightStep} max={100_000 / gramsPerUnit} step={weightStep} value={variant.weightGrams / gramsPerUnit} onChange={event => onUpdate(variant.localKey, { weightGrams: Math.round(Number(event.target.value) * gramsPerUnit) })} /><i>{weightUnit}</i></span></td>
        <td><div className="variant-package-fields">{(["lengthMm", "widthMm", "heightMm"] as const).map((key, index) => <input key={key} aria-label={`${variant.title} package ${["length", "width", "height"][index]} in millimetres`} placeholder={["Length", "Width", "Height"][index]} type="number" min="1" max="10000" step="1" value={variant.dimensions?.[key] || ""} onChange={event => {
          const dimensions = { ...(variant.dimensions ?? { lengthMm: 0, widthMm: 0, heightMm: 0 }), [key]: Number(event.target.value) };
          onUpdate(variant.localKey, { dimensions: Object.values(dimensions).some(Boolean) ? dimensions : null });
        }} />)}</div></td>
        <td><label className="catalog-toggle"><input type="checkbox" aria-label={`Sell ${variant.title}`} checked={variant.active} disabled={!variant.id} onChange={event => onUpdate(variant.localKey, { active: event.target.checked })} /><span /></label></td>
        {onDelete && <td>{!variant.active && variant.id && rows.length > 1 && <button type="button" className="secondary" onClick={() => void onDelete(variant)}>Delete inactive</button>}</td>}
      </tr>)}</tbody>
    </table></div>{inactive.length > 0 && <p className="product-variant-note">Only unused, unstocked variants can be permanently deleted. Other inactive variants can be reactivated.</p>}
  </section>;
}

type InventoryRow = {
  productId: string;
  product: string;
  variantId: string;
  sku: string;
  barcode?: string | null;
  title: string;
  onHand: number;
  reserved: number;
  available: number;
  lowStock: boolean;
  lowStockAt?: number;
  inventoryTracked?: boolean;
  version?: number;
  updatedAt?: string;
};
type InventoryResponse = { items: InventoryRow[]; pagination: Pagination };
type InventoryMovement = { id: string; quantity: number; reason: string; referenceId?: string | null; createdAt: string };
type MovementResponse = { variantId: string; items: InventoryMovement[]; pagination: Pagination };
type InventoryChange = Pick<InventoryRow, "onHand" | "reserved" | "available" | "inventoryTracked" | "lowStockAt" | "version"> & { lowStock?: boolean };
type AdjustmentResponse = { inventory: InventoryChange; movement: InventoryMovement; replayed: boolean };

export function AdminInventoryWorkspace({ canUpdate = true, canExport = true }: { canUpdate?: boolean; canExport?: boolean } = {}) {
  const [response, setResponse] = useState<InventoryResponse>({ items: [], pagination: emptyPagination });
  const [search, setSearch] = useState("");
  const [lowStock, setLowStock] = useState(false);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const authenticated = typeof window !== "undefined" && Boolean(sessionStorage.getItem("pikaanghana_commerce_access_token"));

  const load = useCallback(async () => {
    if (!authenticated) { setLoading(false); return; }
    setLoading(true); setError("");
    try {
      const params = new URLSearchParams({ search, lowStock: String(lowStock), page: String(page), limit: "25" });
      const result = await commerceApi<InventoryResponse>(`/api/v1/admin/inventory?${params}`);
      setResponse(result);
      setSelectedId((current) => current && result.items.some((item) => item.variantId === current) ? current : result.items[0]?.variantId || null);
      if (page > Math.max(1, result.pagination.totalPages)) setPage(Math.max(1, result.pagination.totalPages));
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Inventory could not be loaded"); }
    finally { setLoading(false); }
  }, [authenticated, lowStock, page, search]);

  useEffect(() => { const timer = window.setTimeout(() => void load(), 250); return () => window.clearTimeout(timer); }, [load]);
  if (!authenticated) return <AuthRequired />;
  const selected = response.items.find((item) => item.variantId === selectedId) || null;
  const onAdjusted = (variantId: string, inventory: InventoryChange) => setResponse((current) => ({ ...current, items: current.items.map((item) => item.variantId === variantId ? { ...item, ...inventory, lowStock: inventory.lowStock ?? item.lowStock } : item) }));
  return <div className="inventory-workspace"><div className="editor-top catalog-heading"><div><p className="portal-eyebrow">Catalog</p><h2>Inventory</h2><span>Track available stock, protect reservations and keep an auditable movement history.</span></div><button className="secondary" type="button" onClick={() => void load()} disabled={loading}><RefreshCw className={loading ? "spin" : ""} /> Refresh</button></div>
    <section className="panel inventory-browser"><div className="catalog-toolbar inventory-toolbar"><label><Search /><input value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }} placeholder="Search product, variant, SKU or barcode" aria-label="Search inventory" /></label><label className="inventory-low-filter"><input type="checkbox" checked={lowStock} onChange={(event) => { setLowStock(event.target.checked); setPage(1); }} /> Low stock only</label><small>{response.pagination.total} SKU{response.pagination.total === 1 ? "" : "s"}</small></div>
      {error ? <div className="catalog-state"><AlertTriangle /><h3>Inventory could not be loaded</h3><p>{error}</p><button className="secondary" type="button" onClick={() => void load()}>Try again</button></div> : loading && !response.items.length ? <div className="catalog-state"><RefreshCw className="spin" /><h3>Loading inventory…</h3></div> : response.items.length ? <div className="inventory-layout"><div><div className="catalog-table-wrap"><table className="catalog-table inventory-table"><thead><tr><th>Product / variant</th><th>SKU</th><th>On hand</th><th>Reserved</th><th>Available</th><th /></tr></thead><tbody>{response.items.map((item) => <tr className={selectedId === item.variantId ? "selected" : ""} key={item.variantId} onClick={() => setSelectedId(item.variantId)}><td><b>{item.product}</b><small>{item.title}</small></td><td>{item.sku}{item.barcode && <small>{item.barcode}</small>}</td><td>{item.onHand}</td><td>{item.reserved}</td><td><span className={item.lowStock ? "catalog-stock-badge low" : "catalog-stock-badge"}>{item.inventoryTracked === false ? "Tracking off" : item.available}</span></td><td><button type="button" aria-label={`Manage ${item.sku}`} onClick={() => setSelectedId(item.variantId)}><ChevronRight /></button></td></tr>)}</tbody></table></div><PaginationBar pagination={response.pagination} loading={loading} onPage={setPage} noun="SKUs" /></div>{selected ? <InventoryDetail key={selected.variantId} row={selected} onAdjusted={onAdjusted} onRefresh={load} canUpdate={canUpdate} /> : <div className="catalog-state inventory-selection"><Box /><h3>Select a variant</h3><p>Choose a SKU to adjust its stock or review history.</p></div>}</div> : <div className="catalog-state"><Search /><h3>No inventory found</h3><p>{search || lowStock ? "Clear the filters to see more variants." : "Product variants will appear here after they are created."}</p></div>}
    </section><InventoryValuationPanel canExport={canExport} /><InventoryDiscrepanciesPanel canExport={canExport} /></div>;
}

function InventoryDetail({ row, onAdjusted, onRefresh, canUpdate }: { row: InventoryRow; onAdjusted: (variantId: string, inventory: InventoryChange) => void; onRefresh: () => Promise<void>; canUpdate: boolean }) {
  const [quantity, setQuantity] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [trackingConfirmation, setTrackingConfirmation] = useState(false);
  const [movements, setMovements] = useState<MovementResponse>({ variantId: row.variantId, items: [], pagination: { ...emptyPagination, limit: 10 } });
  const [movementPage, setMovementPage] = useState(1);
  const keyRef = useRef(crypto.randomUUID());

  const loadMovements = useCallback(async () => {
    setError("");
    try { setMovements(await commerceApi<MovementResponse>(`/api/v1/admin/inventory/${row.variantId}/movements?page=${movementPage}&limit=10`)); }
    catch (reasonValue) { setError(reasonValue instanceof Error ? reasonValue.message : "Movement history could not be loaded"); }
  }, [movementPage, row.variantId]);
  useEffect(() => { setMovementPage(1); setQuantity(""); setReason(""); setTrackingConfirmation(false); keyRef.current = crypto.randomUUID(); }, [row.variantId]);
  useEffect(() => { void loadMovements(); }, [loadMovements]);
  const resetKey = () => { keyRef.current = crypto.randomUUID(); };
  const adjustment = Number(quantity);
  const resulting = row.onHand + (Number.isFinite(adjustment) ? adjustment : 0);
  const invalid = !Number.isInteger(adjustment) || adjustment === 0 || reason.trim().length < 3 || resulting < row.reserved;
  const tracked = row.inventoryTracked !== false;
  async function updateTracking() {
    if (!canUpdate || busy || row.version === undefined) return;
    setBusy(true); setError("");
    try {
      const result = await commerceApi<InventoryChange>(`/api/v1/admin/inventory/${encodeURIComponent(row.variantId)}/tracking`, {
        method: "PATCH", body: JSON.stringify({ inventoryTracked: !tracked, version: row.version }),
      });
      onAdjusted(row.variantId, result);
      setTrackingConfirmation(false);
      toast.success(tracked ? "Inventory tracking disabled" : "Inventory tracking enabled");
      notifyStoreCatalogChanged();
      await onRefresh();
    } catch (reasonValue) {
      setError(reasonValue instanceof Error ? reasonValue.message : "Inventory tracking could not be updated.");
      if (reasonValue instanceof CommerceApiError && reasonValue.status === 409) await onRefresh();
    } finally { setBusy(false); }
  }
  const submit = async () => {
    if (invalid || busy || !canUpdate || !tracked) return;
    setBusy(true); setError("");
    try {
      const result = await commerceApi<AdjustmentResponse>(`/api/v1/admin/inventory/${row.variantId}`, { method: "PATCH", headers: { "Idempotency-Key": keyRef.current }, body: JSON.stringify({ quantity: adjustment, reason: reason.trim() }) });
      notifyStoreCatalogChanged();
      onAdjusted(row.variantId, result.inventory); setQuantity(""); setReason(""); resetKey(); await loadMovements(); await onRefresh(); toast.success(result.replayed ? "Stock adjustment was already applied" : "Inventory adjusted");
    } catch (reasonValue) { setError(reasonValue instanceof Error ? reasonValue.message : "Inventory could not be adjusted"); }
    finally { setBusy(false); }
  };
  return <aside className="inventory-detail"><header><div><p className="portal-eyebrow">Selected SKU</p><h3>{row.product}</h3><span>{row.title} · {row.sku}</span></div><span className={row.lowStock ? "catalog-stock-badge low" : "catalog-stock-badge"}>{!tracked ? "Tracking off" : row.available === 0 ? "Out of stock" : row.lowStock ? "Low stock" : "In stock"}</span></header><div className="inventory-numbers"><span><small>On hand</small><b>{row.onHand}</b></span><span><small>Reserved</small><b>{row.reserved}</b></span><span><small>Available</small><b>{tracked ? row.available : "—"}</b></span></div>
    <section className="inventory-adjust" aria-label="Inventory tracking">
      <h4>Inventory tracking</h4>
      <p>{tracked ? "The store records stock and reserves units at checkout." : "Online orders are allowed without recording or reserving units. Stock history remains available."}</p>
      {canUpdate && (!trackingConfirmation ? <button type="button" className="secondary" disabled={busy || row.version === undefined} onClick={() => setTrackingConfirmation(true)}>{tracked ? "Disable tracking" : "Enable tracking"}</button> : <>
        <p>{tracked ? "This SKU can be ordered online even with zero units on hand." : "Online orders will require available units. Record a physical count after enabling tracking."}</p>
        <button type="button" className="primary" disabled={busy} onClick={() => void updateTracking()}>{busy ? "Saving…" : tracked ? "Confirm disabling tracking" : "Confirm enabling tracking"}</button>
        <button type="button" className="secondary" disabled={busy} onClick={() => setTrackingConfirmation(false)}>Cancel</button>
      </>)}
      {error && <p role="alert" className="catalog-alert"><AlertTriangle />{error}</p>}
    </section>
    {canUpdate && tracked && <section className="inventory-adjust"><h4>Adjust stock</h4><p>Use a positive number for received stock and a negative number for damage, loss or correction.</p><label>Adjustment<input type="number" step="1" value={quantity} onChange={(event) => { setQuantity(event.target.value); resetKey(); }} placeholder="e.g. 12 or -2" /></label><label>Reason<textarea value={reason} onChange={(event) => { setReason(event.target.value); resetKey(); }} placeholder="Required for the audit trail" /></label><div className={resulting < row.reserved ? "inventory-result invalid" : "inventory-result"}><span>Resulting on hand</span><b>{resulting}</b></div>{resulting < row.reserved && <small className="danger-text">Cannot go below {row.reserved} reserved units.</small>}<button type="button" className="primary" disabled={busy || invalid} onClick={() => void submit()}>{busy ? <RefreshCw className="spin" /> : <Save />}{busy ? "Applying…" : "Apply adjustment"}</button></section>}
    <InventoryCountsPanel key={row.variantId} row={row} canUpdate={canUpdate && tracked} onChanged={async () => { await onRefresh(); await loadMovements(); }} />
    <section className="inventory-history"><div><h4>Movement history</h4><button type="button" aria-label="Refresh movement history" onClick={() => void loadMovements()}><RefreshCw /></button></div>{movements.items.length ? movements.items.map((movement) => <article key={movement.id}><i className={movement.quantity > 0 ? "positive" : "negative"}>{movement.quantity > 0 ? "+" : ""}{movement.quantity}</i><span><b>{movement.reason}</b><small>{formatDate(movement.createdAt)}{movement.referenceId ? ` · ${movement.referenceId}` : ""}</small></span></article>) : <p>No stock movements recorded yet.</p>}{movements.pagination.totalPages > 1 && <nav><button type="button" disabled={movementPage <= 1} onClick={() => setMovementPage((current) => current - 1)}><ChevronLeft /></button><span>{movementPage} / {movements.pagination.totalPages}</span><button type="button" disabled={movementPage >= movements.pagination.totalPages} onClick={() => setMovementPage((current) => current + 1)}><ChevronRight /></button></nav>}</section>
  </aside>;
}
