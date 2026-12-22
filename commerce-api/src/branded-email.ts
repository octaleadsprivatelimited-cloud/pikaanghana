import { escapeEmailHtml as escape } from "./email-template-safety.js";

/** Pass plain text only. A code given on its own line is rendered in the code panel. */
export function brandedEmail(subject: string, text: string, code?: string): string {
  const heading = escape(subject);
  const paragraphs = text.replace(/\r\n?/g, "\n").split(/\n[ \t]*\n+/)
    .map(part => part.trim()).filter(part => part && part !== code)
    .map(part => `<p style="margin:0 0 16px;font:16px/1.6 Arial,sans-serif;color:#38252b;overflow-wrap:anywhere;word-break:break-word">${escape(part).replaceAll("\n", "<br>")}</p>`)
    .join("");
  const panel = code ? `<div style="margin:0 0 24px;padding:16px 8px;background:#f8f3ea;border:1px solid #bbaa9f;border-radius:8px;text-align:center">
    <p style="margin:0 0 6px;color:#622f2e;font:600 13px/1.4 Arial,sans-serif">Verification code</p>
    <strong dir="ltr" style="font:bold 30px/1.3 'Courier New',monospace;letter-spacing:4px;color:#1c0710">${escape(code)}</strong>
  </div>` : "";
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${heading}</title>
</head>
<body style="margin:0;padding:0;background:#f6f2ea;color:#1c0710">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#f6f2ea">
    <tr><td align="center" style="padding:24px 12px">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;table-layout:fixed;background:#fffdfa;border:1px solid #ded5ce">
        <tr><td align="center" style="padding:24px 12px;background:#1c0710;border-bottom:4px solid #777648;color:#fffdfa;font:32px/1.15 Georgia,serif;letter-spacing:-1px">pikaanghana</td></tr>
        <tr><td align="left" style="padding:30px 24px 12px">
          <h1 style="margin:0 0 22px;color:#622f2e;font:normal 26px/1.25 Georgia,serif;overflow-wrap:anywhere;word-break:break-word">${heading}</h1>
          ${panel}${paragraphs}
        </td></tr>
        <tr><td align="center" style="padding:16px;border-top:1px solid #bfc3c7;color:#622f2e;font:13px/1.5 Arial,sans-serif">${code ? "Account verification" : "Order information"} &middot; pikaanghana</td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;
}
