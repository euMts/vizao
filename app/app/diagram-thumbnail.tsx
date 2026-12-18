import { useEffect, useId, useRef, useState } from "react";
import { shapes } from "@/modules/diagram/domain/shapes";
import type { DiagramPreview } from "@/modules/diagram/domain/thumbnail";
import { CardArtwork, ContainerFill } from "@/modules/diagram/editor/card-artwork";
import { ConnectionArrow } from "@/modules/diagram/editor/connection-arrow";
import { Icon } from "@/modules/diagram/editor/property-controls";

export function DiagramThumbnail({ preview }: { preview: DiagramPreview }) {
  const frame = useRef<HTMLDivElement>(null);
  const markerPrefix = useId();
  const [scale, setScale] = useState(0);
  const { empty } = preview;
  const { x, y, width, height } = preview.bounds;

  useEffect(() => {
    const element = frame.current;
    if (empty || !element) return;
    const observer = new ResizeObserver(([entry]) => {
      const { width: availableWidth, height: availableHeight } = entry.contentRect;
      setScale(Math.min(availableWidth / width, availableHeight / height, 1));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [empty, width, height]);

  if (empty) {
    return <div className="dashboard-thumbnail dashboard-thumbnail-empty" aria-hidden="true"><Icon name="frame" /></div>;
  }

  return (
    <div className="dashboard-thumbnail" aria-hidden="true">
      <div className="dashboard-thumbnail-frame" ref={frame}>
        <div className="dashboard-thumbnail-artwork" style={{ width, height, transform: `translate(-50%, -50%) scale(${scale})` }}>
          {preview.nodes.map((node) => <ContainerFill key={node.id} node={node} origin={{ x, y }} />)}
          <svg className="dashboard-thumbnail-edges" viewBox={`${x} ${y} ${width} ${height}`} fill="none">
            {preview.edges.map(({ d, arrow, ...paint }, index) => {
              const markerId = `${markerPrefix}-${index}`;
              return (
                <g key={markerId}>
                  {arrow && <ConnectionArrow id={markerId} stroke={paint.stroke} />}
                  <path d={d} {...paint} markerEnd={arrow ? `url(#${markerId})` : undefined} />
                </g>
              );
            })}
          </svg>
          {preview.nodes.map((node) => (
            <div className="diagram-card-frame dashboard-thumbnail-node" key={node.id}
              data-content-sized={shapes[node.type].capabilities.contentSizing || undefined}
              style={{ left: node.position.x - x, top: node.position.y - y, ...node.size, transform: `rotate(${node.rotation ?? 0}deg)` }}>
              <CardArtwork separateContainerFill={shapes[node.type].capabilities.container} node={node} label={node.label} />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
