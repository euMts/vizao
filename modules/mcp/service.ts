import { batch } from "./batch";
import { createDiagram } from "@/modules/diagram/domain/schema";
import { randomUUID, createHash, createHmac } from "node:crypto";
import { inputLimits } from "@/lib/input-limits";
import { getNodeOrder } from "@/modules/diagram/domain/node-order";
import { searchShapes, shapes } from "@/modules/diagram/domain/shapes";
import {
  currentReceipts,
  findReceipt,
  insertWithReceipt,
  saveDiagram,
  diagramPage,
  loadDiagram,
} from "@/modules/diagram/server/repository";
import type { Actor } from "./auth";
import { catalog, Failure, type Input, type Name } from "./contracts";

function pagination(actor: Actor, filter: string, cursor?: string) {
  function encode(id: string) {
    const part = Buffer.from(id).toString("base64url");
    const signature = createHmac("sha256", actor.cursorKey)
      .update(JSON.stringify([actor.owner, filter, part]))
      .digest("base64url");
    return part + "." + signature;
  }
  const after = cursor && Buffer.from(cursor.split(".")[0], "base64url").toString();
  if (cursor && (!after || after.length > inputLimits.id.maxLength || encode(after) !== cursor))
    throw new Failure("INVALID_CURSOR");
  return { after, encode };
}

export async function dispatch(actor: Actor, name: Name, args: unknown, signal: AbortSignal) {
  const url = (id: string) => actor.base + "/app/diagrams/" + encodeURIComponent(id);
  switch (name) {
    case "list_diagrams": {
      const { limit, cursor } = catalog[name].input.parse(args);
      const { after, encode } = pagination(actor, name, cursor);
      const rows = await diagramPage(actor.owner, after, limit + 1);
      return {
        items: rows.slice(0, limit).map((row) => ({ ...row, url: url(row.diagramId) })),
        nextCursor: rows.length > limit ? encode(rows[limit - 1].diagramId) : null,
      };
    }
    case "get_shape_library": {
      const { limit, query, category, cursor } = catalog[name].input.parse(args);
      const { after, encode } = pagination(actor, JSON.stringify([name, query, category]), cursor);
      const ids = searchShapes(query)
        .filter((id) => (!category || shapes[id].category === category) && (!after || id > after))
        .sort();
      const items = ids.slice(0, limit).map((id) => {
        const {
          name,
          category,
          size,
          ports,
          capabilities: { container, connect },
        } = shapes[id];
        return { id, name, category, size, ports, container, connect };
      });
      return { items, nextCursor: ids.length > limit ? encode(ids[limit - 1]) : null };
    }
    case "get_diagram": {
      const { diagramId } = catalog[name].input.parse(args);
      const diagram = await loadDiagram(actor.owner, diagramId);
      if (!diagram) throw new Failure("DIAGRAM_NOT_FOUND");
      const { name: title, nodes, edges, schemaVersion, revision } = diagram;
      return {
        diagramId,
        title,
        revision,
        url: url(diagramId),
        nodes,
        edges,
        nodeOrder: getNodeOrder(diagram),
        schemaVersion,
      };
    }
    case "validate_diagram": {
      const input = catalog[name].input.parse(args);
      return batch(await snapshot(actor, input), input.operations, signal).report;
    }
    case "create_diagram":
    case "update_diagram":
      return writeDiagram(actor, catalog[name].input.parse(args), signal);
  }
}

function fingerprint(input: object) {
  // Zod strict objects emit fields in schema order. Sort recursively as well
  // so changing JS insertion order never changes a retry.
  const canonical = JSON.stringify(input, (_, value) =>
    value && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(
          Object.keys(value)
            .sort()
            .map((key) => [key, value[key]]),
        )
      : value,
  );
  return createHash("sha256").update(canonical).digest("hex");
}

async function snapshot(actor: Actor, input: { diagramId: string; expectedRevision?: number }) {
  const current = await loadDiagram(actor.owner, input.diagramId);
  if (!current) throw new Failure("DIAGRAM_NOT_FOUND");
  if (input.expectedRevision !== undefined && current.revision !== input.expectedRevision)
    throw new Failure("REVISION_CONFLICT", current.revision);
  return current;
}

async function writeDiagram(actor: Actor, input: Input<"create_diagram" | "update_diagram">, signal: AbortSignal) {
  if (!actor.write) throw new Failure("FORBIDDEN");
  const { owner } = actor;
  const key = ("title" in input ? "create:" : "update:") + input.requestId.toLowerCase();
  const hash = fingerprint(input);
  async function replay() {
    const receipt = await findReceipt(owner, key);
    if (receipt && receipt.fingerprint !== hash) throw new Failure("IDEMPOTENCY_CONFLICT");
    return receipt?.result;
  }
  const existing = await replay();
  if (existing) return existing;
  try {
    const original =
      "title" in input ? { ...createDiagram(randomUUID()), name: input.title } : await snapshot(actor, input);
    const { diagram, blocked, blocking, affectedIds, reroutedEdgeIds, refs, report } = batch(
      original,
      input.operations,
      signal,
    );
    if (blocked)
      throw new Failure("VALIDATION_FAILED", undefined, {
        reason: "The batch introduces geometry errors. Adjust positions, sizes or containment and retry.",
        issues: blocking,
      });
    if (!affectedIds.length)
      throw new Failure("VALIDATION_FAILED", undefined, { reason: "The batch does not change the diagram." });
    const revision = original.revision + 1;
    const result = catalog.create_diagram.output.parse({
      success: true,
      diagramId: diagram.id,
      title: diagram.name,
      revision,
      url: actor.base + "/app/diagrams/" + encodeURIComponent(diagram.id),
      appliedOperations: input.operations.length,
      affectedIds,
      reroutedEdgeIds,
      refs,
      warnings: report.issues.filter((issue) => issue.severity === "warning"),
    });
    const receipt = { key, fingerprint: hash, result, expires: Date.now() + 86400000 };
    const receipts = "title" in input ? [] : await currentReceipts(owner, diagram.id);
    if (
      receipts.length >= inputLimits.mcp.receipts ||
      Buffer.byteLength(JSON.stringify(receipt)) > inputLimits.mcp.maxReceiptBytes
    )
      throw new Failure("LIMIT_EXCEEDED");
    signal.throwIfAborted();
    if ("title" in input) await insertWithReceipt(owner, { ...diagram, revision }, receipt);
    else {
      const saved = await saveDiagram(owner, diagram, [...receipts, receipt]);
      if (saved.status === "conflict") throw new Failure("REVISION_CONFLICT", saved.revision);
      if (saved.status === "missing") throw new Failure("DIAGRAM_NOT_FOUND");
    }
    return result;
  } catch (error) {
    // A racing identical request can win between the receipt lookup and
    // snapshot, at the CAS, or at insertion. Recover its exact confirmation.
    if (
      (error instanceof Failure && error.code === "REVISION_CONFLICT") ||
      (error instanceof Error && "code" in error && error.code === 11000)
    ) {
      const winner = await replay();
      if (winner) return winner;
    }
    throw error;
  }
}
