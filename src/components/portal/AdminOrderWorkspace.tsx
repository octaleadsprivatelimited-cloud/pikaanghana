import { useId, useState, type FormEvent } from "react";
import { Archive, ArchiveRestore, Tag } from "lucide-react";
import { commerceApi } from "@/lib/commerce-api";
import { toast } from "sonner";
import "./admin-order-workspace.css";

export type AdminOrderWorkspaceData = {
  details: { tags: string[]; internalNote: string; customerNote: string; fields: Array<{ label: string; value: string }> };
  revision: number;
  archivedAt: string | null;
};

export function AdminOrderWorkspace({ order, workspace, editable, disabled, onSaved }: {
  order: { id: string; status: string; hasAccount: boolean; redacted?: boolean };
  workspace: AdminOrderWorkspaceData;
  editable: boolean;
  disabled: boolean;
  onSaved: (data: AdminOrderWorkspaceData) => void;
}) {
  const titleId = useId();
  const [details, setDetails] = useState(workspace.details);
  const [tags, setTags] = useState(workspace.details.tags.join(", "));
  const [busy, setBusy] = useState<"details" | "archive" | null>(null);
  const [error, setError] = useState("");
  const unavailable = disabled || Boolean(busy);
  const canArchive = Boolean(workspace.archivedAt) || ["DELIVERED", "CANCELLED", "REFUNDED"].includes(order.status);
  const dirty = JSON.stringify(details) !== JSON.stringify(workspace.details) || tags !== workspace.details.tags.join(", ");

  const save = async (action: "details" | "archive") => {
    if (unavailable || !editable || (action === "archive" && (!canArchive || dirty)) || (action === "details" && order.redacted)) return;
    setBusy(action);
    setError("");
    try {
      const id = encodeURIComponent(order.id);
      const revision = workspace.revision;
      const saved = action === "details" ? await commerceApi<AdminOrderWorkspaceData>(`/api/v1/admin/orders/${id}/workspace`, {
        method: "PUT",
        body: JSON.stringify({ revision, details: { ...details, tags: tags.split(",").map(tag => tag.trim()).filter(Boolean) } }),
      }) : await commerceApi<AdminOrderWorkspaceData>(`/api/v1/admin/orders/${id}/archive`, {
        method: "PATCH", body: JSON.stringify({ revision, archived: !workspace.archivedAt }),
      });
      onSaved(saved);
      toast.success(action === "details" ? "Order details saved" : saved.archivedAt ? "Order archived" : "Order restored");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The order could not be saved");
    } finally {
      setBusy(null);
    }
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void save("details");
  };

  return <section className="panel admin-order-workspace" aria-labelledby={titleId} aria-busy={Boolean(busy)}>
    <header><h3 id={titleId}><Tag /> Order notes and tags</h3>{workspace.archivedAt && <span className="status">Archived</span>}</header>
    {editable && !order.redacted ? <form onSubmit={submit}>
      <fieldset disabled={unavailable}>
        <label>Order tags<input value={tags} onChange={event => setTags(event.target.value)} maxLength={750} placeholder="priority, gift" /><small>Separate up to 15 tags with commas.</small></label>
        <label>Internal note<textarea value={details.internalNote} maxLength={2000} rows={3} onChange={event => setDetails({ ...details, internalNote: event.target.value })} /><small>Visible to staff only.</small></label>
        {order.hasAccount && <label>Customer note<textarea value={details.customerNote} maxLength={1000} rows={3} onChange={event => setDetails({ ...details, customerNote: event.target.value })} /><small>Appears in the buyer's My orders.</small></label>}
        <div className="admin-order-custom-fields">
          <h4>Internal custom fields</h4>
          {details.fields.map((field, index) => <div className="admin-order-custom-field" key={index}>
            <label>Field {index + 1} name<input required maxLength={40} value={field.label} onChange={event => setDetails({ ...details, fields: details.fields.map((entry, position) => position === index ? { ...entry, label: event.target.value } : entry) })} /></label>
            <label>Field {index + 1} value<input required maxLength={160} value={field.value} onChange={event => setDetails({ ...details, fields: details.fields.map((entry, position) => position === index ? { ...entry, value: event.target.value } : entry) })} /></label>
            <button className="secondary" type="button" onClick={() => setDetails({ ...details, fields: details.fields.filter((_, position) => index !== position) })} aria-label={`Remove custom field ${index + 1}`}>Remove</button>
          </div>)}
          <button className="secondary" type="button" disabled={details.fields.length >= 8} onClick={() => setDetails({ ...details, fields: [...details.fields, { label: "", value: "" }] })}>Add custom field</button>
        </div>
      </fieldset>
      <footer><button className="primary" type="submit" disabled={unavailable}>{busy === "details" ? "Saving…" : "Save notes and tags"}</button></footer>
    </form> : <dl>
      <div><dt>Order tags</dt><dd>{workspace.details.tags.join(", ") || "None"}</dd></div>
      {workspace.details.internalNote && <div><dt>Internal note</dt><dd>{workspace.details.internalNote}</dd></div>}
      {workspace.details.customerNote && <div><dt>Customer note</dt><dd>{workspace.details.customerNote}</dd></div>}
      {workspace.details.fields.map(field => <div key={field.label}><dt>{field.label}</dt><dd>{field.value}</dd></div>)}
    </dl>}
    {editable && canArchive && <button className="secondary" type="button" disabled={unavailable || dirty} onClick={() => void save("archive")}>{workspace.archivedAt ? <><ArchiveRestore /> Restore order</> : <><Archive /> Archive order</>}</button>}
    {error && <p className="admin-order-alert error" role="alert">{error}</p>}
  </section>;
}
