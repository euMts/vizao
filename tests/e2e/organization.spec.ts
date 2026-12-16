import { expect, test } from "@playwright/test";
import {
  addToSelection, dragNode, nodeLocator, openEditor, openLayers, overlapDiagram, positionOf, replaceInitial, savedDiagram,
  selectNode, studioDiagram, waitSaved,
} from "./support";

test("groups cards, aligns them, and distributes three cards", async ({ page }) => {
  await replaceInitial(studioDiagram());
  await openEditor(page, "Studio");
  await selectNode(page, "third");
  await addToSelection(page, "fourth");
  await page.locator(".diagram-canvas").focus();
  await page.keyboard.press("Meta+g");
  const beforeGroupMove = await savedDiagram(page);
  await dragNode(page, "third", 24, 0);
  const saved = await waitForMove(page);
  const third = positionOf(saved, "third");
  const fourth = positionOf(saved, "fourth");
  const originalGap = positionOf(beforeGroupMove.body, "fourth").x - positionOf(beforeGroupMove.body, "third").x;
  expect(fourth.x - third.x).toBe(originalGap);
  expect(third.x).not.toBe(positionOf(beforeGroupMove.body, "third").x);
  await page.keyboard.press("Meta+Shift+g");
  await selectNode(page, "third");
  await addToSelection(page, "fourth");
  await page.getByRole("button", { name: "Align and distribute", exact: true }).click();
  await page.getByRole("button", { name: "Align left", exact: true }).click();
  await waitSaved(page);
  const aligned = await savedDiagram(page);
  expect(positionOf(aligned.body, "third").x).toBe(positionOf(aligned.body, "fourth").x);

  await page.keyboard.press("Escape");
  await selectNode(page, "third");
  await addToSelection(page, "fourth");
  await addToSelection(page, "fifth");
  await page.getByRole("button", { name: "Align and distribute", exact: true }).click();
  await page.getByRole("button", { name: "Distribute horizontally", exact: true }).click();
  await waitSaved(page);
  const spread = await savedDiagram(page);
  const xs = ["third", "fourth", "fifth"].map((id) => positionOf(spread.body, id).x).sort((left, right) => left - right);
  expect(xs[1] - xs[0]).toBeCloseTo(xs[2] - xs[1], 0);
  expect(xs[2] - xs[0]).toBeGreaterThan(400);
});

test("shows alignment guides and skips them while Alt is held during the drag", async ({ page }) => {
  await replaceInitial(studioDiagram());
  await openEditor(page, "Studio");
  const source = await nodeLocator(page, "source").boundingBox();
  const target = await nodeLocator(page, "target").boundingBox();
  if (!source || !target) throw new Error("Missing cards.");
  await dragUntilGuides(page, "target", source.x - target.x, 0);
  await expect(page.locator(".diagram-alignment-guides")).toBeVisible();
  await page.mouse.up();
  await page.keyboard.press("Meta+z");

  await dragUntilGuides(page, "target", source.x - target.x, 0, true);
  await expect(page.locator(".diagram-alignment-guides")).toHaveCount(0);
  await page.keyboard.up("Alt");
  await page.mouse.up();
});

test("searches, locks, hides, and reorders from the layers panel", async ({ page }) => {
  await replaceInitial(studioDiagram());
  await openEditor(page, "Studio");
  await page.getByRole("button", { name: "Layers panel", exact: true }).click();
  await page.getByRole("textbox", { name: "Search layers" }).fill("Inside");
  await expect(page.getByRole("button", { name: "Inside", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Source", exact: true })).toHaveCount(0);
  await page.getByRole("textbox", { name: "Search layers" }).fill("");
  await page.getByRole("button", { name: "Lock Source", exact: true }).click();
  await expect(page.getByRole("button", { name: "Unlock Source", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Hide Obstacle", exact: true }).click();
  await expect(nodeLocator(page, "obstacle")).toHaveCount(0);
  await page.getByRole("button", { name: "Show Obstacle", exact: true }).click();
  await expect(nodeLocator(page, "obstacle")).toBeVisible();
  await page.getByRole("button", { name: "Close layers", exact: true }).click();
  await selectNode(page, "obstacle");
  await page.getByRole("button", { name: "Layers", exact: true }).click();
  await page.getByRole("button", { name: "Bring to front", exact: true }).click();
  await waitSaved(page);
  const saved = await savedDiagram(page);
  expect(saved.body.nodeOrder?.at(-1)).toBe("obstacle");
});

test("steps a card through the remaining layer operations", async ({ page }) => {
  await replaceInitial(studioDiagram());
  await openEditor(page, "Studio");
  const layers = await openLayers(page);
  const orderOf = async () => (await savedDiagram(page)).body.nodeOrder ?? [];
  const before = await orderOf();
  await layers.getByRole("button", { name: "Obstacle", exact: true }).click();
  await layers.getByRole("button", { name: "Bring forward", exact: true }).click();
  await waitSaved(page);
  const forward = await orderOf();
  expect(forward.indexOf("obstacle")).toBe(before.indexOf("obstacle") + 1);

  await layers.getByRole("button", { name: "Send backward", exact: true }).click();
  await waitSaved(page);
  expect(await orderOf()).toEqual(before);

  await page.getByRole("button", { name: "Close layers", exact: true }).click();
  await page.locator(".diagram-contextual-toolbar").getByRole("button", { name: "Layers", exact: true }).click();
  await page.locator(".diagram-contextual-toolbar").getByRole("button", { name: "Send to back", exact: true }).click();
  await waitSaved(page);
  expect((await orderOf())[0]).toBe("obstacle");
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect.poll(orderOf).toEqual(before);
});

test("aligns centers and distributes cards vertically", async ({ page }) => {
  await replaceInitial(studioDiagram());
  await openEditor(page, "Studio");
  await selectNode(page, "obstacle");
  await addToSelection(page, "source");
  await addToSelection(page, "third");
  await page.getByRole("button", { name: "Align and distribute", exact: true }).click();
  await page.getByRole("button", { name: "Distribute vertically", exact: true }).click();
  await waitSaved(page);
  const spread = await savedDiagram(page);
  const ys = ["obstacle", "source", "third"].map((id) => positionOf(spread.body, id).y).sort((left, right) => left - right);
  expect(ys[1] - ys[0]).toBeCloseTo(ys[2] - ys[1], 0);
  expect(ys[2] - ys[0]).toBeGreaterThan(200);

  await page.keyboard.press("Escape");
  await selectNode(page, "third");
  await addToSelection(page, "fourth");
  await page.getByRole("button", { name: "Align and distribute", exact: true }).click();
  await page.getByRole("button", { name: "Align horizontal center", exact: true }).click();
  await waitSaved(page);
  const centered = await savedDiagram(page);
  expect(positionOf(centered.body, "third").x).toBe(positionOf(centered.body, "fourth").x);
  expect(positionOf(centered.body, "third").y).not.toBe(positionOf(centered.body, "fourth").y);

  await page.keyboard.press("Escape");
  await selectNode(page, "third");
  await addToSelection(page, "fourth");
  await page.getByRole("button", { name: "Align and distribute", exact: true }).click();
  await page.getByRole("button", { name: "Align vertical center", exact: true }).click();
  await waitSaved(page);
  const vertical = await savedDiagram(page);
  expect(positionOf(vertical.body, "third").y).toBe(positionOf(vertical.body, "fourth").y);

});

test("finds the generic RabbitMQ element in the library", async ({ page }) => {
  await replaceInitial(studioDiagram());
  await openEditor(page, "Studio");
  await page.getByRole("button", { name: "Shapes", exact: true }).click();
  await page.getByRole("button", { name: "More options", exact: true }).click();
  const library = page.getByRole("dialog", { name: "Shapes and elements" });
  await library.getByRole("searchbox", { name: "Search shapes" }).fill("RabbitMQ");
  const button = library.getByRole("button", { name: "RabbitMQ", exact: true });
  await expect(button).toBeVisible();
  const src = await button.locator("img").getAttribute("src");
  expect(src?.startsWith("data:image/svg+xml")).toBe(true);
  const svg = Buffer.from((src ?? "").split(",")[1] ?? "", "base64").toString("utf8");
  expect(svg).toContain("#FF6600");
  expect(svg).not.toMatch(/<image/i);
  expect(svg).not.toMatch(/href\s*=/i);
});

test("keeps an overlap diagnostic after one card is hidden", async ({ page }) => {
  await replaceInitial(overlapDiagram());
  await openEditor(page, "Overlap");
  await expect(page.getByRole("heading", { name: "Geometry" })).toBeVisible();
  await expect(page.getByText("Overlapping shapes")).toBeVisible();
  await page.getByRole("button", { name: "Layers panel", exact: true }).click();
  await page.getByRole("button", { name: "Hide Front", exact: true }).click();
  await expect(nodeLocator(page, "front")).toHaveCount(0);
  await expect(page.getByText("Overlapping shapes")).toBeVisible();
});

async function waitForMove(page: import("@playwright/test").Page) {
  await waitSaved(page);
  const saved = await savedDiagram(page);
  return saved.body;
}

async function dragUntilGuides(page: import("@playwright/test").Page, id: string, dx: number, dy: number, alt = false) {
  const box = await nodeLocator(page, id).boundingBox();
  if (!box) throw new Error(`Missing ${id}.`);
  const start = { x: box.x + box.width / 2, y: box.y + Math.min(box.height / 2, 28) };
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  if (alt) await page.keyboard.down("Alt");
  for (let step = 1; step <= 12; step += 1) {
    await page.mouse.move(start.x + (dx * step) / 12, start.y + (dy * step) / 12);
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => resolve(undefined))));
    if (await page.locator(".diagram-alignment-guides").count()) break;
  }
}
