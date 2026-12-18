import "server-only";
import { loadDiagram } from "@/modules/diagram/server/repository";
import { RunCanceller } from "../cancel";
import { readAiConfig } from "../config";
import { createAiId } from "../ids";
import { createOpenAIProvider } from "../openai-provider";
import { createSimulatedProvider } from "../simulated-provider";
import type { AiDeps } from "../handlers";
import { createDevelopmentTrace } from "./trace";
import { createMongoAiStore } from "./repository";

const canceller = new RunCanceller();
let store: AiDeps["store"] | undefined;

export function aiDeps(): AiDeps {
  const config = readAiConfig(process.env);
  store ??= createMongoAiStore((ownerId, diagramId) => loadDiagram(ownerId, diagramId).then(Boolean));
  const provider = !config.available ? null
    : config.provider === "simulated" ? createSimulatedProvider()
      : createOpenAIProvider(config.apiKey, config.requestTimeoutMs);
  return {
    config,
    store,
    provider,
    canceller,
    now: () => new Date().toISOString(),
    createId: createAiId,
    trace: createDevelopmentTrace,
    loadDiagram,
  };
}
