export const providerErrorCodes = [
  "rate_limit", "timeout", "invalid_model", "invalid_credentials", "incomplete", "malformed", "network", "unavailable",
] as const;

export type ProviderErrorCode = (typeof providerErrorCodes)[number];

const messages: Record<ProviderErrorCode, string> = {
  rate_limit: "The model provider is rate limiting requests. Wait and try again.",
  timeout: "The assistant timed out before finishing.",
  invalid_model: "The configured model is not available.",
  invalid_credentials: "The model provider rejected the configured credentials.",
  incomplete: "The model stopped before a complete response.",
  malformed: "The model returned an unusable response.",
  network: "The model provider could not be reached.",
  unavailable: "The assistant is not available on this installation.",
};

export class AiProviderError extends Error {
  readonly code: ProviderErrorCode;

  constructor(code: ProviderErrorCode, message = messages[code]) {
    super(message);
    this.name = "AiProviderError";
    this.code = code;
  }
}

export function isTimeoutSignal(signal: AbortSignal) {
  return signal.aborted && signal.reason instanceof DOMException && signal.reason.name === "TimeoutError";
}
