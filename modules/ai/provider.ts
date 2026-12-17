import { AiProviderError, isTimeoutSignal } from "./errors";

export type ProviderTool = {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
};

export type ProviderItem =
  | { role: "user" | "assistant"; content: string }
  | { type: "function_call"; callId: string; name: string; arguments: string }
  | { type: "function_call_output"; callId: string; output: string };

export type ProviderToolCall = { callId: string; name: string; arguments: string };

export type ProviderTurn = {
  text: string;
  toolCalls: ProviderToolCall[];
  usage: { inputTokens: number; outputTokens: number };
  status: "completed" | "incomplete";
};

export type AiProvider = {
  complete(input: {
    model: string;
    instructions: string;
    items: ProviderItem[];
    tools: ProviderTool[];
    signal: AbortSignal;
    maxOutputTokens: number;
    onDelta?: (text: string) => void;
  }): Promise<ProviderTurn>;
};

export function providerFailure(error: unknown, signal: AbortSignal): AiProviderError | "cancelled" {
  if (signal.aborted && !isTimeoutSignal(signal)) return "cancelled";
  if (error instanceof AiProviderError) return error;
  if (isTimeoutSignal(signal) || (error instanceof DOMException && error.name === "TimeoutError")) {
    return new AiProviderError("timeout");
  }
  if (error instanceof DOMException && error.name === "AbortError") return "cancelled";
  return new AiProviderError("malformed");
}
