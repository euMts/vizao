import { toCanvas } from "html-to-image";
import type { Diagram } from "../domain/schema";
import { diagramThumbnail } from "../domain/thumbnail";

// Editor overlays that never belong in an exported picture: selection, handles, guides and drafts.
const overlayClasses = [
  "react-flow__handle", "diagram-card-interaction", "diagram-selection-overlay", "diagram-alignment-guides",
  "diagram-connection-draft", "diagram-edge-highlight", "diagram-edge-controls", "diagram-edge-grip",
  "diagram-snap-anchor", "diagram-anchor-sensor", "diagram-port-control", "diagram-rotator", "diagram-waypoints",
  "diagram-locked-contents", "diagram-edge-label-input", "diagram-endpoint-anchor", "diagram-copy-preview",
];

// Diagram paint, independent from the theme, so exports look the same everywhere.
const exportBackground = "#ffffff";
// Margin and corner radius are relative to the content, with bounds so small and huge diagrams still read well.
const marginShare = 0.06;
const marginRange = [32, 160] as const;
const radiusShare = 0.02;
const radiusRange = [12, 48] as const;
// Sharp output without exceeding the canvas size browsers allow.
const maxPixelRatio = 3;
const maxCanvasSide = 16_000;

const clamp = (value: number, [min, max]: readonly [number, number]) => Math.min(max, Math.max(min, value));

function isOverlay(node: HTMLElement | SVGElement) {
  const classes = node.classList;
  return Boolean(classes) && overlayClasses.some((name) => classes.contains(name));
}

/** Content bounds in canvas units: cards and routes from the domain, plus the drawn connection labels. */
function contentBounds(viewport: HTMLElement, diagram: Pick<Diagram, "nodes" | "edges" | "nodeOrder">) {
  const preview = diagramThumbnail(diagram);
  if (preview.empty) return undefined;
  let { x: left, y: top } = preview.bounds;
  let right = left + preview.bounds.width;
  let bottom = top + preview.bounds.height;
  for (const label of viewport.querySelectorAll<SVGGraphicsElement>(".diagram-edge-label")) {
    const box = label.getBBox();
    left = Math.min(left, box.x - 4);
    top = Math.min(top, box.y - 4);
    right = Math.max(right, box.x + box.width + 4);
    bottom = Math.max(bottom, box.y + box.height + 4);
  }
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/**
 * Downloads the diagram as a PNG: no grid or editor overlays, the content centered with a
 * proportional margin on a white card with slightly rounded corners. Returns false when empty.
 */
export async function downloadDiagramPng(canvas: HTMLElement, diagram: Pick<Diagram, "name" | "nodes" | "edges" | "nodeOrder">) {
  const viewport = canvas.querySelector<HTMLElement>(".react-flow__viewport");
  if (!viewport) return false;
  const bounds = contentBounds(viewport, diagram);
  if (!bounds) return false;
  await document.fonts.ready;

  const margin = clamp(Math.max(bounds.width, bounds.height) * marginShare, marginRange);
  const width = Math.ceil(bounds.width + 2 * margin);
  const height = Math.ceil(bounds.height + 2 * margin);
  const pixelRatio = Math.max(1, Math.min(maxPixelRatio, maxCanvasSide / Math.max(width, height)));

  const content = await toCanvas(viewport, {
    width: Math.ceil(bounds.width), height: Math.ceil(bounds.height), pixelRatio,
    style: { width: `${bounds.width}px`, height: `${bounds.height}px`, transform: `translate(${-bounds.x}px, ${-bounds.y}px) scale(1)` },
    filter: (node) => !(node instanceof Element) || !isOverlay(node as HTMLElement),
  });

  const output = document.createElement("canvas");
  output.width = Math.round(width * pixelRatio);
  output.height = Math.round(height * pixelRatio);
  const context = output.getContext("2d");
  if (!context) return false;
  const radius = clamp(Math.min(width, height) * radiusShare, radiusRange) * pixelRatio;
  context.beginPath();
  context.roundRect(0, 0, output.width, output.height, radius);
  context.clip();
  context.fillStyle = exportBackground;
  context.fillRect(0, 0, output.width, output.height);
  context.drawImage(content, Math.round(margin * pixelRatio), Math.round(margin * pixelRatio));

  const blob = await new Promise<Blob | null>((resolve) => output.toBlob(resolve, "image/png"));
  if (!blob) return false;
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `${fileName(diagram.name)}.png`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
  return true;
}

function fileName(name: string) {
  const safe = name.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^\w.-]+/g, "-").replace(/^-+|-+$/g, "");
  return safe || "diagram";
}
