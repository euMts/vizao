import { inputLimits } from "@/lib/input-limits";
import { diagramSchema, idSchema, isUnknownShapeError, unknownShapeMessage } from "@/modules/diagram/domain/schema";
import { authorizeDiagrams } from "@/modules/diagram/server/service";

const { maxBytes } = inputLimits.diagramSave;
const noStore = { "Cache-Control": "no-store" };
const json = (body: object, status = 200) => Response.json(body, { status, headers: noStore });

async function readBody(request: Request): Promise<{ text: string } | { tooLarge: true }> {
  const reader = request.body?.getReader();
  if (!reader) return { text: "" };
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0;
  let text = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) return { text: text + decoder.decode() };
      bytes += value.byteLength;
      if (bytes > maxBytes) {
        await reader.cancel();
        return { tooLarge: true };
      }
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    reader.releaseLock();
  }
}

export async function GET(_: Request, { params }: RouteContext<"/api/diagrams/[id]">) {
  const diagrams = await authorizeDiagrams();
  if (!diagrams) return json({ error: "Access denied." }, 403);
  const { id } = await params;
  if (!idSchema.safeParse(id).success) return json({ error: "Diagram not found." }, 404);
  try {
    const diagram = await diagrams.load(id);
    return diagram ? json(diagram) : json({ error: "Diagram not found." }, 404);
  } catch (error) {
    if (isUnknownShapeError(error)) return json({ error: unknownShapeMessage }, 409);
    return json({ error: "Could not load the diagram." }, 503);
  }
}

export async function PUT(request: Request, { params }: RouteContext<"/api/diagrams/[id]">) {
  const diagrams = await authorizeDiagrams();
  if (!diagrams) return json({ error: "Access denied." }, 403);
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    return json({ error: "Expected application/json." }, 415);
  }

  const { id } = await params;
  let body: unknown;
  try {
    const result = await readBody(request);
    if ("tooLarge" in result) return json({ error: `The diagram exceeds the ${maxBytes / 1024 ** 2} MiB save limit.` }, 413);
    body = JSON.parse(result.text);
  } catch {
    return json({ error: "Invalid JSON." }, 400);
  }

  try {
    const parsed = diagramSchema.safeParse(body);
    if (!parsed.success && isUnknownShapeError(parsed.error)) return json({ error: unknownShapeMessage }, 400);
    if (!parsed.success || parsed.data.id !== id || parsed.data.revision >= inputLimits.revision.max) {
      return json({ error: "Invalid diagram." }, 400);
    }
    const result = await diagrams.save(parsed.data);
    if (result.status === "missing") return json({ error: "Diagram not found." }, 404);
    if (result.status === "conflict") return json({ revision: result.revision }, 409);
    return json({ revision: result.revision });
  } catch {
    return json({ error: "Could not save the diagram." }, 503);
  }
}
