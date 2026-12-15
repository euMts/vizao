import { useRef, type ReactNode } from "react";
import { inputLimits } from "../../../lib/input-limits";

const icons = {
  fill: "M3 10l7-7 7 7-7 7z M4 11h12 M18 13c-2 3-3 4 0 5 3-1 2-2 0-5z",
  border: "M4 4h12v12H4z",
  text: "M4 16l6-12 6 12 M6 12h8",
  size: "M4 15V5h12v10z M2 18h16 M2 17v2 M18 17v2",
  fontSize: "M3 15l4-9 4 9 M4.5 12h5 M15 6v9 M13 8l2-2 2 2 M13 13l2 2 2-2",
  left: "M3 4h14 M3 8h8 M3 12h14 M3 16h8",
  centerHorizontal: "M3 4h14 M6 8h8 M3 12h14 M6 16h8",
  right: "M3 4h14 M9 8h8 M3 12h14 M9 16h8",
  top: "M3 3h14 M7 6v10 M13 6v6",
  centerVertical: "M3 10h14 M7 4v12 M13 6v8",
  bottom: "M3 17h14 M7 4v10 M13 8v6",
  solid: "M2 10h16",
  dashed: "M2 10h3 M8.5 10h3 M15 10h3",
  arrow: "M3 10h14 M12 5l5 5-5 5",
  reverse: "M3 6h14 M14 3l3 3-3 3 M17 14H3 M6 11l-3 3 3 3",
  route: "M4 15V5h12 M2 15a2 2 0 1 0 4 0 2 2 0 1 0-4 0 M14 5a2 2 0 1 0 4 0 2 2 0 1 0-4 0",
  stroke: "M4 15L16 5",
} as const;

export type IconName = keyof typeof icons;

export function IconButton({ label, icon, onClick, pressed, expanded, controls, swatch }: {
  label: string;
  icon: IconName;
  onClick: () => void;
  pressed?: boolean;
  expanded?: boolean;
  controls?: string;
  swatch?: { color: string; opacity?: number };
}) {
  return (
    <button type="button" className="diagram-property-button" aria-label={label} title={label}
      aria-pressed={pressed} aria-expanded={expanded} aria-controls={controls}
      onClick={onClick}>
      <svg viewBox="0 0 20 20" aria-hidden="true" fill="none" stroke="currentColor"
        strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
        <path d={icons[icon]} />
      </svg>
      {swatch && <span className="diagram-property-swatch" aria-hidden="true">
        <span style={{ background: swatch.color, opacity: (swatch.opacity ?? 100) / 100 }} />
      </span>}
    </button>
  );
}

export function PropertySeparator() {
  return <span role="separator" aria-orientation="vertical" className="diagram-property-separator" />;
}

export function PropertyChoices<T extends string>({ label, value, choices, onChange }: {
  label: string;
  value: T;
  choices: ReadonlyArray<{ value: T; label: string; icon: IconName }>;
  onChange: (value: T) => void;
}) {
  return <div className="diagram-property-choices" role="group" aria-label={label}>
    {choices.map((choice) => <IconButton key={choice.value} label={choice.label} icon={choice.icon}
      pressed={value === choice.value} onClick={() => onChange(choice.value)} />)}
  </div>;
}

export function ColorField({ label, color, onChange }: {
  label: string; color: string; onChange: (color: string, group: symbol) => void;
}) {
  const group = useRef<symbol | undefined>(undefined);
  return <label className="diagram-color">
    {label}
    <input type="color" value={color} onBlur={() => { group.current = undefined; }}
      onClick={() => { group.current = undefined; }}
      onChange={(event) => {
        if (inputLimits.color.pattern.test(event.currentTarget.value)) {
          onChange(event.currentTarget.value, group.current ??= Symbol());
        }
      }} />
  </label>;
}

export function PaintFields({ color, opacity, onColorChange, onOpacityChange, children }: {
  color: string;
  opacity: number;
  onColorChange: (color: string, group: symbol) => void;
  onOpacityChange: (opacity: number, group?: symbol) => void;
  children?: ReactNode;
}) {
  const group = useRef<symbol | undefined>(undefined);
  const endGesture = () => { group.current = undefined; };
  return <>
    <ColorField label="Color" color={color} onChange={onColorChange} />
    <label className="diagram-field">
      <span>Opacity <output>{opacity}%</output></span>
      <input type="range" {...inputLimits.opacity} value={opacity}
        onPointerUp={endGesture} onPointerCancel={endGesture} onBlur={endGesture} onKeyUp={endGesture}
        onChange={(event) => onOpacityChange(event.currentTarget.valueAsNumber, group.current ??= Symbol())} />
    </label>
    <button type="button" aria-pressed={opacity === 0} onClick={() => onOpacityChange(opacity ? 0 : 100)}>
      Transparent
    </button>
    {children}
  </>;
}
