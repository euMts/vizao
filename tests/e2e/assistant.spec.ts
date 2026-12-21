import { expect, test, type Locator, type Page } from "@playwright/test";
import { createShape } from "../../modules/diagram/domain/schema";
import { buildDiagram, diagramId, dragNode, emptyDiagram, nodeBox, openEditor, replaceInitial, savedDiagram, waitSaved } from "./support";

test("assistant edits through the editor and keeps conversations with the diagram", async ({ page }) => {
  const api = createShape("architecture.api", "api", { x: 80, y: 120 });
  api.data = { ...api.data, label: "Orders API" };
  const database = createShape("technology.postgresql", "db", { x: 420, y: 120 });
  database.data = { ...database.data, label: "PostgreSQL" };
  await replaceInitial(buildDiagram("Notes", [api, database]));
  await openEditor(page, "Notes");

  const status = await page.request.get("/api/ai/status");
  expect(status.ok()).toBeTruthy();
  const published = await status.json() as { available: boolean; provider: string; apiKey?: string };
  expect(published.available).toBe(true);
  expect(published.provider).toBe("simulated");
  expect(published.apiKey).toBeUndefined();

  await page.getByRole("button", { name: "Assistant", exact: true }).click();
  const panel = page.getByRole("complementary", { name: "Assistant" });
  await expect(panel).toBeVisible();
  await expect(panel.getByText("Messages and the relevant diagram context are sent to OpenAI.")).toHaveCount(0);
  const composer = panel.getByRole("textbox", { name: "Message the assistant" });
  await composer.fill("what is on this diagram");
  await panel.getByRole("button", { name: "Send" }).click();
  await expect(panel.getByText("This diagram has 2 cards.")).toBeVisible();
  await expect(page.getByText("Orders API")).toBeVisible();

  await page.getByText("Orders API").click();
  await composer.click();
  await page.keyboard.press("Delete");
  await expect(page.getByText("Orders API")).toBeVisible();

  await composer.fill("add a redis cache");
  await panel.getByRole("button", { name: "Send" }).click();
  await expect(page.getByText("Redis", { exact: true })).toBeVisible();
  await waitSaved(page);
  await panel.getByRole("button", { name: "Undo assistant changes" }).click();
  await expect(page.getByText("Redis", { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Redo" }).click();
  await expect(page.getByText("Redis", { exact: true })).toBeVisible();
  await waitSaved(page);

  await page.reload({ waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "Notes", exact: true }).waitFor();
  await expect(page.getByRole("button", { name: "Assistant", exact: true })).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByRole("complementary", { name: "Assistant" }).getByText("This diagram has 2 cards.")).toBeVisible();
  await expect(page.getByText("Redis", { exact: true })).toHaveCount(1);

  const reopened = page.getByRole("complementary", { name: "Assistant" });
  await reopened.getByRole("textbox", { name: "Message the assistant" }).fill("pause for a moment");
  await reopened.getByRole("button", { name: "Send" }).click();
  await reopened.getByRole("button", { name: "Stop" }).click();
  await expect(reopened.getByText("Execution cancelled. No changes were applied.")).toBeVisible();
  await expect(page.getByText("Redis", { exact: true })).toHaveCount(1);

  await reopened.getByRole("button", { name: "New conversation" }).click();
  await reopened.getByRole("button", { name: "Delete conversation" }).click();
  await page.getByRole("dialog", { name: "Delete conversation" }).getByRole("button", { name: "Delete" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  const created = await page.request.post("/api/diagrams");
  expect(created.status()).toBe(201);
  const sourceId = ((await created.json()) as { diagram: { id: string } }).diagram.id;
  expect((await page.request.post(`/api/diagrams/${sourceId}/conversations`, { data: {} })).ok()).toBeTruthy();
  const copy = await page.request.post(`/api/diagrams/${sourceId}/duplicate`);
  expect(copy.status()).toBe(201);
  const copyId = ((await copy.json()) as { diagram: { id: string } }).diagram.id;
  const copied = await page.request.get(`/api/diagrams/${copyId}/conversations`);
  expect(copied.ok()).toBeTruthy();
  expect(((await copied.json()) as { conversations: unknown[] }).conversations).toEqual([]);
  expect((await page.request.delete(`/api/diagrams/${sourceId}`)).ok()).toBeTruthy();
  expect((await page.request.get(`/api/diagrams/${sourceId}/conversations`)).status()).toBe(404);
  expect((await page.request.get(`/api/diagrams/${diagramId}/conversations`)).ok()).toBeTruthy();
  expect((await page.request.delete(`/api/diagrams/${copyId}`)).ok()).toBeTruthy();

  await page.setViewportSize({ width: 390, height: 800 });
  await expect(page.getByRole("complementary", { name: "Assistant" })).toBeVisible();
});

test("applies the architecture sequence, preserves VPC paths and reports actual saves", async ({ page }, testInfo) => {
  await replaceInitial(emptyDiagram());
  await openEditor(page, "Empty diagram");
  await page.getByRole("button", { name: "Assistant", exact: true }).click();
  const panel = page.getByRole("complementary", { name: "Assistant" });
  const composer = panel.getByRole("textbox", { name: "Message the assistant" });

  async function send(content: string, result: string) {
    const replies = panel.locator('article[data-role="assistant"]');
    const count = await replies.count();
    await composer.fill(content);
    await panel.getByRole("button", { name: "Send" }).click();
    await expect(replies).toHaveCount(count + 1);
    const reply = replies.nth(count);
    await expect(reply.getByText(result, { exact: true })).toBeVisible();
    return reply;
  }

  const originalRequest = page.waitForRequest((request) => request.url().endsWith("/messages") && request.method() === "POST");
  const architecture = await send("Create Angular, Spring Boot, PostgreSQL and Redis", "Changes saved.");
  const request = await originalRequest;
  const replay = await page.request.post(request.url(), { data: request.postDataJSON() });
  expect(replay.ok()).toBe(true);
  expect(await replay.text()).not.toContain("diagram.operations.ready");
  expect((await savedDiagram(page)).body.nodes).toHaveLength(4);
  await expect(architecture.getByText("Added 3 connections.")).toBeVisible();
  await expect(panel.getByText("Created four cards and ten connections.")).toHaveCount(0);
  await send("Add RabbitMQ", "Changes saved.");
  const before = (await savedDiagram(page)).body;
  const database = before.nodes.find((node) => node.data.label === "PostgreSQL");
  expect(database).toBeDefined();
  const replacement = await send("Replace PostgreSQL with MongoDB", "Changes saved.");
  await expect(replacement.getByText("Updated 1 card.")).toBeVisible();
  const replaced = (await savedDiagram(page)).body;
  expect(replaced.edges).toEqual(before.edges);
  expect(replaced.nodes.find((node) => node.id === database?.id)).toMatchObject({
    type: "technology.mongodb", position: database?.position, data: { label: "MongoDB" },
  });
  const paths = page.locator(".react-flow__edge .react-flow__edge-path");
  await expect(paths).toHaveCount(4);
  const previousPaths = await paths.evaluateAll((items) => items.map((item) => item.getAttribute("d")).sort());
  await send("Create a VPC for the backend and keep Angular outside", "Changes saved.");
  const grouped = (await savedDiagram(page)).body;
  const vpc = grouped.nodes.find((node) => node.type === "container.vpc");
  expect(vpc).toBeDefined();
  expect(grouped.edges).toEqual(before.edges);
  expect(grouped.nodes.find((node) => node.data.label === "Angular")?.parentId).toBeUndefined();
  expect(grouped.nodes.filter((node) => node.parentId === vpc?.id)).toHaveLength(4);
  await expect(paths).toHaveCount(4);
  expect(await paths.evaluateAll((items) => items.map((item) => item.getAttribute("d")).sort())).toEqual(previousPaths);
  await expect(page.locator(".diagram-container-fills polygon")).toHaveCount(1);
  const cache = grouped.nodes.find((node) => node.data.label === "Redis");
  const cacheLink = grouped.edges.find((edge) => edge.target.nodeId === cache?.id);
  expect(cacheLink).toBeDefined();
  const line = page.locator(`.react-flow__edge[data-id="${cacheLink?.id}"] .react-flow__edge-path`);
  const sample = await line.evaluate((element) => {
    const path = element as SVGPathElement;
    const point = path.getPointAtLength(path.getTotalLength() / 2).matrixTransform(path.getScreenCTM()!);
    return { x: Math.floor(point.x) - 2, y: Math.floor(point.y) - 2, stroke: getComputedStyle(path).stroke };
  });
  const sampleImage = await page.screenshot({ clip: { x: sample.x, y: sample.y, width: 5, height: 5 }, scale: "css" });
  const painted = await page.evaluate(async ({ image, stroke }) => {
    const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${image}`)).blob());
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(bitmap, 0, 0);
    const pixels = ctx.getImageData(0, 0, bitmap.width, bitmap.height).data;
    ctx.fillStyle = stroke;
    ctx.fillRect(0, 0, 1, 1);
    const color = ctx.getImageData(0, 0, 1, 1).data;
    // A 1.5px stroke can cover only part of each pixel on some engines.
    return pixels.some((channel, index) => index % 4 === 0 &&
      Math.abs(channel - color[0]) < 60 &&
      Math.abs(pixels[index + 1] - color[1]) < 60 &&
      Math.abs(pixels[index + 2] - color[2]) < 60);
  }, { image: sampleImage.toString("base64"), stroke: sample.stroke });
  expect(painted).toBe(true);

  await expect(panel.getByText("Choose a registered container shape.")).toHaveCount(0);
  await expect(page.getByRole("complementary", { name: "Geometry" }).getByText("No geometry issues found.")).toBeVisible();

  await panel.getByRole("button", { name: "Undo assistant changes" }).last().click();
  await expect(page.locator(".diagram-container-fills polygon")).toHaveCount(0);
  await page.getByRole("button", { name: "Redo" }).click();
  await expect(page.locator(".diagram-container-fills polygon")).toHaveCount(1);
  await waitSaved(page);
  await page.getByText("Spring Boot", { exact: true }).click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.screenshot({ path: testInfo.outputPath("layout-before.png") });
  await send("Organize the selection while keeping containment and connections", "Changes saved.");
  await page.screenshot({ path: testInfo.outputPath("layout-after.png") });
  const organized = (await savedDiagram(page)).body;
  expect(organized.edges).toEqual(before.edges);
  expect(organized.nodes.filter((node) => node.parentId === vpc?.id)).toHaveLength(4);
  await send("What is on this diagram?", "This diagram has 6 cards.");
  await send("Which was the previous database?", "The earlier database was PostgreSQL.");
  await send("simulate false success", "No changes were necessary.");
  expect((await savedDiagram(page)).body.edges).toEqual(before.edges);
  const deletion = await send("Delete RabbitMQ", "Changes saved.");
  await expect(deletion.getByText("Removed 1 connection.")).toBeVisible();
  expect((await savedDiagram(page)).body.edges).toHaveLength(3);

  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.getByRole("button", { name: "Assistant", exact: true })).toHaveAttribute("aria-expanded", "true");
  await expect(panel.getByText("Updated 1 card.").first()).toBeVisible();
  await expect(panel.getByText("Created four cards and ten connections.")).toHaveCount(0);
  await expect(paths).toHaveCount(3);
});

test("keeps editing paused with the panel closed and rejects an obsolete result from another tab", async ({ context, page }) => {
  const node = createShape("rectangle", "api", { x: 180, y: 180 });
  node.data = { ...node.data, label: "API" };
  await replaceInitial(buildDiagram("Race", [node]));
  const other = await context.newPage();
  await openEditor(page, "Race");
  await openEditor(other, "Race");
  const assistant = page.getByRole("button", { name: "Assistant", exact: true });
  await assistant.click();
  const panel = page.getByRole("complementary", { name: "Assistant" });
  const composer = panel.getByRole("textbox", { name: "Message the assistant" });
  await composer.fill("pause for a moment");
  const started = page.waitForResponse((response) => response.url().endsWith("/messages") && response.ok());
  await panel.getByRole("button", { name: "Send" }).click();
  await started;
  await expect(page.locator(".diagram-ai-working")).toBeVisible();
  await expect(page.locator(".diagram-ai-working").getByText("Editing is temporarily disabled.", { exact: true })).toBeVisible();
  await expect(page.locator(".diagram-canvas-ai-scrim")).toHaveCSS("pointer-events", "none");
  await panel.getByRole("button", { name: "Close assistant" }).click();
  await expect(page.locator(".diagram-ai-working")).toBeVisible();
  await expect(page.getByRole("button", { name: "Shapes", exact: true })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Race", exact: true })).toBeDisabled();
  await page.getByText("API", { exact: true }).click();
  await expect(page.locator('.react-flow__node[data-id="api"]')).toHaveClass(/selected/);
  await page.keyboard.press("Delete");
  await expect(page.getByText("API", { exact: true })).toBeVisible();
  await other.getByRole("button", { name: "Assistant", exact: true }).click();
  const otherPanel = other.getByRole("complementary", { name: "Assistant" });
  await otherPanel.getByRole("textbox", { name: "Message the assistant" }).fill("add a redis cache");
  await otherPanel.getByRole("button", { name: "Send" }).click();
  await expect(otherPanel.getByText("An assistant request is already running for this diagram.")).toBeVisible();
  await otherPanel.getByRole("button", { name: "Close assistant" }).click();
  await assistant.click();
  await panel.getByRole("button", { name: "Stop" }).click();
  await expect(panel.getByText("Execution cancelled. No changes were applied.").first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Shapes", exact: true })).toBeEnabled();

  let resume!: () => void;
  const paused = new Promise<void>((resolve) => { resume = resolve; });
  await page.route("**/runs/*/apply", async (route) => {
    if (route.request().postDataJSON().outcome === "validate") await paused;
    await route.continue();
  });
  await composer.fill("add a redis cache");
  await panel.getByRole("button", { name: "Send" }).click();
  await expect(panel.getByText("Validated. Awaiting application.")).toBeVisible();
  await other.getByRole("button", { name: "Race", exact: true }).click();
  await other.getByRole("textbox", { name: "Diagram name" }).fill("Remote edit");
  await other.getByRole("textbox", { name: "Diagram name" }).press("Enter");
  await waitSaved(other);
  try {
    expect((await savedDiagram(other)).body.revision).toBeGreaterThan(0);
  } finally {
    resume();
  }
  await expect(panel.getByText(/No assistant changes were applied/).first()).toBeVisible();
  await expect(page.getByText("Redis", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Shapes", exact: true })).toBeEnabled();
});

test("reports local application when autosave fails and confirms the retried revision", async ({ page }) => {
  await replaceInitial(emptyDiagram());
  await openEditor(page, "Empty diagram");
  await page.getByRole("button", { name: "Assistant", exact: true }).click();
  const pattern = `**/api/diagrams/${diagramId}`;
  await page.route(pattern, async (route) => {
    if (route.request().method() === "PUT") {
      await route.fulfill({ status: 503, json: { error: "Save unavailable" } });
    } else await route.continue();
  });
  const panel = page.getByRole("complementary", { name: "Assistant" });
  await panel.getByRole("textbox", { name: "Message the assistant" }).fill("add a redis cache");
  await panel.getByRole("button", { name: "Send" }).click();
  await expect(panel.getByText("Changes applied locally, but could not be saved.")).toBeVisible();
  expect((await savedDiagram(page)).body.nodes).toHaveLength(0);
  await expect(page.getByText("Redis", { exact: true })).toBeVisible();
  await page.unroute(pattern);
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await waitSaved(page);
  await expect(panel.getByText("Changes saved.", { exact: true })).toBeVisible();
  expect((await savedDiagram(page)).body.nodes).toHaveLength(1);
});

test("cancels an active drag before capture and discards a pending batch when leaving", async ({ page }) => {
  const node = createShape("rectangle", "api", { x: 180, y: 180 });
  node.data = { ...node.data, label: "API" };
  await replaceInitial(buildDiagram("Navigate", [node]));
  await openEditor(page, "Navigate");
  await page.getByRole("button", { name: "Assistant", exact: true }).click();
  const panel = page.getByRole("complementary", { name: "Assistant" });
  await panel.getByRole("textbox", { name: "Message the assistant" }).fill("add a redis cache");
  const send = panel.getByRole("button", { name: "Send" });
  await expect(send).toBeEnabled();
  const original = await nodeBox(page, node.id);
  let continueValidation!: () => void;
  const validation = new Promise<void>((resolve) => { continueValidation = resolve; });
  await page.route("**/runs/*/apply", async (route) => {
    await validation;
    await route.continue().catch(() => undefined);
  });
  try {
    await dragNode(page, node.id, 75, 35, { beforeRelease: async () => {
      await send.evaluate((button: HTMLButtonElement) => button.click());
      await expect(page.locator(".diagram-ai-working").getByText("Editing is temporarily disabled.", { exact: true })).toBeVisible();
      await expect.poll(async () => (await nodeBox(page, node.id)).x).toBe(original.x);
    } });
    await expect(panel.getByText("Validated. Awaiting application.")).toBeVisible();
    const viewport = page.locator(".react-flow__viewport");
    const initialTransform = await viewport.getAttribute("style");
    await page.getByRole("button", { name: "Zoom In" }).click();
    await expect(viewport).not.toHaveAttribute("style", initialTransform ?? "");
    await page.getByRole("link", { name: "Back to diagrams" }).click();
    await page.waitForURL("**/app");
  } finally {
    continueValidation();
  }
  const saved = (await savedDiagram(page)).body;
  expect(saved.nodes).toHaveLength(1);
  expect(saved.nodes[0]?.position).toEqual(node.position);
});

test("leaves the editor after the current revision and queued edits are saved", async ({ page }) => {
  await replaceInitial(emptyDiagram());
  await openEditor(page, "Empty diagram");
  let continueSave!: () => void;
  const writing = new Promise<void>((resolve) => { continueSave = resolve; });
  await page.route(`**/api/diagrams/${diagramId}`, async (route) => {
    if (route.request().method() === "PUT") await writing;
    await route.continue();
  });
  async function rename(current: string, next: string) {
    await page.getByRole("button", { name: current, exact: true }).click();
    const name = page.getByRole("textbox", { name: "Diagram name" });
    await name.fill(next);
    await name.press("Enter");
  }
  try {
    await rename("Empty diagram", "First edit");
    await expect(page.locator(".diagram-save")).toHaveAttribute("data-status", "saving");
    await rename("First edit", "Second edit");
    await page.getByRole("link", { name: "Back to diagrams" }).click();
    await expect(page).toHaveURL(new RegExp(`/app/diagrams/${diagramId}`));
  } finally {
    continueSave();
  }
  await page.waitForURL("**/app");
  const saved = await (await page.request.get(`/api/diagrams/${diagramId}`)).json() as { name: string; revision: number };
  expect(saved.name).toBe("Second edit");
  expect(saved.revision).toBe(2);
});

test("saves the Portuguese architecture request with five cards and four connections", async ({ page }) => {
  await replaceInitial(emptyDiagram());
  await openEditor(page, "Empty diagram");
  await page.getByRole("button", { name: "Assistant", exact: true }).click();
  const panel = page.getByRole("complementary", { name: "Assistant" });
  const prompt = "Crie uma arquitetura com Angular, Spring Boot, PostgreSQL, Redis e RabbitMQ. Conecte o frontend à API e a API aos demais serviços. Organize os elementos sem sobreposições.";
  await panel.getByRole("textbox", { name: "Message the assistant" }).fill(prompt);
  await panel.getByRole("button", { name: "Send" }).click();
  await expect(panel.getByText("Changes saved.", { exact: true })).toBeVisible();
  await expect(panel.getByText("Added 5 cards.")).toBeVisible();
  await expect(panel.getByText("Added 4 connections.")).toBeVisible();
  await expect(page.getByRole("complementary", { name: "Geometry" }).getByText("No geometry issues found.")).toBeVisible();

  const { body } = await savedDiagram(page);
  const byLabel = new Map(body.nodes.map((node) => [node.data.label, node.id]));
  expect([...byLabel.keys()].sort()).toEqual(["Angular", "PostgreSQL", "RabbitMQ", "Redis", "Spring Boot"]);
  const frontend = body.edges.find((edge) => edge.source.nodeId === byLabel.get("Angular"));
  expect(frontend?.target.nodeId).toBe(byLabel.get("Spring Boot"));
  expect(frontend?.route.kind).toBe("straight");
  expect(body.edges.filter((edge) => edge.source.nodeId === byLabel.get("Spring Boot"))
    .map((edge) => edge.target.nodeId).sort()).toEqual([
    byLabel.get("PostgreSQL"), byLabel.get("RabbitMQ"), byLabel.get("Redis"),
  ].sort());
});

test("reports geometry rejection once, including after reload", async ({ page }) => {
  const container = { ...createShape("container.vpc", "vpc", { x: 80, y: 80 }), size: { width: 75, height: 60 } };
  await replaceInitial(buildDiagram("Full VPC", [container]));
  await openEditor(page, "Full VPC");
  await page.getByRole("button", { name: "Assistant", exact: true }).click();
  const panel = page.getByRole("complementary", { name: "Assistant" });
  const composer = panel.getByRole("textbox", { name: "Message the assistant" });
  await expect(composer).toBeEnabled();
  await composer.pressSequentially("simulate geometry rejection");
  await expect(composer).toHaveValue("simulate geometry rejection");
  await panel.getByRole("button", { name: "Send" }).click();
  const explanation = panel.getByText("The assistant could not resolve cards outside their container. No changes were applied.", { exact: true });
  await expect(explanation).toHaveCount(1);
  await expect(panel.locator('article[data-role="assistant"]')).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Shapes", exact: true })).toBeEnabled();
  await expect(page.locator(".diagram-ai-working")).toHaveCount(0);
  await expect(page.locator(".diagram-canvas-ai-scrim")).toHaveCount(0);
  const { body } = await savedDiagram(page);
  expect(body.nodes).toHaveLength(1);
  expect(body.revision).toBe(0);
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.getByRole("button", { name: "Assistant", exact: true })).toHaveAttribute("aria-expanded", "true");
  await expect(explanation).toHaveCount(1);
  await expect(panel.locator('article[data-role="assistant"]')).toHaveCount(1);
});

test("preserves the remote revision when a competing save happens after local assistant application", async ({ context, page }) => {
  const api = createShape("architecture.api", "api", { x: 100, y: 200 });
  const cache = createShape("technology.redis", "cache", { x: 430, y: 200 });
  await replaceInitial(buildDiagram("Save race", [api, cache], [{
    id: "link", source: { kind: "attached", nodeId: api.id, portId: "right" },
    target: { kind: "attached", nodeId: cache.id, portId: "left" },
    route: { mode: "auto", kind: "orthogonal" }, style: {},
  }]));
  const other = await context.newPage();
  await openEditor(page, "Save race");
  await openEditor(other, "Save race");
  let resume!: () => void;
  const holdSave = new Promise<void>((resolve) => { resume = resolve; });
  try {
    await page.route(`**/api/diagrams/${diagramId}`, async (route) => {
      if (route.request().method() === "PUT") await holdSave;
      await route.continue();
    });
    await page.getByRole("button", { name: "Assistant", exact: true }).click();
    const panel = page.getByRole("complementary", { name: "Assistant" });
    await panel.getByRole("textbox", { name: "Message the assistant" }).fill("Replace Redis with an external API");
    await panel.getByRole("button", { name: "Send" }).click();
    await expect(panel.getByText("Changes applied. Saving diagram...")).toBeVisible();
    await expect(page.locator(".diagram-ai-working")).toBeVisible();
    await expect(panel.locator(".diagram-ai-running")).toBeVisible();
    await expect(page.getByText("External API", { exact: true })).toBeVisible();
    await other.getByRole("button", { name: "Save race", exact: true }).click();
    await other.getByRole("textbox", { name: "Diagram name" }).fill("Saved elsewhere");
    await other.getByRole("textbox", { name: "Diagram name" }).press("Enter");
    await waitSaved(other);
  } finally {
    resume();
  }
  await expect(page.getByText("Changes were applied locally, but could not be saved because the diagram was modified elsewhere.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Replace saved version" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Shapes", exact: true })).toBeEnabled();
  await expect(page.locator(".diagram-ai-working")).toHaveCount(0);
  await expect(page.locator(".diagram-canvas-ai-scrim")).toHaveCount(0);
  await expect(page.locator(".diagram-ai-running")).toHaveCount(0);
  const { body } = await savedDiagram(other);
  expect(body.revision).toBe(1);
  expect(body.nodes.find(({ id }) => id === cache.id)?.type).toBe("technology.redis");
  expect(body.edges[0]?.target.nodeId).toBe(cache.id);
});

async function paintedChannel(page: Page, image: Buffer, channel: "light" | "dark") {
  return page.evaluate(async ({ encoded, channel }) => {
    const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${encoded}`)).blob());
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const context = canvas.getContext("2d");
    if (!context) return 0;
    context.drawImage(bitmap, 0, 0);
    const pixels = context.getImageData(0, 0, bitmap.width, bitmap.height).data;
    let count = 0;
    for (let index = 0; index < pixels.length; index += 4) {
      const red = pixels[index];
      if (channel === "light" ? red > 245 : red < 90) count += 1;
    }
    return count;
  }, { encoded: image.toString("base64"), channel });
}

async function assertVisibleExecution(page: Page, panel: Locator) {
  const notice = page.locator(".diagram-ai-working");
  const scrim = page.locator(".diagram-canvas-ai-scrim");
  const chat = panel.locator(".diagram-ai-running");
  await expect(notice.getByText("AI is working...", { exact: true })).toBeVisible();
  await expect(notice.getByText("Editing is temporarily disabled.", { exact: true })).toBeVisible();
  await expect(chat).toBeVisible();
  await expect(chat).toHaveText(/AI is working\.\.\./);
  await expect(panel.getByRole("button", { name: "Stop" })).toBeEnabled();
  await expect(scrim).toHaveCSS("background-color", "rgba(0, 0, 0, 0.1)");
  await expect(scrim).toHaveCSS("pointer-events", "none");
  await expect(notice).toHaveCSS("pointer-events", "none");

  const spinners = page.locator(".diagram-ai-working-spinner");
  await expect(spinners).toHaveCount(2);
  for (const spinner of await spinners.all()) {
    await expect(spinner).toBeVisible();
    const box = await spinner.boundingBox();
    expect(box?.width ?? 0).toBeGreaterThan(8);
    expect(box?.height ?? 0).toBeGreaterThan(8);
    const motion = await spinner.evaluate((element) => {
      const style = getComputedStyle(element);
      return { name: style.animationName, state: style.animationPlayState };
    });
    expect(motion.name).toContain("diagram-ai-working-spin");
    expect(motion.state).toBe("running");
  }

  const paint = await page.evaluate(() => {
    const canvas = document.querySelector<HTMLElement>(".diagram-canvas");
    const scrimElement = document.querySelector<HTMLElement>(".diagram-canvas-ai-scrim");
    const noticeElement = document.querySelector<HTMLElement>(".diagram-ai-working");
    const chatElement = document.querySelector<HTMLElement>(".diagram-ai-running");
    if (!canvas || !scrimElement || !noticeElement || !chatElement) return null;
    const canvasBox = canvas.getBoundingClientRect();
    const noticeBox = noticeElement.getBoundingClientRect();
    const chatBox = chatElement.getBoundingClientRect();
    const scrimBox = scrimElement.getBoundingClientRect();
    const panelBox = document.querySelector(".diagram-ai-panel")?.getBoundingClientRect();
    const blocked = [".diagram-ai-panel", ".diagram-canvas-tools", ".react-flow__controls", ".react-flow__attribution", ".diagram-ai-working"]
      .flatMap((selector) => [...document.querySelectorAll(selector)].map((element) => element.getBoundingClientRect()));
    let sample: { x: number; y: number } | null = null;
    for (let y = Math.ceil(canvasBox.top + 12); y < canvasBox.bottom - 16 && !sample; y += 10) {
      for (let x = Math.ceil(canvasBox.left + 12); x < canvasBox.right - 16; x += 10) {
        if (x < scrimBox.left || x > scrimBox.right || y < scrimBox.top || y > scrimBox.bottom) continue;
        if (blocked.some((box) => x >= box.left && x <= box.right && y >= box.top && y <= box.bottom)) continue;
        const top = document.elementFromPoint(x, y);
        if (!top?.closest(".react-flow") || top.closest(".react-flow__node, .react-flow__controls, .react-flow__attribution")) continue;
        sample = { x, y };
        break;
      }
    }
    const noticeCenter = document.elementFromPoint(noticeBox.left + noticeBox.width / 2, noticeBox.top + noticeBox.height / 2);
    const chatStack = document.elementsFromPoint(chatBox.left + Math.min(24, chatBox.width / 2), chatBox.top + chatBox.height / 2);
    const noticeOverlapsPanel = Boolean(panelBox && noticeBox.right > panelBox.left + 1 && noticeBox.left < panelBox.right - 1
      && noticeBox.bottom > panelBox.top + 1 && noticeBox.top < panelBox.bottom - 1);
    return {
      sample,
      scrimCoversCanvas: scrimBox.left <= canvasBox.left + 1 && scrimBox.top <= canvasBox.top + 1
        && scrimBox.right >= canvasBox.right - 1 && scrimBox.bottom >= canvasBox.bottom - 1,
      noticeInsideCanvas: noticeBox.left >= canvasBox.left - 1 && noticeBox.top >= canvasBox.top - 1
        && noticeBox.right <= canvasBox.right + 1 && noticeBox.bottom <= canvasBox.bottom + 1
        && noticeBox.width > 160 && noticeBox.height > 36,
      noticeUncovered: !noticeOverlapsPanel,
      noticePassesThrough: Boolean(noticeCenter && canvas.contains(noticeCenter) && !noticeElement.contains(noticeCenter)),
      chatOnTop: chatElement.contains(chatStack[0]) || chatStack[0] === chatElement,
    };
  });
  expect(paint?.sample).toBeTruthy();
  expect(paint?.scrimCoversCanvas).toBe(true);
  expect(paint?.noticeInsideCanvas).toBe(true);
  expect(paint?.noticeUncovered).toBe(true);
  expect(paint?.noticePassesThrough).toBe(true);
  expect(paint?.chatOnTop).toBe(true);

  const overlay = await page.screenshot({
    clip: { x: paint!.sample!.x, y: paint!.sample!.y, width: 8, height: 8 },
    scale: "css",
  });
  const dimmed = await page.evaluate(async (encoded) => {
    const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${encoded}`)).blob());
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const context = canvas.getContext("2d");
    if (!context) return false;
    context.drawImage(bitmap, 0, 0);
    const pixels = context.getImageData(0, 0, bitmap.width, bitmap.height).data;
    const background: number[] = [];
    for (let index = 0; index < pixels.length; index += 4) {
      if (pixels[index] > 200) background.push(pixels[index]);
    }
    if (background.length < 8) return false;
    const average = background.reduce((sum, value) => sum + value, 0) / background.length;
    return average > 205 && average < 238;
  }, overlay.toString("base64"));
  expect(dimmed).toBe(true);

  const title = await notice.getByText("AI is working...", { exact: true }).boundingBox();
  expect(title).toBeTruthy();
  const titleImage = await page.screenshot({
    clip: {
      x: Math.floor(title!.x),
      y: Math.floor(title!.y),
      width: Math.max(8, Math.floor(title!.width)),
      height: Math.max(8, Math.floor(title!.height)),
    },
    scale: "css",
  });
  expect(await paintedChannel(page, titleImage, "dark")).toBeGreaterThan(8);
  expect(await paintedChannel(page, titleImage, "light")).toBeGreaterThan(8);
}

test("keeps the working notice and overlay visible through a simulated run", async ({ page }) => {
  const node = createShape("rectangle", "api", { x: 460, y: 340 });
  node.data = { ...node.data, label: "API" };
  await replaceInitial(buildDiagram("Working", [node]));
  await openEditor(page, "Working");
  await page.getByRole("button", { name: "Assistant", exact: true }).click();
  const panel = page.getByRole("complementary", { name: "Assistant" });
  const composer = panel.getByRole("textbox", { name: "Message the assistant" });
  const notice = page.locator(".diagram-ai-working");
  const scrim = page.locator(".diagram-canvas-ai-scrim");
  const chat = panel.locator(".diagram-ai-running");

  let releaseBody!: () => void;
  let releaseApply!: () => void;
  const holdBody = new Promise<void>((resolve) => { releaseBody = resolve; });
  const holdApply = new Promise<void>((resolve) => { releaseApply = resolve; });
  let markServerDone!: () => void;
  const serverDone = new Promise<void>((resolve) => { markServerDone = resolve; });
  await page.route("**/messages", async (route) => {
    if (route.request().method() !== "POST") {
      await route.continue();
      return;
    }
    try {
      const response = await route.fetch();
      markServerDone();
      await holdBody;
      await route.fulfill({ response });
    } catch (error) {
      markServerDone();
      throw error;
    }
  });
  await page.route("**/runs/*/apply", async (route) => {
    await holdApply;
    await route.continue();
  });

  try {
    await composer.fill("add a redis cache");
    await panel.getByRole("button", { name: "Send" }).click();
    await expect(panel.locator("article")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Shapes", exact: true })).toBeDisabled();
    await assertVisibleExecution(page, panel);
    await serverDone;
    await expect(panel.locator("article")).toHaveCount(0);
    await expect(notice).toBeVisible();
    await expect(chat).toHaveText(/AI is working\.\.\./);

    releaseBody();
    await expect(panel.getByText("Validated. Awaiting application.")).toBeVisible();
    await expect(notice).toBeVisible();
    await expect(chat).toHaveText(/AI is working\.\.\./);
    await expect(panel.getByText("create nodes")).toHaveCount(0);
    await expect(page.getByRole("complementary", { name: "Geometry" })).toBeVisible();
    const viewport = page.locator(".react-flow__viewport");
    const beforeZoom = await viewport.getAttribute("style");
    await page.getByRole("button", { name: "Zoom In" }).click();
    await expect(viewport).not.toHaveAttribute("style", beforeZoom ?? "");
    await page.locator('.react-flow__node[data-id="api"]').click();
    await expect(page.locator('.react-flow__node[data-id="api"]')).toHaveClass(/selected/);
    const canvas = await page.locator(".diagram-canvas").boundingBox();
    expect(canvas).toBeTruthy();
    const zoomed = await viewport.getAttribute("style");
    await page.mouse.move(canvas!.x + 180, canvas!.y + 240);
    await page.mouse.wheel(0, 140);
    await expect(viewport).not.toHaveAttribute("style", zoomed ?? "");

    releaseApply();
    await expect(panel.getByText("Changes saved.", { exact: true })).toBeVisible();
    await expect(notice).toHaveCount(0);
    await expect(scrim).toHaveCount(0);
    await expect(chat).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Shapes", exact: true })).toBeEnabled();
    await expect(page.getByText("Redis", { exact: true })).toBeVisible();
  } finally {
    releaseBody();
    releaseApply();
    await page.unroute("**/messages");
    await page.unroute("**/runs/*/apply");
  }

  await composer.fill("pause for a moment");
  await panel.getByRole("button", { name: "Send" }).click();
  await expect(notice).toBeVisible();
  await expect(chat).toBeVisible();
  await expect(scrim).toBeVisible();
  await panel.getByRole("button", { name: "Stop" }).click();
  await expect(panel.getByText("Execution cancelled. No changes were applied.")).toBeVisible();
  await expect(notice).toHaveCount(0);
  await expect(scrim).toHaveCount(0);
  await expect(chat).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Shapes", exact: true })).toBeEnabled();

  let releaseError!: () => void;
  const holdError = new Promise<void>((resolve) => { releaseError = resolve; });
  await page.route("**/messages", async (route) => {
    if (route.request().method() !== "POST") {
      await route.continue();
      return;
    }
    await holdError;
    await route.fulfill({
      status: 500,
      contentType: "application/json",
      body: JSON.stringify({ error: "The assistant could not complete that request." }),
    });
  });
  try {
    await composer.fill("what is on this diagram");
    await panel.getByRole("button", { name: "Send" }).click();
    await expect(notice).toBeVisible();
    await expect(chat).toBeVisible();
    await expect(scrim).toBeVisible();
    releaseError();
    await expect(panel.getByRole("alert")).toHaveText("The assistant could not complete that request.");
    await expect(notice).toHaveCount(0);
    await expect(scrim).toHaveCount(0);
    await expect(chat).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Shapes", exact: true })).toBeEnabled();
  } finally {
    releaseError();
    await page.unroute("**/messages");
  }
});

test("assistant validates selective deletion and presents safe Markdown and distinct outcomes", async ({ page }, testInfo) => {
  const first = createShape("architecture.api", "first", { x: 100, y: 100 });
  const second = createShape("architecture.api", "second", { x: 100, y: 330 });
  second.data = { ...second.data, label: "Remove API" };
  const service = createShape("technology.postgresql", "shared", { x: 480, y: 200 });
  const independent = { id: "keep", source: { kind: "attached" as const, nodeId: first.id, portId: "right" }, target: { kind: "attached" as const, nodeId: service.id, portId: "top" }, route: { mode: "auto" as const, kind: "straight" as const }, style: {} };
  const incident = { ...independent, id: "remove-link", source: { ...independent.source, nodeId: second.id }, target: { ...independent.target, portId: "bottom" } };
  await replaceInitial(buildDiagram("Shared services", [first, second, service], [independent, incident]));
  await openEditor(page, "Shared services");
  await page.getByRole("button", { name: "Assistant", exact: true }).click();
  const panel = page.getByRole("complementary", { name: "Assistant" });
  const composer = panel.getByRole("textbox", { name: "Message the assistant" });
  async function send(text: string) {
    await composer.fill(text);
    await panel.getByRole("button", { name: "Send" }).click();
  }
  await send("simulate excessive deletion");
  const rejected = panel.locator('[data-status="rejected"]');
  await expect(rejected).toHaveAttribute("data-tone", "error");
  await expect(rejected.getByRole("button", { name: "Undo assistant changes" })).toHaveCount(0);
  expect((await savedDiagram(page)).body.edges).toHaveLength(2);
  await page.screenshot({ path: testInfo.outputPath("rejected.png") });
  await send("simulate selective deletion");
  await expect(panel.locator('[data-status="saved"]')).toHaveAttribute("data-tone", "success");
  expect((await savedDiagram(page)).body.edges).toEqual([independent]);
  await send("simulate markdown");
  await expect(panel.getByRole("heading", { name: "Architecture" })).toBeVisible();
  await expect(panel.getByRole("table")).toBeVisible();
  await expect(panel.locator("ol ul")).toBeVisible();
  await expect(panel.locator('a[href^="javascript:"]')).toHaveCount(0);
  await expect(panel.locator("script")).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath("markdown.png") });
});
