import { useEffect, useState } from "react";
import { commerceApi } from "@/lib/commerce-api";
import { localCampaignHost } from "@/lib/local-campaign-tracking";
import "./trade-workspace.css";

const endpoint = "/api/v1/admin/vendors";
type Supplier = { id: string; name: string; code: string; active: boolean };
type Page = { suppliers: Supplier[]; page: number; pages: number };
type Access = { supplier: Supplier; accounts: { id: string; name: string; email: string | null; disabledAt: string | null }[];
  recent: { id: string; reference: string; status: string; expectedAt: string; acknowledgement: { dispatchedBy: string; acknowledgedAt: string } | null }[] };
const errorText = (reason: unknown) => reason instanceof Error ? reason.message : "The supplier workspace did not complete the request.";

export function AdminVendorPortal() {
  const [local, setLocal] = useState(false);
  const [opened, setOpened] = useState(false);
  const [page, setPage] = useState(1);
  const [q, setQ] = useState("");
  const [data, setData] = useState<Page>();
  const [selected, setSelected] = useState<Access>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  useEffect(() => { setLocal(localCampaignHost()); }, []);
  useEffect(() => {
    if (!local || !opened) return;
    const controller = new AbortController();
    const params = new URLSearchParams({ page: String(page), ...(q && { q }) });
    void commerceApi<Page>(`${endpoint}?${params}`, { signal: controller.signal }).then(result => { if (!controller.signal.aborted) setData(result); })
      .catch(reason => { if (!controller.signal.aborted) setError(errorText(reason)); });
    return () => controller.abort();
  }, [local, opened, page, q]);
  const open = async (id: string) => {
    setBusy(true); setError(""); setNotice("");
    try { setSelected(await commerceApi<Access>(`${endpoint}/${id}`)); }
    catch (reason) { setError(errorText(reason)); }
    finally { setBusy(false); }
  };
  const change = async (id: string, email: string, active: boolean) => {
    if (busy) return false;
    setBusy(true); setError(""); setNotice("");
    try {
      await commerceApi(`${endpoint}/${id}/access`, { method: "PUT", body: JSON.stringify({ email, active }) });
      setSelected(await commerceApi<Access>(`${endpoint}/${id}`));
      setNotice(active ? "Supplier access granted." : "Supplier access removed."); return true;
    } catch (reason) { setError(errorText(reason)); return false; }
    finally { setBusy(false); }
  };
  if (!local) return null;
  return <details className="panel trade-workspace trade-block" onToggle={event => setOpened(event.currentTarget.open)}>
    <summary>Supplier portal access</summary>
    {opened && <div className="trade-workspace">
      <p>Grant access to an existing verified @example.test account. Suppliers can see their own purchase orders and commit a dispatch date.</p>
      {error && <p role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}
      <form className="trade-form" onSubmit={event => {
        event.preventDefault(); setError(""); setPage(1); setQ(String(new FormData(event.currentTarget).get("query") ?? "").trim());
      }}><label>Supplier name or code<input name="query" type="search" maxLength={100} /></label><button type="submit" disabled={busy}>Search suppliers</button></form>
      {!data && !error && <p role="status">Loading suppliers…</p>}
      {data?.suppliers.length === 0 && <p>No matching suppliers. Add suppliers in the warehouse workspace.</p>}
      <ul className="trade-list">{data?.suppliers.map(supplier => <li className="trade-line" key={supplier.id}>
        <span>{supplier.name} · {supplier.code}{supplier.active ? "" : " · Inactive"}</span>
        <button type="button" disabled={busy} onClick={() => void open(supplier.id)}>Review {supplier.name}</button>
      </li>)}</ul>
      {data && data.pages > 1 && <div className="trade-actions">
        <button type="button" disabled={busy || page <= 1} onClick={() => setPage(page - 1)}>Previous</button><span>Page {page} of {data.pages}</span>
        <button type="button" disabled={busy || page >= data.pages} onClick={() => setPage(page + 1)}>Next</button>
      </div>}
      {selected && <section className="trade-block" aria-label={`Portal access for ${selected.supplier.name}`}>
        <h3>{selected.supplier.name}</h3>
        {selected.supplier.active && <form className="trade-form" onSubmit={event => {
          event.preventDefault(); const form = event.currentTarget; const email = String(new FormData(form).get("email"));
          void change(selected.supplier.id, email, true).then(saved => { if (saved) form.reset(); });
        }}><label>Verified sign-in email<input name="email" type="email" required maxLength={254} /></label><button disabled={busy} className="trade-primary">Grant supplier access</button></form>}
        {!selected.accounts.length && <p>No assigned accounts.</p>}
        <ul className="trade-list">{selected.accounts.map(account => <li className="trade-line" key={account.id}>
          <span>{account.name} · {account.email}{account.disabledAt ? " · Account disabled" : ""}</span>
          {account.email && <button type="button" disabled={busy} onClick={() => void change(selected.supplier.id, account.email!, false)}>Remove access</button>}
        </li>)}</ul>
        <h4>Recent purchase order acknowledgements</h4>
        {!selected.recent.length && <p>No purchase orders for this supplier.</p>}
        <ul className="trade-list">{selected.recent.map(order => <li className="trade-line" key={order.id}>
          <span>{order.reference} · {order.status.toLowerCase()} · Warehousing date {order.expectedAt}</span>
          <span>{order.acknowledgement ? `Dispatch by ${order.acknowledgement.dispatchedBy}` : "Awaiting acknowledgement"}</span></li>)}</ul>
      </section>}
    </div>}
  </details>;
}
