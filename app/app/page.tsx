import { Suspense } from "react";
import { notFound } from "next/navigation";
import { connection } from "next/server";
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
  const library = await diagrams.list().then(
    (items) => items,
    (error: unknown) => error,
  );
  if (library instanceof Error || !Array.isArray(library)) {
    const message = isUnknownShapeError(library) ? unknownShapeMessage : "Check the application setup and reload this page.";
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
  const shapeAssets = Object.fromEntries(Object.entries(assets).filter(([id]) => assetIds.has(id)));
  return (
    <Dashboard
      key={library.map((item) => `${item.id}:${item.revision}:${item.updatedAt}`).join("|")}
      identityLabel={diagrams.identity.label}
      diagrams={library}
      shapeAssets={shapeAssets}
    />
  );
}
