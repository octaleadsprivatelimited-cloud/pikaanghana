import { LandingMediaInput } from "./LandingMediaInput";
import { useState } from "react";
import { contentBlockLabels, contentTemplates, type BlogDetails, type ContentBlock, type ContentLayout, type ContentTemplate } from "../../../commerce-api/src/content-layout-contract";
import { ContentBlocks } from "@/components/store/ContentBlocks";
import "./content-workspaces.css";

const newBlock = (kind: ContentBlock["kind"]): ContentBlock => ({
  id: crypto.randomUUID(), kind, text: "", heading: "", image: "", alt: "", href: "",
});
const newBlog = (): BlogDetails => ({ category: "", tags: [], excerpt: "", allowComments: true });
const allowedImage = /^\/(?:images|uploads)\/[-a-zA-Z0-9_/.]+\.(?:avif|webp|png|jpe?g)$/i;

export function ContentLayoutEditor({ value, onChange, landingOnly = false }: { landingOnly?: boolean; value: ContentLayout; onChange: (patch: ContentLayout) => void }) {
  const [template, setTemplate] = useState<ContentTemplate>("BLANK");
  const [newKind, setNewKind] = useState<ContentBlock["kind"]>("TEXT");
  const [dragging, setDragging] = useState<string | null>(null);
  const [tagsText, setTagsText] = useState(value.blog?.tags.join(", ") || "");
  const rows = value.blocks ?? [];
  const setBlocks = (blocks: ContentBlock[]) => onChange({ blocks });
  function move(id: string, index: number) {
    const row = rows.find(block => block.id === id);
    if (!row || index < 0 || index >= rows.length) return;
    const next = rows.filter(block => block.id !== id);
    next.splice(index, 0, row);
    setBlocks(next);
  }
  const update = (id: string, patch: Partial<ContentBlock>) => setBlocks(rows.map(row => row.id === id ? { ...row, ...patch } : row));
  const applyTemplate = () => {
    if (rows.length && !window.confirm("Replace the current draft blocks with this template?")) return;
    onChange({ blocks: contentTemplates[template].blocks.map(newBlock), ...(template === "BLOG" && !value.blog ? { blog: newBlog() } : {}) });
  };
  return <div className="local-content-layout">
    {!landingOnly && <label><input type="checkbox" checked={Boolean(value.blog)} onChange={event => onChange({ blog: event.target.checked ? newBlog() : undefined })} /> Include this page in the journal</label>}
    {value.blog && <>
      <label>Category<input required value={value.blog.category} onChange={event => onChange({ blog: { ...value.blog!, category: event.target.value } })} maxLength={40} placeholder="Style guides" /></label>
      <label>Tags<input value={tagsText} onChange={event => {
        setTagsText(event.target.value);
        onChange({ blog: { ...value.blog!, tags: event.target.value.split(",").map(tag => tag.trim()).filter(Boolean) } });
      }} maxLength={350} placeholder="cotton, everyday wear" /></label>
      <label>Journal excerpt<textarea required minLength={8} maxLength={300} value={value.blog.excerpt} onChange={event => onChange({ blog: { ...value.blog!, excerpt: event.target.value } })} /></label>
      <label><input type="checkbox" checked={value.blog.allowComments} onChange={event => onChange({ blog: { ...value.blog!, allowComments: event.target.checked } })} /> Allow moderated comments</label>
    </>}
    <details open={rows.length ? true : undefined}>
      <summary>Page layout</summary>
      <div className="local-content-controls">
        <label>Template<select value={template} onChange={event => setTemplate(event.target.value as ContentTemplate)}>
          {Object.entries(contentTemplates).filter(([id]) => !landingOnly || id !== "BLOG").map(([id, definition]) => <option key={id} value={id}>{definition.label}</option>)}
        </select></label>
        <button type="button" className="secondary" onClick={applyTemplate}>Use template</button>
        <label>Section type<select value={newKind} onChange={event => setNewKind(event.target.value as ContentBlock["kind"])}>
          {Object.entries(contentBlockLabels).map(([kind, title]) => <option value={kind} key={kind}>{title}</option>)}
        </select></label>
        <button type="button" className="secondary" onClick={() => setBlocks([...rows, newBlock(newKind)])} disabled={rows.length >= 20}>Add section</button>
      </div>
      {rows.map((block, index) => <fieldset key={block.id} className="local-content-section" onDragOver={event => { if (dragging && dragging !== block.id) event.preventDefault(); }} onDrop={event => {
        event.preventDefault();
        if (dragging) move(dragging, index);
        setDragging(null);
      }}>
        <legend>{contentBlockLabels[block.kind]}</legend>
        <div className="local-content-controls">
          <span className="local-content-drag" draggable onDragStart={event => {
            event.dataTransfer.setData("text/plain", block.id); event.dataTransfer.effectAllowed = "move"; setDragging(block.id);
          }} onDragEnd={() => setDragging(null)}>Drag section {index + 1}</span>
          <button type="button" className="secondary" aria-label={`Move section ${index + 1} up`} disabled={index === 0} onClick={() => move(block.id, index - 1)}>Move up</button>
          <button type="button" className="secondary" aria-label={`Move section ${index + 1} down`} disabled={index === rows.length - 1} onClick={() => move(block.id, index + 1)}>Move down</button>
          <button type="button" className="secondary" aria-label={`Remove section ${index + 1}`} onClick={() => setBlocks(rows.filter(row => row.id !== block.id))}>Remove</button>
        </div>
        <label>{block.kind === "IMAGE" ? "Caption" : block.kind === "LINK" ? "Link label" : "Heading"}
          <input required={block.kind === "LINK"} maxLength={130} value={block.heading} onChange={event => update(block.id, { heading: event.target.value })} />
        </label>
        {["IMAGE", "VIDEO", "YOUTUBE"].includes(block.kind) &&
          <LandingMediaInput block={block} update={patch => update(block.id, patch)} />}
        {block.kind === "IMAGE" ? <>
          <label>Store image path<input required value={block.image} maxLength={400} placeholder="/images/editorial.webp" onChange={event => update(block.id, { image: event.target.value })} /></label>
          <label>Alternative text<input required value={block.alt} maxLength={160} onChange={event => update(block.id, { alt: event.target.value })} /></label>
        </> : block.kind === "VIDEO" || block.kind === "YOUTUBE" ? null : <label>{block.kind === "QUOTE" ? "Quote" : "Text"}<textarea required={block.kind !== "LINK"} maxLength={2500} value={block.text} onChange={event => update(block.id, { text: event.target.value })} /></label>}
        {block.kind === "LINK" && <label>Store page path<input required placeholder="/shop" maxLength={300} value={block.href} onChange={event => update(block.id, { href: event.target.value })} /></label>}
      </fieldset>)}
      {rows.length > 0 && <details><summary>Layout preview</summary>
        <ContentBlocks preview blocks={rows.map(block => ({ ...block, image: allowedImage.test(block.image) && !block.image.includes("..") ? block.image : "" }))} />
      </details>}
    </details>
  </div>;
}
