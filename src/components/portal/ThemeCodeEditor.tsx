import { ThemeScriptPreview } from "./ThemeScriptPreview";
import { parseThemeCode, type ThemeCodeOptions } from "../../../commerce-api/src/theme-code-contract";

const sample: ThemeCodeOptions = {
  css: ".store-theme-block { border-radius: 12px; padding: 18px; }\n.store-theme-block p { line-height: 1.7; letter-spacing: 0.02em; }",
  behavior: '{\n  "reveal": "none",\n  "images": "contain"\n}',
};
export function ThemeCodeEditor({ value, onChange }: { value?: ThemeCodeOptions; onChange: (next: ThemeCodeOptions | undefined) => void }) {
  const current = value || { css: "", behavior: "" };
  const valid = Boolean(parseThemeCode(current));
  function update(field: keyof ThemeCodeOptions, text: string) {
    const next = { ...current, [field]: text };
    onChange(next.css || next.behavior ? next : undefined);
  }
  return <fieldset className="theme-editor-fieldset">
    <legend>Theme code</legend>
    <p>Customize theme sections using the supported CSS selectors and properties. Set image fit and reveal behavior using JSON.</p>
    <div className="theme-editor-buttons"><button type="button" className="secondary" onClick={() => onChange(sample)}>Use sample code</button>
      {value && <button type="button" className="secondary" onClick={() => onChange(undefined)}>Clear custom code</button>}</div>
    <label>Scoped CSS<textarea rows={6} maxLength={3000} value={current.css} spellCheck={false} onChange={event => update("css", event.target.value)} /></label>
    <label>Behavior settings<textarea rows={4} maxLength={200} value={current.behavior} spellCheck={false} onChange={event => update("behavior", event.target.value)} /></label>
    {value && <p role="status">{valid ? "Theme code is valid for preview and publication." : "Fix the theme code before saving. Use one declaration per property for the supported theme sections."}</p>}
    <details><summary>Supported options</summary>
      <ul>
        <li><code>.store-theme-block</code> accepts <code>border-radius</code> from 0 to 48px and <code>padding</code> from 0 to 64px.</li>
        <li><code>.store-theme-block p</code> accepts <code>line-height</code> from 1.4 to 1.99 and <code>letter-spacing</code> from 0.00em to 0.06em.</li>
        <li><code>.store-theme-block blockquote</code> accepts <code>border-inline-start-width</code> from 1 to 6px.</li>
        <li>JSON supports <code>reveal</code> with <code>default</code> or <code>none</code> and <code>images</code> with <code>contain</code> or <code>cover</code>.</li>
      </ul>
    </details>
    <ThemeScriptPreview />
  </fieldset>;
}
