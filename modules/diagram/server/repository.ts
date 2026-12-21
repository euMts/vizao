import "server-only";
import mongoose from "mongoose";
import { randomUUID } from "node:crypto";
import { connectMongo } from "@/lib/server/mongo";
import { duplicateDiagram, type DiagramSummary } from "../domain/catalog";
import { stripBlankText } from "../domain/commands";
import { readStoredDiagram, type StoredDiagramRecord } from "../domain/record";
import { createDiagram, diagramSchema, type Diagram } from "../domain/schema";
import { diagramThumbnail } from "../domain/thumbnail";
import { diagramScope } from "./scope";

export type Receipt = { key: string; fingerprint: string; expires: number; result: object };

type DiagramRecord = StoredDiagramRecord & {
  ownerId: string;
  slot: string;
  receipts?: Receipt[];
  createdAt?: Date;
  updatedAt?: Date;
};

const schema = new mongoose.Schema<DiagramRecord>({
  _id: { type: String, required: true },
  receipts: { type: [mongoose.Schema.Types.Mixed], select: false, default: undefined },
  ownerId: { type: String, required: true },
  slot: { type: String, required: true },
  schemaVersion: { type: Number, required: true },
  revision: { type: Number, required: true },
  name: { type: String, required: true },
  nodes: { type: mongoose.Schema.Types.Mixed, required: true },
  nodeOrder: { type: mongoose.Schema.Types.Mixed },
  edges: { type: mongoose.Schema.Types.Mixed, required: true },
  viewport: { type: mongoose.Schema.Types.Mixed, required: true },
}, { collection: "diagrams", timestamps: true, minimize: false, versionKey: false });
schema.index({ ownerId: 1, slot: 1 }, { unique: true });

const model = (mongoose.models.Diagram as mongoose.Model<DiagramRecord> | undefined) ??
  mongoose.model<DiagramRecord>("Diagram", schema);

function timestamp(record: Pick<DiagramRecord, "updatedAt" | "createdAt">) {
  return new Date(record.updatedAt ?? record.createdAt ?? 0).toISOString();
}

function toSummary(record: DiagramRecord): DiagramSummary {
  const diagram = readStoredDiagram(record);
  return {
    id: diagram.id,
    name: diagram.name,
    revision: diagram.revision,
    updatedAt: timestamp(record),
    preview: diagramThumbnail(diagram),
  };
}

function storedFields(diagram: Diagram, ownerId: string, slot: string) {
  return {
    _id: diagram.id,
    ownerId,
    slot,
    schemaVersion: diagram.schemaVersion,
    revision: diagram.revision,
    name: diagram.name,
    nodes: diagram.nodes,
    edges: diagram.edges,
    viewport: diagram.viewport,
    ...(diagram.nodeOrder ? { nodeOrder: diagram.nodeOrder } : {}),
  };
}

async function ready() {
  await connectMongo();
  await model.init();
}

export async function listDiagrams(ownerId: string) {
  await ready();
  const records = await model.find(diagramScope(ownerId)).sort({ updatedAt: -1, name: 1 }).lean().exec();
  return records.map(toSummary);
}

export async function createDiagramForOwner(ownerId: string) {
  await ready();
  const diagram = diagramSchema.parse(createDiagram(randomUUID()));
  const created = await model.create(storedFields(diagram, ownerId, diagram.id));
  return toSummary(created.toObject());
}

export async function loadDiagram(ownerId: string, id: string): Promise<Diagram | null> {
  await ready();
  const record = await model.findOne(diagramScope(ownerId, id)).lean().exec();
  return record ? readStoredDiagram(record) : null;
}

export async function saveDiagram(ownerId: string, diagram: Diagram, receipts?: Receipt[]) {
  const { id, revision, ...fields } = stripBlankText(diagramSchema.parse(diagram));
  await ready();
  const filter = diagramScope(ownerId, id);
  const saved = await model.findOneAndUpdate(
    { ...filter, revision },
    { $set: { ...fields, ...(receipts ? { receipts } : {}), nodeOrder: fields.nodeOrder ?? fields.nodes.map(({ id: nodeId }) => nodeId) }, $inc: { revision: 1 } },
    { returnDocument: "after", projection: { revision: 1 } },
  ).lean().exec();
  if (saved) return { status: "saved", revision: saved.revision } as const;
  const current = await model.findOne(filter, { revision: 1 }).lean().exec();
  return current ? { status: "conflict", revision: current.revision } as const : { status: "missing" } as const;
}

export async function renameDiagram(ownerId: string, id: string, name: string, revision: number) {
  await ready();
  const filter = diagramScope(ownerId, id);
  const current = await model.findOne(filter, { revision: 1, name: 1, updatedAt: 1 }).lean().exec();
  if (!current) return { status: "missing" } as const;
  if (current.name === name) return { status: "saved", revision: current.revision, name, updatedAt: timestamp(current) } as const;
  if (current.revision !== revision) return { status: "conflict", revision: current.revision } as const;
  const saved = await model.findOneAndUpdate(
    { ...filter, revision },
    { $set: { name }, $inc: { revision: 1 } },
    { returnDocument: "after", projection: { revision: 1, name: 1, updatedAt: 1 } },
  ).lean().exec();
  if (saved) return { status: "saved", revision: saved.revision, name: saved.name, updatedAt: timestamp(saved) } as const;
  const latest = await model.findOne(filter, { revision: 1 }).lean().exec();
  return latest ? { status: "conflict", revision: latest.revision } as const : { status: "missing" } as const;
}

export async function duplicateDiagramForOwner(ownerId: string, id: string) {
  const source = await loadDiagram(ownerId, id);
  if (!source) return null;
  const copy = duplicateDiagram(source, randomUUID());
  const created = await model.create(storedFields(copy, ownerId, copy.id));
  return toSummary(created.toObject());
}

export async function deleteDiagram(ownerId: string, id: string) {
  await ready();
  const result = await model.deleteOne(diagramScope(ownerId, id)).exec();
  return result.deletedCount === 1;
}

/** Keyset pagination. Never hydrate graphs or receipts for the MCP listing. */
export async function diagramPage(ownerId: string, after: string | undefined, limit: number) {
  await ready();
  const records = await model.find({
    ...diagramScope(ownerId), ...(after ? { _id: { $gt: after } } : {}),
  }, { name: 1, revision: 1, updatedAt: 1, createdAt: 1 }).sort({ _id: 1 }).limit(limit).lean().exec();
  return records.map(record => ({
    diagramId: record._id, title: record.name, revision: record.revision, updatedAt: timestamp(record),
  }));
}

// Only opt-in MCP writes require this index. The unique multikey constraint
// covers different diagrams. CAS protects concurrent writes to the same one.
let receiptIndex: Promise<string> | undefined;
export async function findReceipt(ownerId: string, key: string) {
  await ready();
  receiptIndex ??= model.collection.createIndex(
    { ownerId: 1, "receipts.key": 1 },
    { unique: true, partialFilterExpression: { "receipts.key": { $exists: true } } },
  ).catch(error => { receiptIndex = undefined; throw error; });
  await receiptIndex;
  const record = await model.findOne({ ...diagramScope(ownerId), "receipts.key": key })
    .select("+receipts").select({ _id: 1, receipts: 1 }).lean().exec();
  return record?.receipts?.find(item => item.key === key);
}

export async function currentReceipts(ownerId: string, id: string) {
  await ready();
  const record = await model.findOne(diagramScope(ownerId,id), { receipts: 1 }).lean().exec();
  return record?.receipts?.filter(item => item.expires > Date.now()) ?? [];
}

export async function insertWithReceipt(ownerId: string, candidate: Diagram, receipt: Receipt) {
  await ready();
  const diagram = stripBlankText(diagramSchema.parse(candidate));
  await model.create({ ...storedFields(diagram, ownerId, diagram.id), receipts: [receipt] });
}
