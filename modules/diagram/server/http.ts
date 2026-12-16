import "server-only";
import { inputLimits } from "@/lib/input-limits";

const { maxBytes } = inputLimits.diagramSave;

export function diagramJson(body: object, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

export async function readDiagramJson(request: Request): Promise<{ value: unknown } | { status: number; error: string }> {
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    return { status: 415, error: "Expected application/json." };
  }
  const reader = request.body?.getReader();
  if (!reader) return { status: 400, error: "Invalid JSON." };
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0;
  let text = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) {
        text += decoder.decode();
        break;
      }
      bytes += value.byteLength;
      if (bytes > maxBytes) {
        await reader.cancel();
        return { status: 413, error: `The diagram exceeds the ${maxBytes / 1024 ** 2} MiB save limit.` };
      }
      text += decoder.decode(value, { stream: true });
    }
  } catch {
    return { status: 400, error: "Invalid JSON." };
  } finally {
    reader.releaseLock();
  }
  try {
    return { value: JSON.parse(text) };
  } catch {
    return { status: 400, error: "Invalid JSON." };
  }
}
