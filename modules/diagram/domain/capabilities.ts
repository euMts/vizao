import { inputLimits } from "../../../lib/input-limits";
import type { DiagramNode } from "./schema";

export const shapeCapabilities = {
  rectangle: {
    fill: true,
    border: true,
    text: true,
    resize: true,
    rotate: true,
    connect: true,
    minSize: { width: inputLimits.rectangleDimension.editorMin, height: inputLimits.rectangleDimension.editorMin },
  },
} satisfies Record<DiagramNode["type"], {
  fill: boolean;
  border: boolean;
  text: boolean;
  resize: boolean;
  rotate: boolean;
  connect: boolean;
  minSize: DiagramNode["size"];
}>;
