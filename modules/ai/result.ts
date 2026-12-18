import type { AiRunStatus } from "./store";

export type AiRunResult = {
  id: string;
  status: AiRunStatus;
  summary: string[];
  warnings?: true;
  error: { code: string; message: string } | null;
  text?: string;
};

export const revisionConflict = "The diagram was modified in another tab. No assistant changes were applied.";
export const executionCancelled = "Execution cancelled. No changes were applied.";
export const executionTimeout = "The assistant took too long to respond. No changes were applied. Please try again.";

export function outcomeTone(run: AiRunResult): "success" | "warning" | "error" | "neutral" {
  if (["rejected", "stale", "failed", "interrupted", "save-error", "save-conflict"].includes(run.status)) return "error";
  if (run.status === "saved") return run.warnings ? "warning" : "success";
  if (run.status === "applied" && run.warnings) return "warning";
  return "neutral";
}
