import Link from "next/link";
import manifest from "@/modules/diagram/assets/shape-packs/manifest.json";

export default function ShapeCredits() {
  return (
    <main className="mx-auto max-w-3xl space-y-5 p-6">
      <Link className="text-primary underline" href="/app">Back to diagrams</Link>
      <h1 className="text-2xl font-semibold">Shape asset credits</h1>
      <p>Product marks identify the technologies shown in diagrams. Their respective owners retain their trademark rights.</p>
      <ul className="space-y-3">
        {Object.entries(manifest).map(([id, credit]) => (
          <li key={id}>
            <details className="border-b border-border pb-3">
              <summary className="cursor-pointer font-semibold">{credit.technology}</summary>
              <div className="space-y-1 pt-2 text-sm">
                <p>{credit.attribution}</p>
                <p>{credit.restrictions}</p>
                <p>
                  {"url" in credit ? <a className="text-primary underline" href={credit.url}>{credit.source}</a> : credit.source}
                  {" · "}
                  {"licenseUrl" in credit ? <a className="text-primary underline" href={credit.licenseUrl}>{credit.license}</a> : credit.license}
                  {"policy" in credit && <>
                    {" · "}<a className="text-primary underline" href={credit.policy}>Brand policy</a>
                  </>}
                  {"projectUrl" in credit && <>
                    {" · "}<a className="text-primary underline" href={credit.projectUrl}>{credit.technology} project</a>
                  </>}
                </p>
              </div>
            </details>
          </li>
        ))}
      </ul>
    </main>
  );
}
