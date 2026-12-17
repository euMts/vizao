import { MongoClient, type Collection, type Db } from "mongodb";
import { expect, type Locator, type Page } from "@playwright/test";
import { createDiagram, createRectangle, createShape, diagramSchema, type Diagram, type DiagramNode } from "../../modules/diagram/domain/schema";
import { assertValidationUri, validationDatabase } from "../../scripts/e2e-database.mjs";

export const diagramId = "e2e-validation";
const ownerId = "local-development";

function testDatabaseUri() {
  const uri = process.env.E2E_MONGODB_URI;
  if (!uri) throw new Error("E2E_MONGODB_URI is required.");
  assertValidationUri(uri);
  return uri;
}

export async function clearOwnedDiagrams(owner = ownerId) {
  await withValidationDb(async (db) => {
    await db.collection("diagrams").deleteMany({ ownerId: owner });
    const conversations = await db.collection("ai_conversations").find({ ownerId: owner }).project({ _id: 1 }).toArray();
    const ids = conversations.map((item) => item._id);
    if (ids.length) await db.collection("ai_messages").deleteMany({ conversationId: { $in: ids } });
    await db.collection("ai_runs").deleteMany({ ownerId: owner });
    await db.collection("ai_conversations").deleteMany({ ownerId: owner });
    await db.collection<{ _id: string }>("ai_locks").deleteMany({ _id: { $regex: `^${owner}:` } });
  });
}

export async function insertOwned(diagram: Diagram, owner = ownerId, slot = diagram.id, updatedAt = new Date()) {
  const parsed = diagramSchema.parse(diagram);
  await withDiagrams(async (diagrams) => {
    const now = updatedAt;
    await diagrams.deleteOne({ _id: parsed.id });
    await diagrams.insertOne({
      _id: parsed.id,
      ownerId: owner,
      slot,
      schemaVersion: parsed.schemaVersion,
      revision: parsed.revision,
      name: parsed.name,
      nodes: parsed.nodes,
      nodeOrder: parsed.nodeOrder ?? parsed.nodes.map((node) => node.id),
      edges: parsed.edges,
      viewport: parsed.viewport,
      createdAt: now,
      updatedAt: now,
    });
  });
}

export async function replaceInitial(diagram: Diagram) {
  const parsed = diagramSchema.parse(diagram);
  await clearOwnedDiagrams();
  await insertOwned(parsed, ownerId, "initial");
}

async function withValidationDb<T>(work: (db: Db) => Promise<T>) {
  const client = new MongoClient(testDatabaseUri(), { serverSelectionTimeoutMS: 3000 });
  await client.connect();
  try {
    const db = client.db();
    if (db.databaseName !== validationDatabase) throw new Error(`Refusing database "${db.databaseName}".`);
    return await work(db);
  } finally {
    await client.close();
  }
}

async function withDiagrams(work: (diagrams: Collection<{
  _id: string;
  ownerId: string;
  slot: string;
  schemaVersion: number;
  revision: number;
  name: string;
  nodes: Diagram["nodes"];
  nodeOrder: string[];
  edges: Diagram["edges"];
  viewport: Diagram["viewport"];
  createdAt: Date;
  updatedAt: Date;
}>) => Promise<void>) {
  await withValidationDb((db) => work(db.collection("diagrams")));
}

function card(id: string, position: { x: number; y: number }, label: string, extra: Partial<DiagramNode> = {}): DiagramNode {
  const node = createRectangle(id, position);
  node.data = { ...node.data, label };
  return { ...node, ...extra };
}

function edge(id: string, sourceId: string, targetId: string): Diagram["edges"][number] {
  return {
    id,
    source: { kind: "attached" as const, nodeId: sourceId, portId: "right" },
    target: { kind: "attached" as const, nodeId: targetId, portId: "left" },
    route: { mode: "auto" as const, kind: "orthogonal" as const },
    avoidObstacles: true,
    style: {},
  };
}

export function buildDiagram(name: string, nodes: DiagramNode[], edges: Diagram["edges"] = [], viewport: Diagram["viewport"] = { x: 0, y: 0, zoom: 1 }, id = diagramId) {
  return diagramSchema.parse({
    ...createDiagram(id),
    name,
    nodes,
    nodeOrder: nodes.map((node) => node.id),
    edges,
    viewport,
  });
}

export function emptyDiagram() {
  return buildDiagram("Empty diagram", []);
}

export function obstacleDiagram() {
  return buildDiagram("Obstacle route", [
    card("source", { x: 100, y: 160 }, "Source"),
    card("target", { x: 500, y: 160 }, "Target"),
    card("obstacle", { x: 300, y: 40 }, "Obstacle"),
  ], [edge("link", "source", "target")]);
}

export function studioDiagram() {
  const vpc = createShape("container.vpc", "vpc", { x: 760, y: 280 });
  vpc.data = { ...vpc.data, label: "VPC" };
  return buildDiagram("Studio", [
    card("source", { x: 180, y: 180 }, "Source"),
    card("target", { x: 560, y: 180 }, "Target"),
    card("obstacle", { x: 360, y: 40 }, "Obstacle"),
    card("g1", { x: 180, y: 420 }, "Group A", { groupId: "pair" }),
    card("g2", { x: 420, y: 420 }, "Group B", { groupId: "pair" }),
    vpc,
    card("child", { x: 820, y: 420 }, "Inside", { parentId: "vpc" }),
    card("third", { x: 180, y: 640 }, "Third"),
    card("fourth", { x: 420, y: 700 }, "Fourth"),
    card("fifth", { x: 760, y: 620 }, "Fifth"),
  ], [edge("link", "source", "target")]);
}

export function overlapDiagram() {
  return buildDiagram("Overlap", [
    card("front", { x: 280, y: 220 }, "Front"),
    card("back", { x: 300, y: 240 }, "Back"),
  ]);
}

export function scaleDiagram(count: number) {
  const nodes: DiagramNode[] = [];
  const edges: Diagram["edges"] = [];
  const columns = Math.ceil(Math.sqrt(count));
  const types = ["rectangle", "text", "technology.postgresql", "technology.kafka", "aws.lambda", "aws.s3", "container.vpc"] as const;
  for (let index = 0; index < count; index += 1) {
    const type = types[index % types.length];
    const position = { x: (index % columns) * 220, y: Math.floor(index / columns) * 160 };
    const node = type === "rectangle" ? createRectangle(`n${index}`, position) : createShape(type, `n${index}`, position);
    if (type === "text") node.data = { ...node.data, label: `Text ${index}` };
    nodes.push(node);
    if (index > 0 && index % 2 === 0) edges.push(edge(`e${index}`, `n${index - 1}`, `n${index}`));
  }
  const moving = nodes[Math.floor(count / 2)];
  return {
    diagram: buildDiagram(`Scale ${count}`, nodes, edges, {
      x: 640 - (moving.position.x + moving.size.width / 2),
      y: 380 - (moving.position.y + moving.size.height / 2),
      zoom: 1,
    }),
    movingId: moving.id,
  };
}

export async function openEditor(page: Page, name: string) {
  await page.goto(`/app/diagrams/${diagramId}`, { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name, exact: true }).waitFor();
  await expect(page.locator(".diagram-save")).toHaveAttribute("data-status", "saved");
}

export function nodeLocator(page: Page, id: string) {
  return page.locator(`.react-flow__node[data-id="${id}"]`);
}

export async function nodeBox(page: Page, id: string) {
  const box = await nodeLocator(page, id).boundingBox();
  if (!box) throw new Error(`Missing node ${id}.`);
  return box;
}

export function grabPoint(box: { x: number; y: number; width: number; height: number }) {
  return { x: box.x + box.width / 2, y: box.y + Math.min(box.height / 2, 28) };
}

export async function dragLocator(page: Page, locator: Locator, dx: number, dy: number, options: { steps?: number; cancel?: boolean; alt?: "before" | "during"; beforeRelease?: () => Promise<void> } = {}) {
  const box = await locator.boundingBox();
  if (!box) throw new Error("Missing drag target.");
  const start = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const steps = options.steps ?? 8;
  if (options.alt === "before") await page.keyboard.down("Alt");
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  if (options.alt === "before") await page.keyboard.up("Alt");
  if (options.alt === "during") await page.keyboard.down("Alt");
  for (let step = 1; step <= steps; step += 1) {
    await page.mouse.move(start.x + (dx * step) / steps, start.y + (dy * step) / steps);
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => resolve(undefined))));
  }
  if (options.beforeRelease) await options.beforeRelease();
  if (options.cancel) await page.keyboard.press("Escape");
  if (options.alt === "during") await page.keyboard.up("Alt");
  await page.mouse.up();
}

export async function dragNode(page: Page, id: string, dx: number, dy: number, options: { steps?: number; cancel?: boolean; alt?: "before" | "during"; beforeRelease?: () => Promise<void> } = {}) {
  const point = grabPoint(await nodeBox(page, id));
  const steps = options.steps ?? 8;
  if (options.alt === "before") await page.keyboard.down("Alt");
  await page.mouse.move(point.x, point.y);
  await page.mouse.down();
  if (options.alt === "before") await page.keyboard.up("Alt");
  if (options.alt === "during") await page.keyboard.down("Alt");
  for (let step = 1; step <= steps; step += 1) {
    await page.mouse.move(point.x + (dx * step) / steps, point.y + (dy * step) / steps);
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => resolve(undefined))));
  }
  if (options.beforeRelease) await options.beforeRelease();
  if (options.cancel) await page.keyboard.press("Escape");
  if (options.alt === "during") await page.keyboard.up("Alt");
  await page.mouse.up();
}

export async function openLayers(page: Page) {
  const panel = page.getByRole("dialog", { name: "Layers" });
  if (!(await panel.isVisible())) await page.getByRole("button", { name: "Layers panel", exact: true }).click();
  await expect(panel).toBeVisible();
  return panel;
}

export async function selectNode(page: Page, id: string) {
  const point = grabPoint(await nodeBox(page, id));
  await page.mouse.click(point.x, point.y);
  await expect(nodeLocator(page, id)).toHaveClass(/selected/);
}

/** React Flow reads the multi-select key from the window, not from the click's modifier flag. */
export async function addToSelection(page: Page, id: string) {
  await page.keyboard.down("Shift");
  try {
    await selectNode(page, id);
  } finally {
    await page.keyboard.up("Shift");
  }
}

export async function savedDiagram(page: Page) {
  return page.evaluate(async (id) => {
    const response = await fetch(`/api/diagrams/${id}`);
    const body = await response.json() as {
      revision: number;
      nodes: { id: string; type: string; position: { x: number; y: number }; size: { width: number; height: number }; parentId?: string; groupId?: string; data: { label: string } }[];
      nodeOrder?: string[];
      edges: {
        id: string;
        source: { kind: string; nodeId?: string; portId?: string; side?: string; offset?: number; point?: { x: number; y: number } };
        target: { kind: string; nodeId?: string; portId?: string; side?: string; offset?: number; point?: { x: number; y: number } };
        route: { mode: string; kind: string; waypoints?: { x: number; y: number }[] };
      }[];
    };
    return { status: response.status, body };
  }, diagramId);
}

export async function waitSaved(page: Page) {
  await expect(page.locator(".diagram-save")).toHaveAttribute("data-status", "saved", { timeout: 15_000 });
}

export function positionOf(body: { nodes: { id: string; position: { x: number; y: number } }[] }, id: string) {
  const position = body.nodes.find((node) => node.id === id)?.position;
  if (!position) throw new Error(`Saved diagram has no ${id}.`);
  return position;
}
