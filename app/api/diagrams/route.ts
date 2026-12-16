import { diagramJson } from "@/modules/diagram/server/http";
import { authorizeDiagrams } from "@/modules/diagram/server/service";

export async function GET() {
  const diagrams = await authorizeDiagrams();
  if (!diagrams) return diagramJson({ error: "Access denied." }, 403);
  try {
    return diagramJson({ diagrams: await diagrams.list() });
  } catch {
    return diagramJson({ error: "Could not load diagrams." }, 503);
  }
}

export async function POST() {
  const diagrams = await authorizeDiagrams();
  if (!diagrams) return diagramJson({ error: "Access denied." }, 403);
  try {
    return diagramJson({ diagram: await diagrams.create() }, 201);
  } catch {
    return diagramJson({ error: "Could not create the diagram." }, 503);
  }
}
