export function ConnectionArrow({ id, stroke }: { id: string; stroke: string }) {
  return (
    <defs>
      <marker id={id} markerWidth={12.5} markerHeight={12.5} viewBox="-10 -10 20 20"
        markerUnits="strokeWidth" orient="auto" refX="0" refY="0">
        <polyline points="-5,-4 0,0 -5,4 -5,-4" fill={stroke} stroke={stroke}
          strokeWidth={1} strokeLinecap="round" strokeLinejoin="round" />
      </marker>
    </defs>
  );
}
