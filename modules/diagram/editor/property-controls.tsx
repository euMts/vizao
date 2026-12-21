import { useId, useRef, type ReactElement, type ReactNode, type SyntheticEvent } from "react";
import { inputLimits } from "../../../lib/input-limits";

const icons = {
  brand: "M2.5 5l4 10 4-10m1 10 6-10",
  cursor: "M4 2l11 9-5 1-2 5z",
  hand: "M7 10V5a1 1 0 0 1 2 0v4-6a1 1 0 0 1 2 0v6-5a1 1 0 0 1 2 0v5-3a1 1 0 0 1 2 0v6a5 5 0 0 1-9 3l-2-3a1 1 0 0 1 1.5-1.3L7 12",
  panel: "M3 4h14v12H3z M12 4v12",
  assistant: "M10 2.2l1.1 3.8 3.7 1.2-3.7 1.5L10 13l-1.1-4.3L5.2 7.2l3.7-1.2z M15.2 12.2l.6 1.8 1.8.6-1.8.7-.6 1.7-.5-1.7-1.8-.7 1.8-.6z",
  plus: "M10 4v12 M4 10h12",
  close: "M5 5l10 10 M15 5L5 15",
  search: "M13 8.5a4.5 4.5 0 1 1-9 0 4.5 4.5 0 0 1 9 0z M12 12l4 4",
  chevronDown: "M5 8l5 5 5-5",
  more: "M3.5 10h1 M9.5 10h1 M15.5 10h1",
  layers: "M2 7l8-4 8 4-8 4z M2 10l8 4 8-4 M2 13l8 4 8-4",
  history: "M3 4v5h5 M3.5 9a7 7 0 1 1 1.7 6.1 M10 6v4l3 2",
  align: "M3 4h14 M3 10h9 M3 16h14",
  distributeHorizontal: "M4 4v12 M16 4v12 M7 10h6",
  distributeVertical: "M4 4h12 M4 16h12 M10 7v6",
  lock: "M6 9V7a4 4 0 0 1 8 0v2 M5 9h10v8H5z",
  unlock: "M9 9V7a3 3 0 0 1 5.2-2 M5 9h10v8H5z",
  eye: "M2 10s3.2-5 8-5 8 5 8 5-3.2 5-8 5-8-5-8-5z M10 12.2a2.2 2.2 0 1 0 0-4.4 2.2 2.2 0 0 0 0 4.4z",
  eyeOff: "M3 4l14 12 M6.2 6.6C4.2 7.8 2 10 2 10s3.2 5 8 5c1.1 0 2.1-.3 3-.7 M10 5c4.8 0 8 5 8 5a16 16 0 0 1-2.1 2.5",
  frame: "M4 8V4h4 M12 4h4v4 M16 12v4h-4 M8 16H4v-4",
  container: "M3 4h14v12H3z M3 8h14",
  layerFront: "M3 3h14 M10 16V6 M6 10l4-4 4 4",
  layerForward: "M10 16V4 M6 8l4-4 4 4",
  layerBackward: "M10 4v12 M6 12l4 4 4-4",
  layerBack: "M3 17h14 M10 4v10 M6 10l4 4 4-4",
  trash: "M4 6h12 M8 6V4h4v2 M6 6l1 10h6l1-10 M9 9v4 M11 9v4",
  shapes: "M3 3h7v7H3z M17 13.5a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0z",
  undo: "M7 4L3 8l4 4 M3 8h9a4 4 0 0 1 0 8H9",
  redo: "M13 4l4 4-4 4 M17 8H8a4 4 0 0 0 0 8h3",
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
  download: "M10 3v10 M6 9l4 4 4-4 M4 16h12",
} as const;

export type IconName = keyof typeof icons;

export function Icon({ name }: { name: IconName }) {
  return (
    <svg viewBox="0 0 20 20" aria-hidden="true" fill="none" stroke="currentColor"
      strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <path d={icons[name]} />
    </svg>
  );
}

export const editingPausedMessage = "Assistant is working. Editing is temporarily disabled.";
export const assistantWorkingTitle = "AI is working...";
export const assistantWorkingDescription = "Editing is temporarily disabled.";

export function IconButton({ label, icon, onClick, pressed, expanded, controls, shortcut, disabled, swatch, nativeTooltip = true, showLabel = false, context, disabledReason }: {
  label: string;
  icon: IconName | ReactElement;
  onClick: () => void;
  pressed?: boolean;
  expanded?: boolean;
  controls?: string;
  shortcut?: { label: string; keys: string };
  disabled?: boolean;
  disabledReason?: string;
  nativeTooltip?: boolean;
  showLabel?: boolean;
  context?: string;
  swatch?: { color: string; opacity?: number };
}) {
  const descriptionId = useId();
  return (
    <button type="button" className="diagram-property-button" data-show-label={showLabel || undefined}
      aria-label={context ? `${label}, ${context}` : label}
      aria-describedby={disabledReason ? descriptionId : undefined}
      title={disabledReason ?? (nativeTooltip ? (shortcut ? `${label} (${shortcut.label})` : label) : undefined)}
      aria-keyshortcuts={shortcut?.keys}
      aria-pressed={pressed} aria-expanded={expanded} aria-controls={controls} disabled={disabled}
      onClick={onClick}>
      {disabledReason && <span id={descriptionId} className="sr-only">{disabledReason}</span>}
      {typeof icon === "string" ? <Icon name={icon} /> : icon}
      {showLabel && <span className="diagram-property-button-label">{label}</span>}
      {context && <span className="diagram-property-button-context">{context}</span>}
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
  const edit = useRef<{ color: string; group: symbol } | undefined>(undefined);

  function applyColor({ currentTarget }: SyntheticEvent<HTMLInputElement>) {
    const next = currentTarget.value;
    if (next === (edit.current?.color ?? color) || !inputLimits.color.pattern.test(next)) return;
    const group = edit.current?.group ?? Symbol();
    edit.current = { color: next, group };
    onChange(next, group);
  }

  return <label className="diagram-color">
    {label}
    <input type="color" value={color}
      onBlur={() => { edit.current = undefined; }}
      onClick={() => { edit.current = undefined; }}
      onInput={applyColor} onChange={applyColor} />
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
