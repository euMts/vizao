import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import type { AssistantRunInput, runAssistant } from "../modules/ai/orchestrator";
import { createAiTrace } from "../modules/ai/trace";
import { applyAiOperations } from "../modules/ai/apply";
import { diagramStamp } from "../modules/ai/stamp";
import { AiProviderError, type ProviderErrorCode } from "../modules/ai/errors";
import type { ProviderTurn } from "../modules/ai/provider";
import { diagramSchema } from "../modules/diagram/domain/schema";
import { postAiMessage } from "../modules/ai/handlers";
import { createMemoryAiStore } from "../modules/ai/store";
import { RunCanceller } from "../modules/ai/cancel";

type Entry = { event: string; data: unknown; redacted?: boolean };
type RunResult = Awaited<ReturnType<typeof runAssistant>>;
type Input = Pick<AssistantRunInput, "runId" | "diagram" | "content" | "selection" | "history" | "config">;

function stableResult(result: RunResult) {
  return { ...result, metrics: { ...result.metrics, elapsedMs: 0 } };
}

function comparable(entries: Entry[]) {
  return entries.filter(({ event }) => event !== "trace.start").map(({ event, data }) => {
    if (event === "run.result") return { event, data: stableResult(data as RunResult) };
    if (event === "handler.result") {
      const handler = data as { status: string; result: RunResult };
      return { event, data: { ...handler, result: stableResult(handler.result) } };
    }
    return { event, data };
  });
}

async function main() {
  const file = process.argv[2];
  if (!file) throw new Error("Usage: node --import tsx scripts/replay-ai-trace.ts .local/ai-traces/run_ID.ndjson");
  const captured = readFileSync(file, "utf8").trim().split("\n").map((line) => JSON.parse(line) as Entry);
  if (captured.some((entry) => entry.redacted || entry.event === "trace.truncated")) throw new Error("Trace is redacted or truncated; exact replay is unavailable.");
  const first = captured.find(({ event }) => event === "trace.start")?.data as { version: number; sourceFiles: Record<string, string> } | undefined;
  if (first?.version !== 1) throw new Error("Unsupported trace version.");
  const input = captured.find(({ event }) => event === "run.input")?.data as Input | undefined;
  const original = captured.find(({ event }) => event === "run.result")?.data as RunResult | undefined;
  const recordedHandler = captured.find(({ event }) => event === "handler.result")?.data as { status: string; result: RunResult } | undefined;
  const recordedRevision = captured.find(({ event }) => event === "handler.revision")?.data as { baseRevision: number; savedRevision: number | null } | undefined;
  if (!input || !original || !recordedHandler || !captured.some(({ event }) => event === "handler.persisted")) {
    throw new Error("Trace has no complete handler execution and persisted result.");
  }
  let diagram = diagramSchema.parse(input.diagram);
  if (process.argv[3] === "--preserve-edges-from" && process.argv[4]) {
    const reference = readFileSync(process.argv[4], "utf8").trim().split("\n").map((line) => JSON.parse(line) as Entry);
    const before = reference.find(({ event }) => event === "run.input")?.data as Input | undefined;
    if (!before || before.diagram.id !== diagram.id) throw new Error("The reference trace must belong to the same diagram.");
    const nodes = new Set(diagram.nodes.map(({ id }) => id));
    const previousEdges = before.diagram.edges.filter((edge) => [edge.source, edge.target].every((endpoint) => endpoint.kind !== "attached" || nodes.has(endpoint.nodeId)));
    diagram = diagramSchema.parse({ ...diagram, edges: [...new Map([...diagram.edges, ...previousEdges].map((edge) => [edge.id, edge])).values()] });
  }
  const turns = captured.filter(({ event }) => event === "provider.turn" || event === "provider.failure").flatMap((entry) => {
    if (process.argv[3] !== "--delete-cards-only" || entry.event !== "provider.turn") return [entry];
    const turn = entry.data as ProviderTurn;
    const toolCalls = turn.toolCalls.filter((call) => call.name !== "delete_edges");
    return turn.toolCalls.length && !toolCalls.length ? [] : [{ ...entry, data: { ...turn, toolCalls } }];
  });
  const ids = captured.filter(({ event }) => event === "id.created").map(({ data }) => data as { prefix: string; id: string });
  let turnIndex = 0;
  let idIndex = 0;
  let loads = 0;
  let messageSequence = 0;
  const replay: Entry[] = [];
  const trace = createAiTrace((event, data) => replay.push({ event, data: JSON.parse(JSON.stringify(data)) }));
  const differences = Object.entries(first.sourceFiles).filter(([name, digest]) => {
    try { return createHash("sha256").update(readFileSync(name)).digest("hex") !== digest; } catch { return true; }
  }).map(([name]) => name);

  // Recreate the exact budgeted model context without touching the real database.
  const store = createMemoryAiStore({ exists: () => true });
  const owner = "local-replay";
  const conversation = "local-replay-conversation";
  const now = () => new Date().toISOString();
  await store.createConversation({ ownerId: owner, diagramId: diagram.id, id: conversation, title: "Replay", now: now() });
  for (const [index, message] of input.history.entries()) {
    await store.appendMessage({ ...message, id: `history-${index}`, conversationId: conversation,
      sequence: index + 1, status: "complete", createdAt: now() });
  }
  const response = await postAiMessage({
    config: { ...input.config, available: true, apiKey: "", reason: null }, store,
    canceller: new RunCanceller(), now, trace: () => trace,
    async loadDiagram() {
      if (loads++ === 0 || !recordedRevision) return diagram;
      return recordedRevision.savedRevision == null ? null : { ...diagram, revision: recordedRevision.savedRevision };
    },
    provider: { async complete() {
      const turn = turns[turnIndex++];
      if (!turn) throw new Error("Replay exhausted captured provider turns.");
      if (turn.event === "provider.failure") {
        const failure = turn.data as { code: ProviderErrorCode | "cancelled"; message?: string };
        if (failure.code === "cancelled") throw new DOMException("Cancelled", "AbortError");
        throw new AiProviderError(failure.code, failure.message);
      }
      return turn.data as ProviderTurn;
    } },
    createId(prefix) {
      if (prefix === "run") return input.runId;
      if (prefix === "msg") return `msg-replay-${messageSequence++}`;
      const capturedId = ids[idIndex++];
      if (!capturedId || capturedId.prefix !== prefix) throw new Error("Replay ID allocation diverged.");
      return capturedId.id;
    },
  }, { id: owner }, diagram.id, conversation, new Request("http://localhost", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ content: input.content, snapshot: diagram, selection: input.selection, idempotencyKey: "replay-trace-1" }),
  }));
  const stream = await response.text();
  const result = replay.find(({ event }) => event === "run.result")?.data as RunResult | undefined;
  const [run] = await store.listRuns(conversation);
  const expected = comparable(captured);
  const actual = comparable(replay);
  const firstDifference = Array.from({ length: Math.max(expected.length, actual.length) }, (_, index) => index)
    .find((index) => JSON.stringify(expected[index]) !== JSON.stringify(actual[index]));
  const applied = run?.status === "ready" ? await applyAiOperations(diagram, {
    diagramId: diagram.id, baseStamp: await diagramStamp(diagram), resultStamp: run.resultStamp, operations: run.operations,
  }) : null;
  const comparison = { status: result?.status, error: result?.error, handlerStatus: run?.status, capturedHandlerStatus: recordedHandler.status,
    recordedRevision, sourceDifferences: differences, providerTurns: { captured: turns.length, consumed: turnIndex },
    ids: { captured: ids.length, consumed: idIndex }, exactPipelineMatch: firstDifference === undefined,
    firstDifference: firstDifference === undefined ? null : {
      index: firstDifference, capturedEvent: expected[firstDifference]?.event, replayEvent: actual[firstDifference]?.event,
    }, clientApply: applied?.ok ?? null };
  const output = `${file}.replay-${Date.now()}.json`;
  writeFileSync(output, JSON.stringify({ comparison, capturedResult: original, result, run, replay, applied, stream }, null, 2), { mode: 0o600, flag: "wx" });
  console.log(JSON.stringify({ ...comparison, output }, null, 2));
}

void main().catch((error: unknown) => { console.error(error instanceof Error ? error.message : "Replay failed."); process.exitCode = 1; });
