import { Suspense } from "react";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { idSchema, isUnknownShapeError, unknownShapeMessage } from "@/modules/diagram/domain/schema";
import { loadShapeAssets } from "@/modules/diagram/server/shape-assets";
import { authorizeDiagrams } from "@/modules/diagram/server/service";
import { PersistedEditor } from "../../persisted-editor";

export default function DiagramPage({ params }: PageProps<"/app/diagrams/[id]">) {
  return (
    <Suspense fallback={<p className="p-6">Loading diagram…</p>}>
      <AuthorizedEditor params={params} />
    </Suspense>
  );
}

async function AuthorizedEditor({ params }: { params: PageProps<"/app/diagrams/[id]">["params"] }) {
  await connection();
  const diagrams = await authorizeDiagrams();
  if (!diagrams) notFound();
  const { id } = await params;
  if (!idSchema.safeParse(id).success) notFound();

  const initial = await Promise.all([diagrams.load(id), loadShapeAssets()]).then(
    ([diagram, shapeAssets]) => diagram ? { diagram, shapeAssets } : { missing: true as const },
    (error: unknown) => ({
      error: isUnknownShapeError(error) ? unknownShapeMessage : "Check the application setup and reload this page.",
    }),
  );
  if ("missing" in initial) notFound();
  if ("error" in initial) {
    return (
      <main className="p-6">
        <h1 className="font-semibold">Diagram unavailable</h1>
        <p>{initial.error}</p>
      </main>
    );
  }
  return <PersistedEditor key={initial.diagram.id} initialDiagram={initial.diagram} shapeAssets={initial.shapeAssets} />;
}
