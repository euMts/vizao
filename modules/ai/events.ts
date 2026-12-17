import type { DiagramCommand } from "@/modules/diagram/domain/commands";

export type AiStreamEvent =
  | { type: "run.started"; runId: string; conversationId: string }
  | { type: "message.delta"; runId: string; text: string }
  | { type: "tool.started"; runId: string; callId: string; name: string }
  | { type: "tool.completed"; runId: string; callId: string; name: string; summary: string }
  | { type: "tool.failed"; runId: string; callId: string; name: string; message: string }
  | {
    type: "diagram.operations.ready";
    runId: string;
    diagramId: string;
    baseRevision: number;
    baseStamp: string;
    operations: DiagramCommand[];
    summary: string[];
  }
  | { type: "run.completed"; runId: string; text: string }
  | { type: "run.cancelled"; runId: string }
  | { type: "run.failed"; runId: string; code: string; message: string };

export function encodeSseEvent(event: AiStreamEvent) {
  return `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;
}
