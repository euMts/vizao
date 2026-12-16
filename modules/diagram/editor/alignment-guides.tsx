import { ViewportPortal, useViewportStore } from "@xyflow/react";
import type { AlignmentGuide } from "../geometry/guides";

export function AlignmentGuides({ guides }: { guides: readonly AlignmentGuide[] }) {
  const zoom = useViewportStore((state) => state.transform[2]);
  if (!guides.length || !(zoom > 0)) return null;
  const stroke = "var(--canvas-preview)";
  return (
    <ViewportPortal>
      <svg className="diagram-alignment-guides" aria-hidden="true">
        {guides.map((guide, index) => guide.kind === "gap" ? (
          <g key={index}>
            <line x1={guide.axis === "x" ? guide.start : guide.across} y1={guide.axis === "x" ? guide.across : guide.start}
              x2={guide.axis === "x" ? guide.end : guide.across} y2={guide.axis === "x" ? guide.across : guide.end}
              stroke={stroke} strokeWidth={1 / zoom} />
            <text x={guide.axis === "x" ? (guide.start + guide.end) / 2 : guide.across}
              y={guide.axis === "x" ? guide.across : (guide.start + guide.end) / 2}
              fill="var(--accent-foreground)" fontSize={11 / zoom} textAnchor="middle" dominantBaseline="middle">
              {Math.round(guide.size)}
            </text>
          </g>
        ) : (
          <line key={index}
            x1={guide.axis === "x" ? guide.at : guide.min} y1={guide.axis === "x" ? guide.min : guide.at}
            x2={guide.axis === "x" ? guide.at : guide.max} y2={guide.axis === "x" ? guide.max : guide.at}
            stroke={stroke} strokeWidth={1 / zoom} strokeDasharray={guide.kind === "center" ? `${4 / zoom} ${3 / zoom}` : undefined} />
        ))}
      </svg>
    </ViewportPortal>
  );
}
