import { idSchema } from "@/modules/diagram/domain/schema";
import { diagramJson } from "@/modules/diagram/server/http";
import { authorizeDiagrams } from "@/modules/diagram/server/service";

export async function POST(_: Request, { params }: RouteContext<"/api/diagrams/[id]/duplicate">) {
  const diagrams = await authorizeDiagrams();
  if (!diagrams) return diagramJson({ error: "Access denied." }, 403);
  const { id } = await params;
  if (!idSchema.safeParse(id).success) return diagramJson({ error: "Diagram not found." }, 404);
  try {
    const diagram = await diagrams.duplicate(id);
    return diagram ? diagramJson({ diagram }, 201) : diagramJson({ error: "Diagram not found." }, 404);
  } catch {
    return diagramJson({ error: "Could not duplicate the diagram." }, 503);
  }
}
