import { useMemo, useState } from "react";
import "./SearchableRegistrySelect.css";

export default function SearchableRegistrySelect({ value = "", options = [], onChange, placeholder = "Search and select", inputStyle, ariaLabel, id, name, disabled = false }) {
  const [open, setOpen] = useState(false);
  const generatedId = id || String(ariaLabel || "chris-searchable-registry-select").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const query = String(value || "").trim().toLowerCase();
  const filtered = useMemo(() => options.filter((option) =>
    !query || String(option.label).toLowerCase().includes(query)
  ).slice(0, 50), [options, query]);

  return <div className="chris-searchable-select">
    <input type="search" disabled={disabled} id={generatedId} name={name || generatedId} value={value} aria-label={ariaLabel} aria-expanded={open} aria-autocomplete="list" placeholder={placeholder} autoComplete="off" style={inputStyle}
      onFocus={() => setOpen(true)}
      onChange={(event) => { onChange(event.target.value, null); setOpen(true); }}
      onBlur={() => window.setTimeout(() => setOpen(false), 120)} />
    <div className="chris-searchable-options" role="listbox" hidden={!open || disabled}>
      {filtered.map((option) => <button key={option.value} type="button" role="option" aria-selected={option.label === value}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => { onChange(option.label, option); setOpen(false); }}>{option.label}</button>)}
      {!filtered.length && <span>No supported option matches this search.</span>}
    </div>
  </div>;
}
