import "server-only";
import OpenAI, {
  APIConnectionError, APIConnectionTimeoutError, APIUserAbortError, AuthenticationError, NotFoundError, RateLimitError,
} from "openai";
import { AiProviderError } from "./errors";
import type { AiProvider, ProviderItem, ProviderToolCall } from "./provider";

function modelInput(items: readonly ProviderItem[]): OpenAI.Responses.ResponseInput {
  return items.map((item) => {
    if ("type" in item && item.type === "function_call") {
      return { type: "function_call" as const, call_id: item.callId, name: item.name, arguments: item.arguments };
    }
    if ("type" in item && item.type === "function_call_output") {
      return { type: "function_call_output" as const, call_id: item.callId, output: item.output };
    }
    return { role: item.role, content: item.content };
  });
}

function mapError(error: unknown): AiProviderError {
  if (error instanceof AiProviderError) return error;
  if (error instanceof RateLimitError) return new AiProviderError("rate_limit");
  if (error instanceof AuthenticationError) return new AiProviderError("invalid_credentials");
  if (error instanceof NotFoundError) return new AiProviderError("invalid_model");
  if (error instanceof APIConnectionTimeoutError) return new AiProviderError("timeout");
  if (error instanceof APIUserAbortError) return new AiProviderError("timeout");
  if (error instanceof APIConnectionError) return new AiProviderError("network");
  return new AiProviderError("malformed");
}

export function createOpenAIProvider(apiKey: string, timeoutMs: number): AiProvider {
  const client = new OpenAI({ apiKey, timeout: timeoutMs, maxRetries: 0 });
  return {
    async complete({ model, instructions, items, tools, signal, maxOutputTokens, onDelta }) {
      try {
        const stream = await client.responses.create({
          model,
          instructions,
          input: modelInput(items),
          tools: tools.map((tool) => ({
            type: "function" as const,
            name: tool.name,
            description: tool.description,
            parameters: tool.parameters,
            strict: false,
          })),
          stream: true,
          store: false,
          max_output_tokens: maxOutputTokens,
        }, { signal });
        let text = "";
        const toolCalls: ProviderToolCall[] = [];
        let usage = { inputTokens: 0, outputTokens: 0 };
        let incomplete = false;
        for await (const event of stream) {
          if (event.type === "response.output_text.delta") {
            text += event.delta;
            onDelta?.(event.delta);
          } else if (event.type === "response.output_item.done" && event.item.type === "function_call") {
            toolCalls.push({ callId: event.item.call_id, name: event.item.name, arguments: event.item.arguments });
          } else if (event.type === "response.completed") {
            usage = {
              inputTokens: event.response.usage?.input_tokens ?? 0,
              outputTokens: event.response.usage?.output_tokens ?? 0,
            };
            if (event.response.status === "incomplete") incomplete = true;
          } else if (event.type === "response.incomplete") {
            incomplete = true;
          } else if (event.type === "error") {
            throw new AiProviderError("malformed");
          }
        }
        if (incomplete && !text && !toolCalls.length) throw new AiProviderError("incomplete");
        return { text, toolCalls, usage, status: incomplete ? "incomplete" : "completed" };
      } catch (error) {
        if (signal.aborted) throw error;
        throw mapError(error);
      }
    },
  };
}
