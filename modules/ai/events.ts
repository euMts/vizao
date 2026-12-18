import type { AiRunResult } from "./result";
import type { DiagramCommand } from "@/modules/diagram/domain/commands";

export type AiStreamEvent =
  | { type: "run.started"; runId: string; conversationId: string }
  | { type: "assistant.text.delta"; runId: string; text: string }
  | { type: "tool.started"; runId: string; callId: string; name: string }
  | { type: "tool.completed"; runId: string; callId: string; name: string; summary: string }
  | { type: "tool.failed"; runId: string; callId: string; name: string; message: string }
  | {
    type: "diagram.operations.ready";
    runId: string;
    diagramId: string;
    baseRevision: number;
    baseStamp: string;
    resultStamp: string;
    operations: DiagramCommand[];
    summary: string[];
    warnings?: true;
  }
  | { type: "run.finished"; result: AiRunResult };

export function encodeSseEvent(event: AiStreamEvent) {
  return `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;
}
