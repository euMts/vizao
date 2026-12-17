import { inputLimits } from "@/lib/input-limits";
import { diagramSchema, idSchema, isUnknownShapeError, unknownShapeMessage } from "@/modules/diagram/domain/schema";
import { purgeDiagramAi } from "@/modules/ai/server/repository";
import { diagramJson, readDiagramJson } from "@/modules/diagram/server/http";
import { authorizeDiagrams } from "@/modules/diagram/server/service";

export async function GET(_: Request, { params }: RouteContext<"/api/diagrams/[id]">) {
  const diagrams = await authorizeDiagrams();
  if (!diagrams) return diagramJson({ error: "Access denied." }, 403);
  const { id } = await params;
  if (!idSchema.safeParse(id).success) return diagramJson({ error: "Diagram not found." }, 404);
  try {
    const diagram = await diagrams.load(id);
    return diagram ? diagramJson(diagram) : diagramJson({ error: "Diagram not found." }, 404);
  } catch (error) {
    if (isUnknownShapeError(error)) return diagramJson({ error: unknownShapeMessage }, 409);
    return diagramJson({ error: "Could not load the diagram." }, 503);
  }
}

export async function PUT(request: Request, { params }: RouteContext<"/api/diagrams/[id]">) {
  const diagrams = await authorizeDiagrams();
  if (!diagrams) return diagramJson({ error: "Access denied." }, 403);
  const { id } = await params;
  const body = await readDiagramJson(request);
  if ("error" in body) return diagramJson({ error: body.error }, body.status);

  try {
    const parsed = diagramSchema.safeParse(body.value);
    if (!parsed.success && isUnknownShapeError(parsed.error)) return diagramJson({ error: unknownShapeMessage }, 400);
    if (!parsed.success || parsed.data.id !== id || parsed.data.revision >= inputLimits.revision.max) {
      return diagramJson({ error: "Invalid diagram." }, 400);
    }
    const result = await diagrams.save(parsed.data);
    if (result.status === "missing") return diagramJson({ error: "Diagram not found." }, 404);
    if (result.status === "conflict") return diagramJson({ revision: result.revision }, 409);
    return diagramJson({ revision: result.revision });
  } catch {
    return diagramJson({ error: "Could not save the diagram." }, 503);
  }
}

export async function PATCH(request: Request, { params }: RouteContext<"/api/diagrams/[id]">) {
  const diagrams = await authorizeDiagrams();
  if (!diagrams) return diagramJson({ error: "Access denied." }, 403);
  const { id } = await params;
  if (!idSchema.safeParse(id).success) return diagramJson({ error: "Diagram not found." }, 404);
  const body = await readDiagramJson(request);
  if ("error" in body) return diagramJson({ error: body.error }, body.status);
  const record = body.value;
  const name = record && typeof record === "object" && "name" in record && typeof record.name === "string" ? record.name.trim() : "";
  const revision = record && typeof record === "object" && "revision" in record ? record.revision : undefined;
  if (name.length < inputLimits.diagramName.minLength || name.length > inputLimits.diagramName.maxLength ||
      typeof revision !== "number" || !Number.isInteger(revision) || revision < inputLimits.revision.min) {
    return diagramJson({ error: "Invalid diagram." }, 400);
  }
  try {
    const result = await diagrams.rename(id, name, revision);
    if (result.status === "missing") return diagramJson({ error: "Diagram not found." }, 404);
    if (result.status === "conflict") return diagramJson({ revision: result.revision }, 409);
    return diagramJson({ id, name: result.name, revision: result.revision, updatedAt: result.updatedAt });
  } catch {
    return diagramJson({ error: "Could not rename the diagram." }, 503);
  }
}

export async function DELETE(_: Request, { params }: RouteContext<"/api/diagrams/[id]">) {
  const diagrams = await authorizeDiagrams();
  if (!diagrams) return diagramJson({ error: "Access denied." }, 403);
  const { id } = await params;
  if (!idSchema.safeParse(id).success) return diagramJson({ error: "Diagram not found." }, 404);
  try {
    const deleted = await diagrams.remove(id);
    const purged = await purgeDiagramAi(diagrams.identity.id, id);
    if (!deleted && purged === 0) return diagramJson({ error: "Diagram not found." }, 404);
    return diagramJson({ deleted: true });
  } catch {
    return diagramJson({ error: "Could not delete the diagram." }, 503);
  }
}
