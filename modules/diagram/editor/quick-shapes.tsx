import { useState, type KeyboardEvent } from "react";
import { searchShapes, type ShapeId } from "../domain/shapes";
import { EmptyShapeSearch, quickShapes, ShapeButtons, ShapeSearch } from "./shape-library";

export function quickShapeKey(key: string, index: number, count: number, inSearch: boolean, columns: number) {
  if (key === "Escape") return { dismiss: true };
  if (!count) return;
  if (inSearch) {
    if (key === "Enter") return { select: 0 };
    if (key === "ArrowDown") return { focus: 0 };
    if (key === "ArrowUp") return { focus: count - 1 };
    return;
  }
  if (index < 0) return;
  if (key === "ArrowRight") return { focus: Math.min(index + 1, count - 1) };
  if (key === "ArrowLeft") return { focus: Math.max(index - 1, 0) };
  if (key === "ArrowDown" && index + columns < count) return { focus: index + columns };
  if (key === "ArrowUp") return { focus: index >= columns ? index - columns : "search" as const };
}

export function QuickShapes({ id, selected, getRecentShapes, onSelect, onMore, onDismiss }: {
  id: string;
  selected?: ShapeId;
  getRecentShapes: () => readonly ShapeId[];
  onSelect: (id: ShapeId) => void;
  onMore: (query: string) => void;
  onDismiss: () => void;
}) {
  const [recent] = useState(getRecentShapes);
  const [query, setQuery] = useState("");
  const searching = Boolean(query.trim());
  const results = searching ? searchShapes(query) : [];
  const options = searching ? results : [...quickShapes, ...recent];

  function navigate(event: KeyboardEvent<HTMLElement>) {
    // The search field keeps its native editing keys. Canvas listeners must not handle them.
    event.stopPropagation();
    if (event.defaultPrevented || event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
    if (!(event.target instanceof HTMLElement)) return;
    const input = event.currentTarget.querySelector("input");
    const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>(".diagram-shape-grid button"));
    const index = event.target instanceof HTMLButtonElement ? buttons.indexOf(event.target) : -1;
    const action = quickShapeKey(event.key, index, options.length, event.target === input, searching ? 1 : 4);
    if (!action) return;
    event.preventDefault();
    if (action.dismiss) onDismiss();
    else if (action.select !== undefined) onSelect(options[action.select]);
    else if (action.focus === "search") input?.focus();
    else if (action.focus !== undefined) buttons[action.focus]?.focus();
  }

  return (
    <section id={id} className="diagram-tool-popover diagram-property-popover" role="dialog"
      aria-label="Quick shapes" onKeyDown={navigate}>
      <ShapeSearch value={query} onChange={setQuery} />
      <div className="diagram-quick-shapes-scroll" data-searching={searching || undefined}>
        {searching ? (results.length
          ? <ShapeButtons items={results} selected={selected} onSelect={onSelect} showLabel showContext />
          : <EmptyShapeSearch />) : (
          <>
            <h3>Basic shapes</h3>
            <ShapeButtons items={quickShapes} selected={selected} onSelect={onSelect} />
            {recent.length > 0 && <>
              <h3>Recently used</h3>
              <ShapeButtons items={recent} selected={selected} onSelect={onSelect} showLabel />
            </>}
          </>
        )}
      </div>
      <button type="button" className="diagram-shape-more" onClick={() => onMore(query)}>More options</button>
    </section>
  );
}
