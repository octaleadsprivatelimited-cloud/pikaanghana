import type { ReactNode } from "react";

function inline(text: string) {
  return text.split(/(\*\*[^*\n]+\*\*|\*[^*\n]+\*)/).map((part, index) =>
    part.startsWith("**") && part.endsWith("**") && part.length > 4 ? <strong key={index}>{part.slice(2, -2)}</strong> :
    part.startsWith("*") && part.endsWith("*") && part.length > 2 ? <em key={index}>{part.slice(1, -1)}</em> : part);
}

export function ProductDescription({ value, formatted }: { value: string; formatted?: boolean }) {
  if (!formatted) return <p className="detail-copy">{value}</p>;
  const blocks: ReactNode[] = [];
  let items: string[] = [];
  const flush = () => {
    if (!items.length) return;
    blocks.push(<ul key={blocks.length}>{items.map((item, index) => <li key={index}>{inline(item)}</li>)}</ul>);
    items = [];
  };
  for (const line of value.split(/\r?\n/)) {
    if (/^[-*]\s+/.test(line)) { items.push(line.slice(2)); continue; }
    flush();
    if (!line.trim()) continue;
    if (/^#{1,3}\s+/.test(line)) blocks.push(<h3 key={blocks.length}>{inline(line.replace(/^#+\s+/, ""))}</h3>);
    else blocks.push(<p key={blocks.length}>{inline(line)}</p>);
  }
  flush();
  return <div className="detail-copy product-formatted-description">{blocks}</div>;
}
