import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { inputLimits } from "../../../lib/input-limits";
import { outlinePoints, shapeCategories, shapeIds, shapes, type ShapeId } from "../domain/shapes";
import { IconButton } from "./property-controls";

export const shapeDragType = "application/x-vizao-shape";
export const quickShapes = shapeIds
  .filter((id) => shapes[id].quickOrder !== undefined)
  .sort((a, b) => (shapes[a].quickOrder ?? 0) - (shapes[b].quickOrder ?? 0));

function ShapeIcon({ id }: { id: ShapeId }) {
  const shape = shapes[id];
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

export function ShapeButtons({ items, selected, onSelect, draggable = false }: {
  items: readonly ShapeId[];
  selected?: ShapeId;
  onSelect: (id: ShapeId) => void;
  draggable?: boolean;
}) {
  const [hover, setHover] = useState<{ id: ShapeId; anchor: HTMLElement }>();
  const [tooltip, setTooltip] = useState<{ id: ShapeId; x: number; y: number; below: boolean }>();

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
    <div className="diagram-shape-grid">
      {items.map((id) => (
        <div key={id} draggable={draggable}
          onPointerEnter={(event) => {
            if (event.pointerType === "mouse") setHover({ id, anchor: event.currentTarget });
          }}
          onPointerLeave={clearHover}
          onPointerDown={clearHover}
          onDragStart={draggable ? (event) => {
            event.dataTransfer.effectAllowed = "copy";
            event.dataTransfer.setData(shapeDragType, id);
          } : undefined}>
          <IconButton label={shapes[id].name} icon={<ShapeIcon id={id} />} pressed={id === selected}
            nativeTooltip={false} onClick={() => { clearHover(); onSelect(id); }} />
        </div>
      ))}
      {tooltip && hover?.id === tooltip.id && items.includes(tooltip.id) && createPortal(
        <span className="diagram-shape-tooltip" aria-hidden="true" data-below={tooltip.below}
          style={{ left: tooltip.x, top: tooltip.y }}>
          {shapes[tooltip.id].name}
        </span>,
        document.body,
      )}
    </div>
  );
}

export function ShapeLibrary({ selected, onSelect, onClose }: {
  selected?: ShapeId;
  onSelect: (id: ShapeId) => void;
  onClose: () => void;
}) {
  const [search, setSearch] = useState("");
  const term = search.trim().toLowerCase();
  const results = shapeIds.filter((id) => {
    const shape = shapes[id];
    if (shape.category === "text") return false;
    return `${shape.name} ${shapeCategories[shape.category]}`.toLowerCase().includes(term);
  });

  return (
    <>
      <header className="diagram-shape-library-header">
        <h2>Shapes / elements</h2>
        <IconButton label="Close shapes and elements" icon="close" onClick={onClose} />
      </header>
      <label className="diagram-field">
        <input type="search" placeholder="Search shapes" {...inputLimits.shapeSearch} value={search}
          onChange={(event) => setSearch(event.currentTarget.value)} autoFocus />
      </label>
      {Object.entries(shapeCategories).map(([category, name]) => {
        const items = results.filter((id) => shapes[id].category === category);
        if (!items.length) return null;
        return (
          <section className="diagram-shape-library-category" key={category} aria-label={name}>
            <h3>{name}</h3>
            <ShapeButtons items={items} selected={selected} onSelect={onSelect} draggable />
          </section>
        );
      })}
      {!results.length && <p className="diagram-muted" role="status">No shapes found.</p>}
    </>
  );
}
