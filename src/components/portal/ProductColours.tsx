import { useState } from "react";
import { Plus, X } from "lucide-react";
import { productColour, swatches } from "@/lib/colour-swatches";

type Props = {
  values: string[];
  colours?: Record<string, string>;
  blocked: boolean;
  onAdd: (name: string, hex: string) => void;
  onChange: (name: string, hex: string) => void;
  onRemove: (name: string) => void;
};

export function ProductColours({ values, colours, blocked, onAdd, onChange, onRemove }: Props) {
  const [name, setName] = useState("");
  const [hex, setHex] = useState("#622f2e");
  const label = name.trim();
  const duplicate = values.some(value => value.toLowerCase() === label.toLowerCase());
  const valid = /^#[0-9a-f]{6}$/i.test(hex);
  const invalidName = label.includes(",") || ["__proto__", "constructor", "prototype"].includes(label);
  const canAdd = Boolean(label && !duplicate && valid && !invalidName && !blocked);
  const add = () => {
    if (!canAdd) return;
    onAdd(label, hex);
    setName("");
    setHex("#622f2e");
  };
  return <section className="panel product-admin-card">
    <header><div><h3>Product colours</h3><p>Choose the shade shoppers see. Each new colour has its own stock for every size.</p></div></header>
    <div className="product-colours">
      {values.map(value => {
        const colour = productColour({ presentation: { colourSwatches: colours } }, value);
        return <div className="admin-shade" key={value}>
          <input type="color" aria-label={`Swatch for ${value}`} value={colour ?? "#000000"} onChange={e => onChange(value, e.target.value)} />
          <div><strong>{value}</strong><small>{colour?.toUpperCase() ?? "Pick a shade"}</small></div>
          <button type="button" aria-label={`Remove colour ${value}`} onClick={() => onRemove(value)}><X size={16} /></button>
        </div>;
      })}
      {blocked ? <p>Remove an option or reduce variant combinations before adding another colour.</p> : <>
        <div className="admin-shade-create">
          <label>Colour name<input maxLength={100} placeholder="e.g. Plum" list="product-shades" value={name} onChange={e => {
            setName(e.target.value);
            const preset = swatches.get(e.target.value.trim().toLowerCase());
            if (preset) setHex(preset);
          }} /></label>
          <datalist id="product-shades">{[...swatches.keys()].map(key => <option key={key} value={key[0].toUpperCase() + key.slice(1)} />)}</datalist>
          <label>Hex code<input value={hex} maxLength={7} aria-invalid={!valid} onChange={e => setHex(e.target.value)} /></label>
          <input aria-label="New colour picker" type="color" value={valid ? hex : "#000000"} onChange={e => setHex(e.target.value)} />
          <button className="secondary" type="button" disabled={!canAdd} onClick={add}><Plus size={16} /> Add colour</button>
        </div>
        <small role="status">{duplicate ? "That colour already exists." : invalidName ? "Choose another colour name without commas." : !valid ? "Enter six hex digits after #." : "Choose a preset or enter a custom name and shade. Set stock before publishing."}</small>
      </>}
    </div>
  </section>;
}
