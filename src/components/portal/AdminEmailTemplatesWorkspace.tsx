import { useEffect, useState } from "react";
import { Mail, RefreshCw } from "lucide-react";
import { commerceApi } from "@/lib/commerce-api";

type EmailTemplatePreview = { id: string; label: string; description?: string; requiredFields: string[]; subject: string; html: string; text: string };

export function AdminEmailTemplatesWorkspace() {
  const [items, setItems] = useState<EmailTemplatePreview[]>([]);
  const [selected, setSelected] = useState("");
  const [plainText, setPlainText] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let active = true;
    setLoading(true); setError("");
    commerceApi<{ items: EmailTemplatePreview[] }>("/api/v1/admin/email/templates").then(result => {
      if (!active) return;
      setItems(result.items); setSelected(current => result.items.some(item => item.id === current) ? current : result.items[0]?.id || "");
    }).catch(reason => { if (active) setError(reason instanceof Error ? reason.message : "Email templates could not be loaded."); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [revision]);
  const template = items.find(item => item.id === selected);
  return <section className="panel email-template-workspace" aria-label="Email template previews">
    <div className="panel-head"><div><h2><Mail /> Email templates</h2><p>Preview customer messages using sample details. Previewing never sends an email.</p></div><button type="button" className="secondary" disabled={loading} onClick={() => setRevision(value => value + 1)}><RefreshCw />Refresh</button></div>
    {loading ? <p role="status">Loading email templates…</p> : error ? <p role="alert">{error}</p> : template ? <>
      <div className="email-template-controls"><label>Template<select value={selected} onChange={event => setSelected(event.target.value)}>{items.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label><button className="secondary" type="button" aria-pressed={plainText} onClick={() => setPlainText(value => !value)}>{plainText ? "Show email design" : "Show plain text"}</button></div>
      <div className="email-template-summary"><b>{template.subject}</b>{template.description && <p>{template.description}</p>}<small>{items.length} templates · Sample data · Delivery requires a configured email provider</small></div>
      {plainText ? <pre className="email-template-text">{template.text}</pre> : <iframe title={`${template.label} email preview`} srcDoc={template.html} sandbox="" referrerPolicy="no-referrer" />}
      <details className="email-template-fields"><summary>Required message fields</summary><p>{template.requiredFields.join(", ")}</p></details>
    </> : <p>No email templates are available.</p>}
  </section>;
}
