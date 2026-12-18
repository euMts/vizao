import "server-only";
import { createHash } from "node:crypto";
import { appendFileSync, chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { idSchema } from "@/modules/diagram/domain/schema";
import { editDiagram } from "@/modules/diagram/domain/commands";
import { reserveContainerTitleCorridor } from "@/modules/diagram/domain/container-layout";
import { analyzeDiagram } from "@/modules/diagram/geometry/analysis";
import { createRouteIndex } from "@/modules/diagram/geometry/route-index";
import { runAssistant } from "../orchestrator";
import { executeTool, repairPlacement } from "../tools";
import { createAiTrace } from "../trace";

const maxBytes = 32 * 1024 * 1024;
const hash = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");

export function createDevelopmentTrace(runId: string, diagramId: string) {
  if (process.env.NODE_ENV !== "development" || process.env.AI_TRACE_DIAGRAM_ID !== diagramId ||
      !idSchema.safeParse(runId).success || !idSchema.safeParse(diagramId).success) return;
  try {
    const directory = join(process.cwd(), ".local", "ai-traces");
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    chmodSync(directory, 0o700);
    const file = join(directory, `${runId}.ndjson`);
    writeFileSync(file, "", { flag: "wx", mode: 0o600 });
    let bytes = 0;
    let active = true;
    let sequence = 0;
    const secrets = [process.env.OPENAI_API_KEY, process.env.MONGODB_URI].filter((secret): secret is string => Boolean(secret));
    const write = (event: string, data: unknown) => {
      if (!active) return;
      let redacted = false;
      const sanitized = JSON.stringify(data, (_key, value: unknown) => {
        if (typeof value !== "string") return value;
        let text = value;
        for (const secret of secrets) text = text.split(secret).join("[redacted]");
        text = text.replace(/\bsk-[A-Za-z0-9_-]{16,}\b/g, "[redacted]")
          .replace(/mongodb(?:\+srv)?:\/\/[^\s"']+/g, "[redacted]")
          .replace(/\bBearer\s+[A-Za-z0-9._~-]+/gi, "[redacted]");
        if (text !== value) redacted = true;
        return text;
      });
      const line = JSON.stringify({ sequence: sequence++, at: new Date().toISOString(), event, redacted, data: JSON.parse(sanitized) }) + "\n";
      if (bytes + Buffer.byteLength(line) > maxBytes) {
        active = false;
        appendFileSync(file, JSON.stringify({ event: "trace.truncated", maxBytes }) + "\n");
        return;
      }
      appendFileSync(file, line);
      bytes += Buffer.byteLength(line);
    };
    const functions = { runAssistant, executeTool, repairPlacement, editDiagram, reserveContainerTitleCorridor, analyzeDiagram, createRouteIndex };
    const sourceFiles = [
      "modules/ai/orchestrator.ts", "modules/ai/handlers.ts", "modules/ai/context.ts", "modules/ai/tools.ts", "modules/ai/layout.ts", "modules/ai/apply.ts", "modules/ai/trace.ts",
      "modules/diagram/domain/schema.ts", "modules/diagram/domain/commands.ts", "modules/diagram/domain/container-layout.ts", "modules/diagram/domain/membership.ts",
      "modules/diagram/geometry/analysis.ts", "modules/diagram/geometry/route-index.ts", "modules/diagram/geometry/routes.ts", "modules/diagram/geometry/primitives.ts",
      "modules/diagram/geometry/node-collision.ts", "modules/diagram/geometry/endpoint-detours.ts", "lib/input-limits.ts",
    ];
    write("trace.start", { version: 1, runId, diagramId, pid: process.pid,
      runtimeFunctions: Object.fromEntries(Object.entries(functions).map(([name, fn]) => [name, hash(fn.toString())])),
      sourceFiles: Object.fromEntries(sourceFiles.map((name) => [name, hash(readFileSync(join(process.cwd(), name)))])),
    });
    return createAiTrace(write, () => active);
  } catch { return undefined; }
}
