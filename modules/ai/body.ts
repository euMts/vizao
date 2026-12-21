import { inputLimits } from "@/lib/input-limits";

export async function readBoundedJson(request: Request, maxBytes: number, signal?: AbortSignal): Promise<{ value: unknown } | { status: number; error: string }> {
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    return { status: 415, error: "Expected application/json." };
  }
  const reader = request.body?.getReader();
  if (!reader) return { status: 400, error: "Invalid JSON." };
  const cancel = () => { void reader.cancel().catch(() => undefined); };
  signal?.addEventListener("abort", cancel, { once: true });
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0;
  let text = "";
  try {
    while (true) {
      if (signal?.aborted) return { status: 408, error: "Request timed out." };
      const { value, done } = await reader.read();
      if (signal?.aborted) return { status: 408, error: "Request timed out." };
      if (done) {
        text += decoder.decode();
        break;
      }
      bytes += value.byteLength;
      if (bytes > maxBytes) {
        await reader.cancel();
        return { status: 413, error: "The request is too large." };
      }
      text += decoder.decode(value, { stream: true });
    }
  } catch {
    return { status: 400, error: "Invalid JSON." };
  } finally {
    signal?.removeEventListener("abort", cancel);
    reader.releaseLock();
  }
  try {
    return { value: text ? JSON.parse(text) : {} };
  } catch {
    return { status: 400, error: "Invalid JSON." };
  }
}

export function json(body: object, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

export function pageLimit(value: string | null) {
  if (!value) return inputLimits.aiPage.default;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > inputLimits.aiPage.max) return null;
  return parsed;
}
