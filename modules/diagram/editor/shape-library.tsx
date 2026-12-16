import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { inputLimits } from "../../../lib/input-limits";
import { outlinePoints, searchShapeLibrary, shapeCategories, shapeIds, shapes, type ShapeId } from "../domain/shapes";
import { ShapeAsset } from "./shape-asset";
import { IconButton } from "./property-controls";

export const shapeDragType = "application/x-vizao-shape";
export const quickShapes = shapeIds
  .filter((id) => shapes[id].quickOrder !== undefined)
  .sort((a, b) => (shapes[a].quickOrder ?? 0) - (shapes[b].quickOrder ?? 0));

function ShapeIcon({ id }: { id: ShapeId }) {
  const shape = shapes[id];
  if (shape.asset) return <span className="diagram-library-icon"><ShapeAsset asset={shape.asset} /></span>;
  const scale = 100 / Math.max(shape.size.width, shape.size.height);
  const size = { width: shape.size.width * scale, height: shape.size.height * scale };
  return (
    <svg viewBox={`${(size.width - 110) / 2} ${(size.height - 110) / 2} 110 110`} aria-hidden="true"
      fill="none" stroke="currentColor" strokeWidth="8" strokeLinejoin="round">
      <polygon points={outlinePoints(shape.outline, size)} />
      {shape.details.map((line, index) => <polyline key={index} points={outlinePoints(line, size)} />)}
    </svg>
  );
}

export function ShapeButtons({ items, selected, onSelect, draggable = false, showLabel = false, showContext = false }: {
  items: readonly ShapeId[];
  selected?: ShapeId;
  onSelect: (id: ShapeId) => void;
  draggable?: boolean;
  showLabel?: boolean;
  showContext?: boolean;
}) {
  const [hover, setHover] = useState<{ id: ShapeId; anchor: HTMLElement }>();
  const [tooltip, setTooltip] = useState<{ id: ShapeId; x: number; y: number; below: boolean }>();
  const names = new Map<string, number>();
  if (showContext) {
    for (const id of items) {
      const name = shapes[id].name.toLowerCase();
      names.set(name, (names.get(name) ?? 0) + 1);
    }
  }

  const clearHover = useCallback(() => {
    setHover(undefined);
    setTooltip(undefined);
  }, []);

  useEffect(() => {
    if (!hover) return;
    const timer = window.setTimeout(() => {
      if (!hover.anchor.getClientRects().length) return;
      const { left, width, top, bottom } = hover.anchor.getBoundingClientRect();
      const below = top < 40;
      setTooltip({ id: hover.id, x: left + width / 2, y: below ? bottom : top, below });
    }, 500);
    window.addEventListener("scroll", clearHover, true);
    window.addEventListener("resize", clearHover);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("scroll", clearHover, true);
      window.removeEventListener("resize", clearHover);
    };
  }, [hover, clearHover]);

  return (
    <div className="diagram-shape-grid" data-show-label={showLabel || undefined}>
      {items.map((id) => (
        <div key={id} draggable={draggable}
          onPointerEnter={(event) => {
            if (event.pointerType === "mouse") setHover({ id, anchor: event.currentTarget });
          }}
          onPointerLeave={clearHover}
          onPointerDown={clearHover}
          onFocus={(event) => {
            if (event.target.matches(":focus-visible")) setHover({ id, anchor: event.currentTarget });
          }}
          onBlur={clearHover}
          onDragStart={draggable ? (event) => {
            event.dataTransfer.effectAllowed = "copy";
            event.dataTransfer.setData(shapeDragType, id);
          } : undefined}>
          <IconButton label={shapes[id].name} icon={<ShapeIcon id={id} />} pressed={id === selected}
            context={(names.get(shapes[id].name.toLowerCase()) ?? 0) > 1
              ? shapes[id].vendor ?? shapeCategories[shapes[id].category] : undefined}
            nativeTooltip={false} showLabel={showLabel} onClick={() => { clearHover(); onSelect(id); }} />
        </div>
      ))}
      {tooltip && hover?.id === tooltip.id && items.includes(tooltip.id) && createPortal(
        <span className="diagram-shape-tooltip" aria-hidden="true" data-below={tooltip.below}
          style={{ left: tooltip.x, top: tooltip.y }}>
          {showLabel ? shapes[tooltip.id].description ?? shapes[tooltip.id].name : shapes[tooltip.id].name}
        </span>,
        document.body,
      )}
    </div>
  );
}

export function ShapeSearch({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="diagram-field diagram-shape-search">
      <input ref={input} type="search" aria-label="Search shapes" placeholder="Search shapes..." {...inputLimits.shapeSearch}
        value={value} onChange={(event) => onChange(event.currentTarget.value)} autoFocus />
      {value && <IconButton label="Clear search" icon="close" onClick={() => {
        onChange("");
        input.current?.focus({ preventScroll: true });
      }} />}
    </div>
  );
}

export function EmptyShapeSearch() {
  return <p className="diagram-muted" role="status">No shapes found.</p>;
}

export function ShapeLibrary({ selected, onSelect, onClose, initialSearch }: {
  selected?: ShapeId;
  onSelect: (id: ShapeId) => void;
  onClose: () => void;
  initialSearch: string;
}) {
  const [search, setSearch] = useState(initialSearch);
  const categories = searchShapeLibrary(search);
  const searching = Boolean(search.trim());
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [searchExpanded, setSearchExpanded] = useState<Record<string, boolean>>({});

  return (
    <>
      <header className="diagram-shape-library-header">
        <h2>Shapes / elements</h2>
        <IconButton label="Close shapes and elements" icon="close" onClick={onClose} />
      </header>
      <ShapeSearch value={search} onChange={(value) => {
        setSearch(value);
        setSearchExpanded({});
      }} />
      <div className="diagram-shape-library-scroll">
        {categories.map(({ id, name, groups }) => {
          const open = searching ? searchExpanded[id] ?? true : expanded[id] ?? id === "basic";
          const setOpen = searching ? setSearchExpanded : setExpanded;
          return (
            <section className="diagram-shape-library-category" key={id}>
              <h3><button type="button" aria-expanded={open} className="diagram-shape-category-toggle"
                onClick={() => setOpen((current) => ({ ...current, [id]: !open }))}>{name}</button></h3>
              {open && groups.map(({ name: subcategory, items }) => (
                <div key={subcategory} className="diagram-shape-library-group">
                  {subcategory && <h4>{subcategory}</h4>}
                  <ShapeButtons items={items} selected={selected} onSelect={onSelect} draggable showLabel />
                </div>
              ))}
            </section>
          );
        })}
        {!categories.length && <EmptyShapeSearch />}
      </div>
      <footer className="diagram-shape-library-links">
        <a href="/app/shape-credits" target="_blank" rel="noreferrer">Icon credits</a>
        <a href="https://github.com/euMts/vizao/issues/new?template=feature_request.yml"
          target="_blank" rel="noreferrer">Request an icon</a>
      </footer>
    </>
  );
}
