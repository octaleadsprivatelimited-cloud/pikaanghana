import { useEffect, useState } from "react";
import { toast } from "sonner";
import { commerceApi } from "@/lib/commerce-api";
import type { StaffLocation, StaffLocationAccess } from "../../../commerce-api/src/local-staff-contract";

const failureMessage = (reason: unknown) => reason instanceof Error ? reason.message : "Location access could not be loaded.";

export function AdminStaffLocations({ memberId }: { memberId: string }) {
  const [open, setOpen] = useState(false);
  const [access, setAccess] = useState<StaffLocationAccess>();
  const [siteId, setSiteId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const route = `/api/v1/admin/staff/directory/${memberId}/locations`;
  useEffect(() => {
    if (!open) return;
    let active = true;
    void commerceApi<StaffLocationAccess>(route).then(value => { if (active) { setAccess(value); setError(""); } })
      .catch(reason => { if (active) setError(failureMessage(reason)); });
    return () => { active = false; };
  }, [open, route]);
  async function change(id: string, enabled: boolean) {
    setBusy(true); setError("");
    try {
      setAccess(await commerceApi<StaffLocationAccess>(route, { method: "PATCH", body: JSON.stringify({ siteId: id, enabled }) }));
      if (id === siteId) setSiteId("");
      toast.success(enabled ? "Location access granted" : "Location access removed");
    } catch (reason) { setError(failureMessage(reason)); }
    finally { setBusy(false); }
  }
  const available = access?.available.filter(site => !access.assigned.some(assignment => assignment.id === site.id)) ?? [];
  return <details onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>Store and warehouse locations</summary>
    {error && <p role="alert">{error}</p>}
    {!access && !error && <p role="status">Checking location access…</p>}
    {access && !access.activeAccount && <p>Location access becomes available after this staff account activates.</p>}
    {access?.activeAccount && <>
      {access.assigned.length > 0 ? <ul>{access.assigned.map(site => <li key={site.id}>
        {site.label} · {site.code} <button className="secondary" type="button" disabled={busy} onClick={() => void change(site.id, false)}>Remove access</button>
      </li>)}</ul> : <p>No locations assigned.</p>}
      {available.length > 0 && <form onSubmit={event => { event.preventDefault(); if (siteId) void change(siteId, true); }}>
        <label>Store or warehouse<select value={siteId} onChange={event => setSiteId(event.target.value)} required>
          <option value="">Select a location</option>
          {available.map(site => <option key={site.id} value={site.id}>{site.label} · {site.code}</option>)}
        </select></label>
        <button className="secondary" type="submit" disabled={busy || !siteId}>Grant location access</button>
      </form>}
    </>}
  </details>;
}

export function PersonalStaffLocations() {
  const [sites, setSites] = useState<StaffLocation[]>();
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    void commerceApi<StaffLocation[]>("/api/v1/staff/locations").then(value => { if (active) setSites(value); })
      .catch(reason => { if (active) setError(failureMessage(reason)); });
    return () => { active = false; };
  }, []);
  return <details>
    <summary>My assigned locations</summary>
    {error && <p role="alert">{error}</p>}
    {!sites && !error && <p role="status">Checking assigned locations…</p>}
    {sites && (sites.length ? <ul>{sites.map(site => <li key={site.id}>{site.label} · {site.code}</li>)}</ul> : <p>No stores or warehouses assigned.</p>)}
  </details>;
}
