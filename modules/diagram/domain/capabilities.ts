import { inputLimits } from "../../../lib/input-limits";
import type { DiagramNode } from "./schema";

export const shapeCapabilities = {
  rectangle: {
    resize: true,
    rotate: true,
    connect: true,
    minSize: { width: inputLimits.rectangleDimension.editorMin, height: inputLimits.rectangleDimension.editorMin },
  },
} satisfies Record<DiagramNode["type"], {
  resize: boolean;
  rotate: boolean;
  connect: boolean;
  minSize: DiagramNode["size"];
}>;
