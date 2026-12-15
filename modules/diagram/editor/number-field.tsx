export function NumberField({ label, value, min, max, onChange }: {
  label: string; value: number; min: number; max: number; onChange: (value: number) => void;
}) {
  return (
    <label className="diagram-field">
      {label}
      <input
        key={value}
        type="number"
        step="any"
        min={min}
        max={max}
        defaultValue={value}
        onFocus={(event) => event.currentTarget.select()}
        onBlur={({ currentTarget }) => {
          const next = currentTarget.valueAsNumber;
          if (currentTarget.validity.valid && Number.isFinite(next) && next !== value) onChange(next);
          else currentTarget.value = String(value);
        }}
        onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }}
      />
    </label>
  );
}

