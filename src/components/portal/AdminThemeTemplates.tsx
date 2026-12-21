import { useEffect, useState } from "react";
import { commerceApi } from "@/lib/commerce-api";
import { localCampaignHost } from "@/lib/local-campaign-tracking";
import { themeAdminPath } from "@/lib/store-theme";
import { blankStoreTheme, type StoreTheme, type StoreThemeWorkspace } from "../../../commerce-api/src/store-theme-contract";
import "./content-workspaces.css";

const presets = {
  original: { name: "Pikaanghana", design: blankStoreTheme.design },
  atelier: { name: "Atelier", design: { ...blankStoreTheme.design, headings: "serif", density: "spacious", buttons: "round", accent: "#622f2e", background: "#f4f0e8", product: "stacked" } },
  studio: { name: "Studio", design: { ...blankStoreTheme.design, headings: "sans", density: "compact", buttons: "square", accent: "#393750", background: "#efeff3", search: "compact", collections: "list" } },
} as const satisfies Record<string, { name: string; design: StoreTheme["design"] }>;
type Template = { id: string; title: string; savedAt: string };
const path = themeAdminPath + "/templates";
const errorText = (error: unknown) => error instanceof Error ? error.message : "Theme templates are unavailable.";

export function AdminThemeTemplates({ workspace, draft, canEdit, disabled, dirty, setDraft, install }: {
  workspace: StoreThemeWorkspace; draft: StoreTheme; canEdit: boolean; disabled: boolean; dirty: boolean;
  setDraft: (value: StoreTheme) => void; install: (value: StoreThemeWorkspace) => void;
}) {
  const [local, setLocal] = useState(false);
  const [open, setOpen] = useState(false);
  const [preset, setPreset] = useState<keyof typeof presets>("original");
  const [items, setItems] = useState<Template[]>([]);
  const [choice, setChoice] = useState("");
  const [title, setTitle] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { setLocal(localCampaignHost()); }, []);
  useEffect(() => {
    if (!open || !local) return;
    const controller = new AbortController();
    commerceApi<Template[]>(path, { signal: controller.signal }).then(value => { if (!controller.signal.aborted && Array.isArray(value)) setItems(value); })
      .catch(reason => { if (!controller.signal.aborted) setError(errorText(reason)); });
    return () => controller.abort();
  }, [open, local]);
  if (!local) return null;
  return <details onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>Theme library</summary>
    {error && <p role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}
    <div className="local-content-controls">
      <label>Built-in theme<select value={preset} onChange={event => setPreset(event.target.value as keyof typeof presets)}>
        {Object.entries(presets).map(([id, option]) => <option key={id} value={id}>{option.name}</option>)}
      </select></label>
      {canEdit && <button type="button" className="secondary" disabled={disabled || busy} onClick={() => {
        setDraft({ ...draft, design: { ...presets[preset].design } });
        setNotice("Design selected. Preview it or save the draft.");
      }}>Use design in draft</button>}
    </div>
    {canEdit && <form className="local-content-controls" onSubmit={async event => {
      event.preventDefault(); setBusy(true); setError(""); setNotice("");
      try {
        const saved = await commerceApi<Template>(path, { method: "POST", body: JSON.stringify({ revision: workspace.revision, title }) });
        setItems(previous => [saved, ...previous]); setChoice(saved.id); setTitle(""); setNotice("Copy saved to the theme library.");
      } catch (reason) { setError(errorText(reason)); } finally { setBusy(false); }
    }}>
      <label>Copy name<input required minLength={2} maxLength={80} value={title} onChange={event => setTitle(event.target.value)} /></label>
      <button className="secondary" disabled={disabled || busy || dirty || !workspace.revision}>Duplicate saved draft</button>
    </form>}
    {!!items.length && <div className="local-content-controls">
      <label>Saved template<select value={choice} onChange={event => setChoice(event.target.value)}><option value="">Choose a copy</option>
        {items.map(item => <option value={item.id} key={item.id}>{item.title}</option>)}</select></label>
      {canEdit && <button type="button" className="secondary" disabled={disabled || busy || !choice} onClick={async () => {
        if (!window.confirm("Replace the current draft with this template? The live theme will remain unchanged until publication.")) return;
        setBusy(true); setError(""); setNotice("");
        try {
          const next = await commerceApi<StoreThemeWorkspace>(themeAdminPath + "/install", { method: "POST", body: JSON.stringify({ revision: workspace.revision, id: choice }) });
          install(next); setNotice("Template installed as a draft. Preview it before publishing.");
        } catch (reason) { setError(errorText(reason)); } finally { setBusy(false); }
      }}>Install as draft</button>}
    </div>}
  </details>;
}
