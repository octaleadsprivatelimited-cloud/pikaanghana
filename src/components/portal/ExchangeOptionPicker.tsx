import { useEffect, useState } from "react";
import { commerceApi } from "@/lib/commerce-api";

type Option = { id: string; name: string; title: string; sku: string; available: number; returnVariantIds: string[] };

export function ExchangeOptionPicker({ endpoint, selection, value, onChange, disabled }: {
  endpoint: string;
  selection: Array<{ variantId: string; quantity: number }>;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
}) {
  const [result, setResult] = useState<{ endpoint: string; options: Option[]; error?: string }>();
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let current = true;
    commerceApi<Option[]>(endpoint).then(options => {
      if (current) setResult({ endpoint, options });
    }).catch(error => {
      if (current) setResult({ endpoint, options: [], error: error instanceof Error ? error.message : "Replacement options could not be loaded" });
    });
    return () => { current = false; };
  }, [endpoint, retry]);
  const active = result?.endpoint === endpoint ? result : null;
  const quantity = selection.reduce((total, item) => total + item.quantity, 0);
  const options = active?.options.filter(option => option.available >= quantity && selection.every(item => option.returnVariantIds.includes(item.variantId))) || [];
  const invalidSelection = Boolean(active && value && !options.some(option => option.id === value));
  useEffect(() => {
    if (invalidSelection) onChange("");
  }, [invalidSelection, onChange]);
  if (!active) return <p role="status">Loading replacement options…</p>;
  if (active.error) return <p role="alert">{active.error} <button className="secondary" type="button" onClick={() => { setResult(undefined); setRetry(value => value + 1); }}>Retry</button></p>;
  if (!quantity) return <p>Choose the affected quantity first.</p>;
  if (!options.length) return <p>No replacement has enough stock for these items. Choose units from one product or continue with a return.</p>;
  return <label>Replacement variant<select value={value} onChange={event => onChange(event.target.value)} disabled={disabled} required>
    <option value="">Choose an available variant</option>
    {options.map(option => <option value={option.id} key={option.id}>{option.name} · {option.title || option.sku} ({option.sku})</option>)}
  </select></label>;
}
