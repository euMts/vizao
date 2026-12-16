import { Suspense } from "react";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { isUnknownShapeError, unknownShapeMessage } from "@/modules/diagram/domain/schema";
import { loadShapeAssets } from "@/modules/diagram/server/shape-assets";
import { authorizeDiagrams } from "@/modules/diagram/server/service";
import { PersistedEditor } from "./persisted-editor";

export default function AppPage() {
  return (
    <Suspense fallback={<p className="p-6">Loading diagram…</p>}>
      <AuthorizedEditor />
    </Suspense>
  );
}

async function AuthorizedEditor() {
  await connection();
  const diagrams = await authorizeDiagrams();
  if (!diagrams) notFound();

  const initial = await Promise.all([diagrams.loadInitial(), loadShapeAssets()]).then(
    ([diagram, shapeAssets]) => ({ diagram, shapeAssets }),
    (error: unknown) => ({
      error: isUnknownShapeError(error) ? unknownShapeMessage : "Check the application setup and reload this page.",
    }),
  );
  if ("error" in initial) {
    return (
      <main className="p-6">
        <h1 className="font-semibold">Diagram unavailable</h1>
        <p>{initial.error}</p>
      </main>
    );
  }
  return <PersistedEditor initialDiagram={initial.diagram} shapeAssets={initial.shapeAssets} />;
}
