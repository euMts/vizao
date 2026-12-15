import { useRef, useState } from "react";

export function NumberField({ label, value, min, max, live = false, onChange }: {
  label: string;
  value: number;
  min: number;
  max: number;
  live?: boolean;
  onChange: (value: number, group?: symbol) => void;
}) {
  const [draft, setDraft] = useState<string>();
  const group = useRef<symbol | undefined>(undefined);

  return (
    <label className="diagram-field">
      {label}
      <input
        key={live ? undefined : value}
        type="number"
        step="any"
        min={min}
        max={max}
        value={live ? draft ?? String(value) : undefined}
        defaultValue={live ? undefined : value}
        onFocus={(event) => event.currentTarget.select()}
        onChange={live ? ({ currentTarget }) => {
          setDraft(currentTarget.value);
          const next = currentTarget.valueAsNumber;
          if (currentTarget.validity.valid && Number.isFinite(next) && next !== value) {
            onChange(next, group.current ??= Symbol());
          }
        } : undefined}
        onBlur={({ currentTarget }) => {
          if (live) {
            setDraft(undefined);
            group.current = undefined;
            return;
          }
          const next = currentTarget.valueAsNumber;
          if (currentTarget.validity.valid && Number.isFinite(next) && next !== value) onChange(next);
          else currentTarget.value = String(value);
        }}
        onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }}
      />
    </label>
  );
}

