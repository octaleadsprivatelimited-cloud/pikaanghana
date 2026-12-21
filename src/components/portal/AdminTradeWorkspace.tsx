import { useCallback, useEffect, useState, type FormEvent } from "react";
import { commerceApi } from "@/lib/commerce-api";
import { localCampaignHost } from "@/lib/local-campaign-tracking";
import { gstStates } from "../../../commerce-api/src/gst-contract";
import type { TradePriceInput } from "../../../commerce-api/src/trade-contract";
import {
  adminTradePath, saveTrade, tradeError, tradeLocalTime, tradeMoney,
  type MerchantCompany, type MerchantLocation, type TradeAdmin, type TradeKitAdmin, type TradePriceRule, type TradePurchase, type TradeStockPolicy,
} from "./trade-ui";
import "./trade-workspace.css";

const states = Object.values(gstStates).sort();
const field = (data: FormData, name: string) => String(data.get(name) ?? "").trim();
type Lookup = { id: string; label: string };
type LookupKind = "CUSTOMER" | "REPRESENTATIVE" | "VARIANT" | "COMPANY";
type Run = (operation: () => Promise<unknown>, message: string) => Promise<boolean>;

function TradeLookup({ label, kind, selection, onSelect, required = false }: {
  label: string; kind: LookupKind; selection: Lookup | undefined; onSelect: (value: Lookup | undefined) => void; required?: boolean;
}) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Lookup[]>([]);
  const [notice, setNotice] = useState("");
  const find = async () => {
    setNotice("");
    try {
      const matches = await commerceApi<Lookup[]>(`${adminTradePath}/lookup?${new URLSearchParams({ type: kind, q: query })}`);
      setResults(matches);
      if (!matches.length) setNotice("No matches found.");
    } catch (reason) { setNotice(tradeError(reason)); }
  };
  return <div className="trade-lookup">
    <label>{label}<input value={query} onChange={event => { setQuery(event.target.value); setResults([]); setNotice(""); }}
      minLength={2} maxLength={80} onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); if (query.trim().length >= 2) void find(); } }} /></label>
    <button type="button" disabled={query.trim().length < 2} onClick={() => void find()}>Find {label.toLowerCase()}</button>
    {notice && <small role="status">{notice}</small>}
    {selection && <div className="trade-actions"><small>{selection.label}</small><button type="button" onClick={() => onSelect(undefined)}>Clear</button></div>}
    {results.map(result => <button key={result.id} type="button" aria-pressed={selection?.id === result.id} onClick={() => { setResults([]); onSelect(result); }}>{result.label}</button>)}
    {required && !selection && <small>Select a matching record.</small>}
  </div>;
}

function CompanyForm({ company, run, busy }: { company?: MerchantCompany; run: Run; busy: boolean }) {
  const [representative, setRepresentative] = useState<Lookup | undefined>(() => company?.representative ? { id: company.representative, label: company.representativeName ?? "Assigned representative" } : undefined);
  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const body = { name: field(data, "name"), customerGroup: field(data, "group"), netDays: Number(field(data, "terms")), active: data.has("active"),
      representativeId: representative?.id ?? null, commissionBps: representative ? Math.round(Number(field(data, "commission")) * 100) : 0 };
    const success = await run(() => company ? saveTrade(`${adminTradePath}/companies/${company.id}`, "PUT", { company: body, revision: company.revision }) :
      saveTrade(`${adminTradePath}/companies`, "POST", body), company ? "Company saved." : "Company created.");
    if (success && !company) { form.reset(); setRepresentative(undefined); }
  };
  return <form className="trade-form" onSubmit={event => void onSubmit(event)}>
    <label>Company name<input name="name" defaultValue={company?.name} minLength={2} maxLength={120} required /></label>
    <label>Customer group<input name="group" defaultValue={company?.customerGroup} minLength={2} maxLength={60} required /></label>
    <label>Payment terms<select name="terms" defaultValue={company?.netDays ?? 30}>{[15, 30, 60].map(days => <option key={days} value={days}>Net {days}</option>)}</select></label>
    <TradeLookup label="Sales representative" kind="REPRESENTATIVE" selection={representative} onSelect={setRepresentative} />
    <label>Commission (%)<input name="commission" type="number" min="0" max="100" step="0.01" defaultValue={(company?.commissionBps ?? 0) / 100} disabled={!representative} /></label>
    <label><input type="checkbox" name="active" defaultChecked={company?.active ?? true} /> Wholesale access enabled</label>
    <button className="trade-primary" disabled={busy}>{company ? "Save company" : "Create company"}</button>
  </form>;
}

function LocationForm({ companyId, location, busy, run }: { companyId: string; location?: MerchantLocation; busy: boolean; run: Run }) {
  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const gstin = field(data, "gstin");
    const success = await run(() => saveTrade(`${adminTradePath}/companies/${companyId}/locations`, "PUT", {
      ...(location && { id: location.id }), label: field(data, "label"), line1: field(data, "line1"), city: field(data, "city"), state: field(data, "state"),
      postalCode: field(data, "postalCode"), active: data.has("active"), ...(gstin && { gstin }),
    }), "Company location saved.");
    if (success && !location) form.reset();
  };
  return <form className="trade-form" onSubmit={event => void onSubmit(event)}>
    <label>Location name<input name="label" defaultValue={location?.label} minLength={2} maxLength={100} required /></label>
    <label>Street address<input name="line1" defaultValue={location?.line1} minLength={2} maxLength={200} required /></label>
    <label>City<input name="city" defaultValue={location?.city} minLength={2} maxLength={100} required /></label>
    <label>State or territory<select name="state" defaultValue={location?.state ?? ""} required><option value="">Choose state</option>{states.map(state => <option key={state}>{state}</option>)}</select></label>
    <label>PIN code<input name="postalCode" defaultValue={location?.postalCode} inputMode="numeric" pattern="[1-9][0-9]{5}" required /></label>
    <label>GSTIN<input name="gstin" defaultValue={location?.gstin ?? ""} minLength={15} maxLength={15} /></label>
    <label><input type="checkbox" name="active" defaultChecked={location?.active ?? true} /> Available for orders</label>
    <button className="trade-primary" disabled={busy}>Save location</button>
  </form>;
}

function CompanyAccess({ company, busy, run }: { company: MerchantCompany; busy: boolean; run: Run }) {
  const [member, setMember] = useState<Lookup>();
  const saveMember = (userId: string, active: boolean) => run(() => saveTrade(`${adminTradePath}/companies/${company.id}/members`, "PUT", { userId, active }), "Company access updated.");
  return <details className="trade-block">
    <summary>{company.name} · {company.customerGroup} · Net {company.netDays}{company.active ? "" : " · Inactive"}</summary>
    <CompanyForm key={company.revision} company={company} busy={busy} run={run} />
    <h4>Company members</h4>
    <ul className="trade-list">{company.members.map(access => <li className="trade-line" key={access.userId}><span>{access.user.name} · {access.user.email}</span>
      <button type="button" disabled={busy} onClick={() => void saveMember(access.userId, !access.active)}>{access.active ? "Remove access" : "Restore access"}</button>
    </li>)}</ul>
    <div className="trade-form"><TradeLookup label="Verified customer" kind="CUSTOMER" selection={member} onSelect={setMember} />
      <button type="button" className="trade-primary" disabled={busy || !member} onClick={() => { if (member) void saveMember(member.id, true).then(success => { if (success) setMember(undefined); }); }}>Grant company access</button>
    </div>
    <h4>Company locations</h4>
    {company.locations.map(location => <details key={location.id}><summary>{location.label}, {location.city}{location.active ? "" : " · Inactive"}</summary>
      <LocationForm key={JSON.stringify(location)} companyId={company.id} location={location} busy={busy} run={run} /></details>)}
    <details><summary>Add location</summary><LocationForm companyId={company.id} busy={busy} run={run} /></details>
  </details>;
}

const audienceOptions = { TRADE: "All wholesale buyers", GROUP: "Customer group", COMPANY: "Specific company", CUSTOMER: "Specific buyer" } as const;
function PricingForm({ rule, companies, run, busy }: { rule?: TradePriceRule; companies: MerchantCompany[]; run: Run; busy: boolean }) {
  const [variant, setVariant] = useState<Lookup | undefined>(rule && { id: rule.variantId, label: rule.variant.sku });
  const [buyer, setBuyer] = useState<Lookup | undefined>(rule?.scopeKind === "CUSTOMER" ? { id: rule.scopeValue, label: rule.audienceLabel ?? "Current customer" } : undefined);
  const [company, setCompany] = useState<Lookup | undefined>(rule?.scopeKind === "COMPANY" ? { id: rule.scopeValue, label: rule.audienceLabel ?? "Current company" } : undefined);
  const [audience, setAudience] = useState<TradePriceInput["scopeKind"]>(rule?.scopeKind ?? "TRADE");
  const [problem, setProblem] = useState("");
  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setProblem("");
    const form = event.currentTarget;
    const data = new FormData(form);
    const tiers = field(data, "tiers").split(/\r?\n/).map(line => line.trim()).filter(Boolean).map(line => {
      const match = /^(\d+)\s*=\s*(\d+(?:\.\d{1,2})?)$/.exec(line);
      return match ? { from: Number(match[1]), priceMinor: Math.round(Number(match[2]) * 100) } : null;
    });
    if (!variant || (audience === "CUSTOMER" && !buyer) || (audience === "COMPANY" && !company)) {
      setProblem("Choose a product option and the required audience."); return;
    }
    if (!tiers.length || tiers.some(tier => !tier)) { setProblem("Use one quantity and unit price per line, such as 5=1200.00."); return; }
    const start = new Date(field(data, "starts"));
    const ends = field(data, "ends");
    const end = ends ? new Date(ends) : null;
    if (Number.isNaN(start.getTime()) || (end && Number.isNaN(end.getTime()))) { setProblem("Choose valid schedule dates."); return; }
    const scopeValue = audience === "CUSTOMER" ? buyer!.id : audience === "COMPANY" ? company!.id : audience === "GROUP" ? field(data, "group") : "";
    const body = { variantId: variant.id, scopeKind: audience, scopeValue, state: field(data, "state"), startAt: start.toISOString(), endAt: end?.toISOString() ?? null,
      minimum: Number(field(data, "minimum")), tiers, active: data.has("active") };
    const success = await run(() => rule ? saveTrade(`${adminTradePath}/prices/${rule.id}`, "PUT", { revision: rule.revision, rule: body }) :
      saveTrade(`${adminTradePath}/prices`, "POST", body), "Wholesale pricing saved.");
    if (success && !rule) { form.reset(); setVariant(undefined); setBuyer(undefined); setCompany(undefined); setAudience("TRADE"); }
  };
  const availableCompanies = company && !companies.some(row => row.id === company.id) ? [{ id: company.id, name: company.label }, ...companies] : companies;
  return <form className="trade-form" onSubmit={event => void onSubmit(event)}>
    {rule ? <p>{rule.variant.product.name} · {rule.variant.title} · {rule.variant.sku}</p> : <TradeLookup label="Product option" kind="VARIANT" selection={variant} onSelect={setVariant} required />}
    <label>Audience<select value={audience} onChange={event => setAudience(event.target.value as TradePriceInput["scopeKind"])}>{Object.entries(audienceOptions).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
    {audience === "GROUP" && <label>Customer group<input name="group" defaultValue={rule?.scopeKind === "GROUP" ? rule.scopeValue : ""} minLength={2} maxLength={60} required /></label>}
    {audience === "COMPANY" && <>
      <label>Company on this page<select value={company?.id ?? ""} onChange={event => {
        const found = availableCompanies.find(row => row.id === event.target.value);
        setCompany(found ? { id: found.id, label: found.name } : undefined);
      }}><option value="">Choose company</option>{availableCompanies.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}</select></label>
      <TradeLookup label="Company" kind="COMPANY" selection={company} onSelect={setCompany} required />
    </>}
    {audience === "CUSTOMER" && <TradeLookup label="Verified customer" kind="CUSTOMER" selection={buyer} onSelect={setBuyer} required />}
    <label>Delivery state<select name="state" defaultValue={rule?.state ?? ""}><option value="">All states</option>{states.map(state => <option key={state}>{state}</option>)}</select></label>
    <label>Starts in your time zone<input name="starts" type="datetime-local" defaultValue={tradeLocalTime(rule?.startAt ?? new Date())} required /></label>
    <label>Ends in your time zone<input name="ends" type="datetime-local" defaultValue={rule?.endAt ? tradeLocalTime(rule.endAt) : ""} /></label>
    <label>Minimum units<input name="minimum" type="number" min="1" max="1000" defaultValue={rule?.minimum ?? 1} required /></label>
    <label>Quantity = unit price (₹)<textarea name="tiers" rows={3} maxLength={240} placeholder={'1=1500.00\n10=1250.00'} defaultValue={rule?.tiers.map(tier => `${tier.from}=${(tier.priceMinor / 100).toFixed(2)}`).join("\n")} required /></label>
    <label><input type="checkbox" name="active" defaultChecked={rule?.active ?? true} /> Pricing enabled</label>
    <button className="trade-primary" disabled={busy}>Save price</button>
    {problem && <p role="alert">{problem}</p>}
  </form>;
}

function ReceiptForm({ purchase, run, busy }: { purchase: TradePurchase; run: Run; busy: boolean }) {
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    await run(() => saveTrade(`${adminTradePath}/orders/${purchase.orderId}/receipt`, "POST", { bankReference: field(data, "bankReference"), confirmed: data.has("confirmed") }), "Bank receipt recorded and wholesale order paid.");
  };
  return <form className="trade-form" onSubmit={event => void submit(event)}>
    <label>Imported bank credit reference<input name="bankReference" minLength={2} maxLength={80} required /></label>
    <label><input type="checkbox" name="confirmed" required /> I verified the matching local credit</label>
    <button className="trade-primary" disabled={busy}>Record receipt</button>
  </form>;
}

function KitForm({ record, run, busy }: { record?: TradeKitAdmin; run: Run; busy: boolean }) {
  const [selection, setSelection] = useState<Lookup>();
  const [components, setComponents] = useState(() => record?.kit.components.map(component => ({ ...component, label: record.optionLabels[component.variantId] ?? component.variantId })) ?? []);
  const [problem, setProblem] = useState("");
  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (components.length < 2) { setProblem("Add at least two different product options."); return; }
    const form = event.currentTarget;
    const data = new FormData(form);
    const kit = { name: field(data, "name"), description: field(data, "description"), active: data.has("active"),
      components: components.map(({ variantId }) => ({ variantId, quantity: Number(data.get(`units-${variantId}`)) })) };
    const saved = await run(() => record ? saveTrade(`${adminTradePath}/kits/${record.id}`, "PUT", { kit, revision: record.revision }) :
      saveTrade(`${adminTradePath}/kits`, "POST", kit), "Wholesale kit saved.");
    if (saved && !record) { form.reset(); setSelection(undefined); setComponents([]); }
  };
  return <form className="trade-form" onSubmit={event => void save(event)}>
    <label>Kit name<input name="name" required minLength={2} maxLength={100} defaultValue={record?.kit.name} /></label>
    <label>Description<textarea name="description" rows={2} maxLength={400} defaultValue={record?.kit.description} /></label>
    <TradeLookup label="Kit component" kind="VARIANT" selection={selection} onSelect={setSelection} />
    <button type="button" disabled={!selection || busy || components.length >= 12 || components.some(component => component.variantId === selection.id)} onClick={() => {
      if (!selection) return;
      setProblem(""); setComponents([...components, { variantId: selection.id, label: selection.label, quantity: 1 }]); setSelection(undefined);
    }}>Add component</button>
    {components.map(component => <div className="trade-lookup" key={component.variantId}>
      <label>{component.label} units per kit<input type="number" name={`units-${component.variantId}`} min="1" max="1000" defaultValue={component.quantity} required /></label>
      <button type="button" disabled={busy} onClick={() => setComponents(components.filter(row => row.variantId !== component.variantId))}>Remove component</button>
    </div>)}
    <label><input type="checkbox" name="active" defaultChecked={record?.kit.active ?? true} /> Kit available to eligible buyers</label>
    <button className="trade-primary" disabled={busy}>Save kit</button>
    {problem && <p role="alert">{problem}</p>}
  </form>;
}

function StockPolicyForm({ record, run, busy }: { record?: TradeStockPolicy; run: Run; busy: boolean }) {
  const [variant, setVariant] = useState<Lookup>();
  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const variantId = record?.policy.variantId ?? variant?.id;
    if (!variantId) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const policy = { variantId, mode: field(data, "mode"), availableOn: field(data, "availableOn"), maximum: Number(field(data, "maximum")), active: data.has("active") };
    const success = await run(() => saveTrade(`${adminTradePath}/stock-policies`, "PUT", { policy, revision: record?.revision ?? 0 }), "Stock policy saved.");
    if (success && !record) { form.reset(); setVariant(undefined); }
  };
  return <form className="trade-form" onSubmit={event => void save(event)}>
    {record ? <p>{record.optionLabel}</p> : <TradeLookup label="Product option" kind="VARIANT" selection={variant} onSelect={setVariant} required />}
    <label>Stock policy<select name="mode" defaultValue={record?.policy.mode ?? "BACKORDER"}><option value="BACKORDER">Allow backorders when stock is insufficient</option><option value="PREORDER">Accept preorders before release</option></select></label>
    <label>Release date in India<input name="availableOn" type="date" defaultValue={record?.policy.availableOn} required /></label>
    <label>Maximum total units across open requests<input name="maximum" type="number" min="1" max="1000" defaultValue={record?.policy.maximum ?? 20} required /></label>
    <label><input type="checkbox" name="active" defaultChecked={record?.policy.active ?? true} /> Enable stock requests</label>
    <button className="trade-primary" disabled={busy || (!record && !variant)}>Save stock policy</button>
  </form>;
}

export function AdminTradeWorkspace() {
  const [open, setOpen] = useState(false);
  const [available, setAvailable] = useState(false);
  const [rows, setRows] = useState<TradeAdmin>();
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [error, setError] = useState("");
  const [result, setResult] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { setAvailable(localCampaignHost()); }, []);
  const refresh = useCallback(async (signal?: AbortSignal) => {
    const query = new URLSearchParams({ q: search, page: String(page) });
    const data = await commerceApi<TradeAdmin>(`${adminTradePath}?${query}`, { signal });
    if (!signal?.aborted) setRows(data);
  }, [page, search]);
  useEffect(() => {
    if (!available || !open) return;
    const controller = new AbortController();
    void refresh(controller.signal).catch(reason => { if (!controller.signal.aborted) setError(tradeError(reason)); });
    return () => controller.abort();
  }, [available, open, refresh]);
  const run: Run = async (operation, message) => {
    setBusy(true); setError(""); setResult("");
    try {
      await operation();
      setResult(message);
      await refresh().catch(reason => { setError(tradeError(reason)); });
      return true;
    } catch (reason) { setError(tradeError(reason)); return false; }
    finally { setBusy(false); }
  };
  if (!available) return null;
  return <section className="trade-workspace" aria-label="Local wholesale administration">
    <details className="trade-block" onToggle={event => setOpen(event.currentTarget.open)}>
      <summary>Wholesale companies, pricing, and purchase orders</summary>
      {open && <div className="trade-workspace">
        <p>Manage local trade accounts. Posted orders appear in the regular Orders workspace.</p>
        {error && <p role="alert">{error}</p>}{result && <p role="status">{result}</p>}
        {!rows && !error && <p role="status">Loading wholesale records…</p>}
        <form className="trade-form" onSubmit={event => { event.preventDefault(); setPage(1); setSearch(field(new FormData(event.currentTarget), "search")); }}>
          <label>Find company, SKU or purchase order<input name="search" maxLength={80} /></label><button disabled={busy}>Search</button>
        </form>
        <h3>Companies</h3>
        <details className="trade-block"><summary>Add a company</summary><CompanyForm run={run} busy={busy} /></details>
        {rows?.companies.map(company => <CompanyAccess key={company.id} company={company} run={run} busy={busy} />)}
        {rows && rows.pages > 1 && <div className="trade-actions">
          <button disabled={busy || page <= 1} type="button" onClick={() => setPage(page - 1)}>Previous</button><span>Page {rows.page} of {rows.pages}</span>
          <button disabled={busy || page >= rows.pages} type="button" onClick={() => setPage(page + 1)}>Next</button></div>}
        <h3>Private catalog pricing</h3>
        <p>Buyer prices take precedence over company, group, and general wholesale prices. An active state-specific price wins within the same audience.</p>
        <details className="trade-block"><summary>Add a price rule</summary><PricingForm companies={rows?.companies ?? []} run={run} busy={busy} /></details>
        {rows?.rules.map(rule => <details className="trade-block" key={rule.id}><summary>{rule.variant.sku} · {audienceOptions[rule.scopeKind]}{rule.audienceLabel ? ` · ${rule.audienceLabel}` : ""}{rule.state ? ` · ${rule.state}` : ""}{rule.active ? "" : " · Inactive"}</summary>
          <PricingForm key={rule.revision} rule={rule} companies={rows.companies} run={run} busy={busy} /></details>)}
        <h3>Product kits</h3>
        <p>A buyer can order a kit when its product options are available in their private catalog. The order uses each option’s price and stock.</p>
        <details className="trade-block"><summary>Create a product kit</summary><KitForm run={run} busy={busy} /></details>
        {rows?.kits.map(record => <details className="trade-block" key={record.id}><summary>{record.kit.name}{record.kit.active ? "" : " · Inactive"}</summary>
          <KitForm key={record.revision} record={record} run={run} busy={busy} /></details>)}
        <h3>Preorders and backorders</h3>
        <p>Receive inventory before marking a request ready. The buyer then reviews current prices and places the purchase order.</p>
        <details className="trade-block"><summary>Add a stock policy</summary><StockPolicyForm run={run} busy={busy} /></details>
        {rows?.deferred.policies.map(record => <details className="trade-block" key={record.policy.variantId}><summary>{record.optionLabel} · {record.policy.mode.toLowerCase()}{record.policy.active ? "" : " · Inactive"}</summary>
          <StockPolicyForm key={record.revision} record={record} run={run} busy={busy} /></details>)}
        {rows?.deferred.requests.map(request => <details className="trade-block" key={request.id}><summary>{request.sku} · {request.companyName} · {request.state.toLowerCase()}</summary>
          <p>{request.quantity} units · {request.locationLabel} · {request.mode.toLowerCase()}</p>
          <div className="trade-actions">
            {request.state === "QUEUED" && <button type="button" disabled={busy} onClick={() => void run(() => saveTrade(`${adminTradePath}/stock-requests/${request.id}`, "PUT", { state: "READY" }), "Stock request ready for the buyer.")}>Mark ready</button>}
            {(request.state === "QUEUED" || request.state === "READY") && <button type="button" disabled={busy} onClick={() => void run(() => saveTrade(`${adminTradePath}/stock-requests/${request.id}`, "PUT", { state: "CANCELLED" }), "Stock request cancelled.")}>Cancel stock request</button>}
          </div></details>)}
        <h3>Purchase orders</h3>
        {rows?.purchases.length === 0 && <p>No wholesale purchase orders found.</p>}
        {rows?.purchases.map(purchase => <details key={purchase.orderId} className="trade-block"><summary>{purchase.orderNumber} · {purchase.companyName} · {tradeMoney(purchase.totalMinor)} · {purchase.paymentStatus.toLowerCase()}</summary>
          <p>PO {purchase.poNumber} · {purchase.locationLabel} · Net {purchase.netDays} due {purchase.dueDate}</p>
          {purchase.kits.map(kit => <p key={kit.kitId}>{kit.quantity} × {kit.name}</p>)}
          {purchase.representative && <p>{purchase.representative} · Earned commission {tradeMoney(purchase.commissionMinor ?? 0)}</p>}
          {purchase.receipt && <p>Bank credit {purchase.receipt.bank.reference}</p>}
          {purchase.orderStatus === "PAYMENT_PENDING" && <ReceiptForm purchase={purchase} run={run} busy={busy} />}
        </details>)}
      </div>}
    </details>
  </section>;
}
