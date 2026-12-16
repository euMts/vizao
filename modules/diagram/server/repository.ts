import "server-only";
import mongoose from "mongoose";
import { randomUUID } from "node:crypto";
import { connectMongo } from "@/lib/server/mongo";
import { stripBlankText } from "../domain/commands";
import { createDiagram, diagramSchema, type Diagram } from "../domain/schema";

type DiagramRecord = Omit<Diagram, "id" | "schemaVersion" | "edges"> & {
  _id: string;
  ownerId: string;
  slot: "initial";
  createdAt: Date;
  updatedAt: Date;
  schemaVersion: number;
  edges: unknown[];
};

const schema = new mongoose.Schema<DiagramRecord>({
  _id: { type: String, required: true },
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

function toDiagram({ _id, schemaVersion, revision, name, nodes, nodeOrder, edges, viewport }: DiagramRecord): Diagram {
  return stripBlankText(diagramSchema.parse({ id: _id, schemaVersion, revision, name, nodes, nodeOrder, edges, viewport }));
}

export async function loadInitialDiagram(ownerId: string): Promise<Diagram> {
  await connectMongo();
  await model.init();
  const filter = { ownerId, slot: "initial" } as const;
  const { id, ...initial } = diagramSchema.parse(createDiagram(randomUUID()));
  let record;
  try {
    record = await model.findOneAndUpdate(
      filter,
      { $setOnInsert: { ...initial, _id: id, createdAt: new Date(), updatedAt: new Date() } },
      { upsert: true, returnDocument: "after", timestamps: false },
    ).lean().exec();
  } catch (error) {
    if (!(error instanceof mongoose.mongo.MongoServerError) || error.code !== 11000) throw error;
    record = await model.findOne(filter).lean().exec();
  }
  if (!record) throw new Error("Could not load the initial diagram.");
  return toDiagram(record);
}

export async function loadDiagram(ownerId: string, id: string): Promise<Diagram | null> {
  await connectMongo();
  const record = await model.findOne({ _id: id, ownerId }).lean().exec();
  return record ? toDiagram(record) : null;
}

export async function saveDiagram(ownerId: string, diagram: Diagram) {
  const { id, revision, ...fields } = stripBlankText(diagramSchema.parse(diagram));
  await connectMongo();
  const filter = { _id: id, ownerId };
  const saved = await model.findOneAndUpdate(
    { ...filter, revision },
    { $set: { ...fields, nodeOrder: fields.nodeOrder ?? fields.nodes.map(({ id }) => id) }, $inc: { revision: 1 } },
    { returnDocument: "after", projection: { revision: 1 } },
  ).lean().exec();
  if (saved) return { status: "saved", revision: saved.revision } as const;
  const current = await model.findOne(filter, { revision: 1 }).lean().exec();
  return current ? { status: "conflict", revision: current.revision } as const : { status: "missing" } as const;
}
