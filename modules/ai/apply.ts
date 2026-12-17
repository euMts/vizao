import { editDiagram, type DiagramCommand } from "@/modules/diagram/domain/commands";
import type { Diagram } from "@/modules/diagram/domain/schema";
import { diagramStamp } from "./stamp";

export type AiApplyRequest = {
  diagramId: string;
  baseStamp: string;
  operations: readonly DiagramCommand[];
};

export type AiApplyResult =
  | { ok: true; diagram: Diagram; changed: boolean }
  | { ok: false; reason: "foreign" | "stale" | "invalid" };

export async function applyAiOperations(current: Diagram, request: AiApplyRequest): Promise<AiApplyResult> {
  if (current.id !== request.diagramId) return { ok: false, reason: "foreign" };
  if (await diagramStamp(current) !== request.baseStamp) return { ok: false, reason: "stale" };
  let diagram = current;
  for (const command of request.operations) {
    if (command.type === "updateViewport") return { ok: false, reason: "invalid" };
    const result = editDiagram(diagram, command);
    if (!result.ok) return { ok: false, reason: "invalid" };
    diagram = result.diagram;
  }
  if (diagram === current) return { ok: true, diagram: current, changed: false };
  return { ok: true, diagram: { ...diagram, revision: current.revision, viewport: current.viewport }, changed: true };
}
