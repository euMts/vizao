import { Suspense } from "react";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import type { DiagramSummary } from "@/modules/diagram/domain/library";
import { isUnknownShapeError, unknownShapeMessage } from "@/modules/diagram/domain/schema";
import { shapes } from "@/modules/diagram/domain/shapes";
import { loadShapeAssets } from "@/modules/diagram/server/shape-assets";
import { authorizeDiagrams } from "@/modules/diagram/server/service";
import { Dashboard } from "./dashboard";

export default function DashboardPage() {
  return (
    <Suspense fallback={<p className="p-6">Loading diagrams…</p>}>
      <DiagramLibrary />
    </Suspense>
  );
}

async function DiagramLibrary() {
  await connection();
  const diagrams = await authorizeDiagrams();
  if (!diagrams) notFound();
  let library: DiagramSummary[];
  try {
    library = await diagrams.list();
  } catch (error: unknown) {
    const message = isUnknownShapeError(error) ? unknownShapeMessage : "Check the application setup and reload this page.";
    return (
      <main className="p-6">
        <h1 className="font-semibold">Diagrams unavailable</h1>
        <p>{message}</p>
      </main>
    );
  }
  const assetIds = new Set(library.flatMap(({ preview }) => preview.nodes.flatMap(({ type }) => {
    const asset = shapes[type].asset;
    return asset ? [asset] : [];
  })));
  const assets = assetIds.size ? await loadShapeAssets() : {};
  const shapeAssets: Record<string, string> = {};
  for (const [id, source] of Object.entries(assets)) {
    if (assetIds.has(id) && typeof source === "string") shapeAssets[id] = source;
  }
  return (
    <Dashboard
      key={library.map((item) => `${item.id}:${item.revision}:${item.updatedAt}`).join("|")}
      identityLabel={diagrams.identity.label}
      diagrams={library}
      shapeAssets={shapeAssets}
    />
  );
}
