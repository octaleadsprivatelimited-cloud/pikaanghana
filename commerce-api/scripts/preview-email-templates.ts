import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { emailTemplateCatalog, renderEmailTemplatePreview } from "../src/email-templates.js";
import { escapeEmailHtml as escape } from "../src/email-template-safety.js";

const output = process.argv[2] ? resolve(process.argv[2]) : fileURLToPath(new URL("../../.artifacts/email-templates/", import.meta.url));
await mkdir(output, { recursive: true });
const previews = emailTemplateCatalog.map(definition => renderEmailTemplatePreview(definition.id, { appUrl: "https://pikaanghana.example" }));
for (const preview of previews) {
  const filename = preview.id.replaceAll(".", "-");
  await writeFile(resolve(output, `${filename}.html`), preview.html);
  await writeFile(resolve(output, `${filename}.txt`), `${preview.subject}\n\n${preview.text}\n`);
}
await writeFile(resolve(output, "catalog.json"), JSON.stringify(previews.map(({ id, label, description, requiredFields, subject }) => ({ id, label, description, requiredFields, subject })), null, 2));
await writeFile(resolve(output, "index.html"), `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>pikaanghana email previews</title></head><body style="margin:0;padding:32px;background:#F5F1E9;color:#1C0710;font:16px/1.6 Arial,sans-serif"><main style="max-width:1000px;margin:auto"><p style="color:#622F2E;text-transform:uppercase;letter-spacing:2px">Local preview · no emails sent</p><h1 style="font:44px Georgia,serif">pikaanghana service emails</h1><p>Safe sample data only. Delivery remains separate from rendering and requires an enabled email provider.</p><div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:20px">${previews.map(preview => { const filename = preview.id.replaceAll(".", "-"); return `<article style="padding:24px;background:#FFFDFA;border:1px solid #BBAA9F"><small style="color:#777648">${escape(preview.id)}</small><h2 style="font:26px Georgia,serif">${escape(preview.label)}</h2><p>${escape(preview.description)}</p><a style="color:#622F2E" href="${filename}.html">Open HTML email</a> · <a style="color:#622F2E" href="${filename}.txt">Plain text</a></article>`; }).join("")}</div></main></body></html>`);
console.log(`Rendered ${previews.length} local email previews in ${output}. No email was sent.`);
