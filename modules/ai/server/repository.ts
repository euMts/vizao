import "server-only";
import mongoose from "mongoose";
import { connectMongo } from "@/lib/server/mongo";
import { loadDiagram } from "@/modules/diagram/server/repository";
import { nextHolders, withoutHolder, type Lease } from "../locks";
import { allowedOutcome, type AiConversation, type AiMessage, type AiRun, type AiStore } from "../store";

type LockRecord = { _id: string; version: number; holders: Lease[] };

const conversationSchema = new mongoose.Schema({
  _id: { type: String, required: true },
  diagramId: { type: String, required: true, index: true },
  ownerId: { type: String, required: true, index: true },
  title: { type: String, required: true },
  createdAt: { type: String, required: true },
  updatedAt: { type: String, required: true },
}, { collection: "ai_conversations", versionKey: false });
conversationSchema.index({ ownerId: 1, diagramId: 1, updatedAt: -1, _id: -1 });

const messageSchema = new mongoose.Schema({
  _id: { type: String, required: true },
  conversationId: { type: String, required: true },
  role: { type: String, required: true },
  content: { type: String, default: "" },
  runId: { type: String },
  sequence: { type: Number, required: true },
  status: { type: String, required: true },
  createdAt: { type: String, required: true },
}, { collection: "ai_messages", versionKey: false });
messageSchema.index({ conversationId: 1, sequence: 1 }, { unique: true });

const runSchema = new mongoose.Schema({
  _id: { type: String, required: true },
  conversationId: { type: String, required: true },
  diagramId: { type: String, required: true },
  ownerId: { type: String, required: true },
  model: { type: String, required: true },
  status: { type: String, required: true },
  baseRevision: { type: Number, required: true },
  baseStamp: { type: String, required: true },
  usage: { type: mongoose.Schema.Types.Mixed, required: true },
  operations: { type: mongoose.Schema.Types.Mixed, required: true },
  metrics: { type: mongoose.Schema.Types.Mixed },
  summary: { type: [String], required: true },
  warnings: { type: Boolean },
  error: { type: mongoose.Schema.Types.Mixed },
  idempotencyKey: { type: String, required: true },
  leaseUntil: { type: String, required: true },
  text: { type: String, default: "" },
  createdAt: { type: String, required: true },
  updatedAt: { type: String, required: true },
  resultStamp: { type: String },
  appliedStamp: { type: String },
}, { collection: "ai_runs", versionKey: false });
runSchema.index({ conversationId: 1, idempotencyKey: 1 }, { unique: true });
runSchema.index({ ownerId: 1, diagramId: 1, status: 1, leaseUntil: 1 });

const lockSchema = new mongoose.Schema({
  _id: { type: String, required: true },
  version: { type: Number, required: true },
  holders: { type: mongoose.Schema.Types.Mixed, required: true },
}, { collection: "ai_locks", versionKey: false });

const Conversation = mongoose.models.AiConversation as mongoose.Model<AiConversation & { _id: string }> | undefined
  ?? mongoose.model<AiConversation & { _id: string }>("AiConversation", conversationSchema);
const Message = mongoose.models.AiMessage as mongoose.Model<AiMessage & { _id: string }> | undefined
  ?? mongoose.model<AiMessage & { _id: string }>("AiMessage", messageSchema);
const Run = mongoose.models.AiRun as mongoose.Model<AiRun & { _id: string }> | undefined
  ?? mongoose.model<AiRun & { _id: string }>("AiRun", runSchema);
const Lock = mongoose.models.AiLock as mongoose.Model<LockRecord> | undefined
  ?? mongoose.model<LockRecord>("AiLock", lockSchema);

function conversationFrom(record: AiConversation & { _id: string }): AiConversation {
  return { id: record._id, diagramId: record.diagramId, ownerId: record.ownerId, title: record.title, createdAt: record.createdAt, updatedAt: record.updatedAt };
}

function messageFrom(record: AiMessage & { _id: string }): AiMessage {
  return {
    id: record._id, conversationId: record.conversationId, role: record.role, content: record.content,
    ...(record.runId ? { runId: record.runId } : {}), sequence: record.sequence, status: record.status, createdAt: record.createdAt,
  };
}

function runFrom(record: AiRun & { _id: string }): AiRun {
  return { ...record, id: record._id };
}

async function ready() {
  await connectMongo();
  await Promise.all([Conversation.init(), Message.init(), Run.init(), Lock.init()]);
}

function duplicate(error: unknown) {
  return Boolean(error && typeof error === "object" && "code" in error && error.code === 11000);
}

export function createMongoAiStore(exists: (ownerId: string, diagramId: string) => Promise<boolean>): AiStore {
  const store: AiStore = {
    async gate(ownerId, diagramId, write) {
      if (!await exists(ownerId, diagramId)) return "missing";
      const value = await write();
      if (!await exists(ownerId, diagramId)) {
        await store.purge(ownerId, diagramId);
        return "missing";
      }
      return value;
    },
    async createConversation(input) {
      await ready();
      const created = await Conversation.create({
        _id: input.id, diagramId: input.diagramId, ownerId: input.ownerId, title: input.title,
        createdAt: input.now, updatedAt: input.now,
      });
      return conversationFrom(created.toObject());
    },
    async touchConversation(id, now, title) {
      await ready();
      const current = await Conversation.findById(id).lean().exec();
      if (!current) return;
      await Conversation.updateOne({ _id: id }, {
        $set: { updatedAt: now, ...(title && current.title === "New conversation" ? { title: title.slice(0, 120) } : {}) },
      }).exec();
    },
    async listConversations(ownerId, diagramId, limit, cursor) {
      await ready();
      const filter: Record<string, unknown> = { ownerId, diagramId };
      if (cursor) {
        const separator = cursor.lastIndexOf("|");
        const updatedAt = cursor.slice(0, separator);
        const id = cursor.slice(separator + 1);
        filter.$or = [{ updatedAt: { $lt: updatedAt } }, { updatedAt, _id: { $lt: id } }];
      }
      const records = await Conversation.find(filter).sort({ updatedAt: -1, _id: -1 }).limit(limit + 1).lean().exec();
      const page = records.slice(0, limit).map(conversationFrom);
      const last = page.at(-1);
      return { conversations: page, nextCursor: records.length > limit && last ? `${last.updatedAt}|${last.id}` : null };
    },
    async getConversation(ownerId, diagramId, id) {
      await ready();
      const record = await Conversation.findOne({ _id: id, ownerId, diagramId }).lean().exec();
      return record ? conversationFrom(record) : null;
    },
    async deleteConversation(ownerId, diagramId, id) {
      await ready();
      const deleted = await Conversation.deleteOne({ _id: id, ownerId, diagramId }).exec();
      if (deleted.deletedCount !== 1) return false;
      await Message.deleteMany({ conversationId: id }).exec();
      await Run.deleteMany({ conversationId: id }).exec();
      return true;
    },
    async appendMessage(message) {
      await ready();
      await Message.create({ ...message, _id: message.id });
      return message;
    },
    async nextSequence(conversationId) {
      await ready();
      const last = await Message.findOne({ conversationId }).sort({ sequence: -1 }).lean().exec();
      return (last?.sequence ?? 0) + 1;
    },
    async listMessages(conversationId, limit, before) {
      await ready();
      const filter: Record<string, unknown> = { conversationId };
      if (before != null) filter.sequence = { $lt: before };
      const records = await Message.find(filter).sort({ sequence: -1 }).limit(limit + 1).lean().exec();
      const page = records.slice(0, limit).reverse().map(messageFrom);
      const oldest = page[0];
      return { messages: page, nextCursor: records.length > limit && oldest ? oldest.sequence : null };
    },
    async expireRuns(now) {
      await ready();
      await Run.updateMany({ status: { $in: ["running", "ready"] }, leaseUntil: { $lte: now } }, {
        $set: { status: "interrupted", updatedAt: now, error: { code: "interrupted", message: "The assistant stopped before finishing." } },
      }).exec();
    },
    async findByIdempotency(conversationId, key) {
      await ready();
      const record = await Run.findOne({ conversationId, idempotencyKey: key }).lean().exec();
      return record ? runFrom(record) : null;
    },
    async insertRun(run) {
      await ready();
      try {
        await Run.create({ ...run, _id: run.id });
        return "ok";
      } catch (error) {
        if (duplicate(error)) return "duplicate";
        throw error;
      }
    },
    async finishRun(runId, now, patch) {
      await ready();
      const record = await Run.findOneAndUpdate({ _id: runId, status: "running" }, { $set: { ...patch, updatedAt: now } }, { returnDocument: "after" }).lean().exec();
      return record ? runFrom(record) : null;
    },
    async getRun(ownerId, diagramId, conversationId, runId) {
      await ready();
      const record = await Run.findOne({ _id: runId, ownerId, diagramId, conversationId }).lean().exec();
      return record ? runFrom(record) : null;
    },
    async listRuns(conversationId) {
      await ready();
      const records = await Run.find({ conversationId }).sort({ createdAt: 1 }).lean().exec();
      return records.map(runFrom);
    },
    async cancelRun(ownerId, diagramId, conversationId, runId, now) {
      await ready();
      const cancelled = await Run.findOneAndUpdate(
        { _id: runId, ownerId, diagramId, conversationId, status: { $in: ["running", "ready"] } },
        { $set: { status: "cancelled", updatedAt: now } },
        { returnDocument: "after" },
      ).lean().exec();
      if (cancelled) return runFrom(cancelled);
      const current = await Run.findOne({ _id: runId, ownerId, diagramId, conversationId }).lean().exec();
      return current ? runFrom(current) : null;
    },
    async confirmApply(ownerId, runId, stamp, now, outcome = "applied") {
      await ready();
      const current = await Run.findOne({ _id: runId, ownerId }).lean().exec();
      if (!current) return "missing";
      if (current.status === outcome) return current.appliedStamp === stamp ? "already" : "conflict";
      if (!allowedOutcome(current.status, outcome)) return "conflict";
      const saved = await Run.findOneAndUpdate(
        { _id: runId, ownerId, status: current.status },
        { $set: { status: outcome, appliedStamp: stamp, updatedAt: now } },
      ).lean().exec();
      return saved ? "applied" : "conflict";
    },
    async acquire(ownerId, diagramId, runId, leaseUntil, max, now) {
      await ready();
      const key = `${ownerId}:${diagramId}`;
      for (let attempt = 0; attempt < 5; attempt += 1) {
        const current = await Lock.findById(key).lean().exec();
        const decision = nextHolders(current?.holders ?? [], now, { runId, leaseUntil }, max);
        if (!current) {
          try {
            await Lock.create({ _id: key, version: 1, holders: decision.holders });
            return decision.acquired;
          } catch (error) {
            if (duplicate(error)) continue;
            throw error;
          }
        }
        const updated = await Lock.updateOne({ _id: key, version: current.version }, {
          $set: { holders: decision.holders, version: current.version + 1 },
        }).exec();
        if (updated.modifiedCount === 1) return decision.acquired;
      }
      return false;
    },
    async release(ownerId, diagramId, runId) {
      await ready();
      const key = `${ownerId}:${diagramId}`;
      const current = await Lock.findById(key).lean().exec();
      if (!current) return;
      await Lock.updateOne({ _id: key, version: current.version }, {
        $set: { holders: withoutHolder(current.holders, runId), version: current.version + 1 },
      }).exec();
    },
    async purge(ownerId, diagramId) {
      await ready();
      const conversations = await Conversation.find({ ownerId, diagramId }, { _id: 1 }).lean().exec();
      const ids = conversations.map((item) => item._id);
      if (!ids.length) {
        await Lock.deleteOne({ _id: `${ownerId}:${diagramId}` }).exec();
        return 0;
      }
      await Message.deleteMany({ conversationId: { $in: ids } }).exec();
      await Run.deleteMany({ conversationId: { $in: ids } }).exec();
      const deleted = await Conversation.deleteMany({ _id: { $in: ids } }).exec();
      await Lock.deleteOne({ _id: `${ownerId}:${diagramId}` }).exec();
      return deleted.deletedCount ?? 0;
    },
  };
  return store;
}

export async function purgeDiagramAi(ownerId: string, diagramId: string) {
  return createMongoAiStore((owner, id) => loadDiagram(owner, id).then(Boolean)).purge(ownerId, diagramId);
}
