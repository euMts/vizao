import { expect, test } from "@playwright/test";
import { addToSelection, nodeLocator, openEditor, replaceInitial, selectNode, studioDiagram } from "./support";

test.beforeEach(async () => {
  await replaceInitial(studioDiagram());
});

test("pans with the right button, the hand tool, and returns to the cursor", async ({ page }) => {
  await openEditor(page, "Studio");
  const before = await page.locator(".react-flow__viewport").evaluate((element) => getComputedStyle(element).transform);
  const pane = await page.locator(".react-flow__pane").boundingBox();
  if (!pane) throw new Error("Missing pane.");
  await page.mouse.move(pane.x + pane.width - 80, pane.y + 80);
  await page.mouse.down({ button: "right" });
  await page.mouse.move(pane.x + pane.width - 160, pane.y + 140, { steps: 6 });
  await page.mouse.up({ button: "right" });
  await expect.poll(() => page.locator(".react-flow__viewport").evaluate((element) => getComputedStyle(element).transform)).not.toBe(before);

  await page.getByRole("button", { name: "Select", exact: true }).click();
  await expect(page.getByRole("button", { name: "Pan", exact: true })).toBeVisible();
  const panning = await page.locator(".react-flow__viewport").evaluate((element) => getComputedStyle(element).transform);
  await page.mouse.move(pane.x + 240, pane.y + 80);
  await page.mouse.down();
  await page.mouse.move(pane.x + 300, pane.y + 120, { steps: 6 });
  await page.mouse.up();
  await expect.poll(() => page.locator(".react-flow__viewport").evaluate((element) => getComputedStyle(element).transform)).not.toBe(panning);
  await page.getByRole("button", { name: "Pan", exact: true }).click();
  await expect(page.getByRole("button", { name: "Select", exact: true })).toBeVisible();
});

test("zooms from the control and fits the diagram", async ({ page }) => {
  await openEditor(page, "Studio");
  const before = await viewportTransform(page);
  await page.locator(".react-flow__controls-zoomin").click();
  await expect.poll(() => viewportTransform(page)).not.toBe(before);
  await page.locator(".react-flow__controls-fitview").click();
  await expect(nodeLocator(page, "source")).toBeInViewport();
  await expect(nodeLocator(page, "target")).toBeInViewport();
});

test("selects one card, adds another, and selects both by area", async ({ page }) => {
  await openEditor(page, "Studio");
  await selectNode(page, "source");
  await expect(nodeLocator(page, "target")).not.toHaveClass(/selected/);
  await addToSelection(page, "target");
  await expect(nodeLocator(page, "source")).toHaveClass(/selected/);
  await expect(nodeLocator(page, "target")).toHaveClass(/selected/);

  await page.keyboard.press("Escape");
  await expect(nodeLocator(page, "source")).not.toHaveClass(/selected/);
  const source = await nodeLocator(page, "source").boundingBox();
  const target = await nodeLocator(page, "target").boundingBox();
  if (!source || !target) throw new Error("Missing selection targets.");
  await page.mouse.move(source.x - 30, source.y - 30);
  await page.mouse.down();
  await page.mouse.move(target.x + target.width + 20, target.y + target.height + 20, { steps: 8 });
  await page.mouse.up();
  await expect(nodeLocator(page, "source")).toHaveClass(/selected/);
  await expect(nodeLocator(page, "target")).toHaveClass(/selected/);
});

test("keeps Delete inside the layers search and removes a card from the canvas", async ({ page }) => {
  await openEditor(page, "Studio");
  await page.getByRole("button", { name: "Layers panel", exact: true }).click();
  const search = page.getByRole("textbox", { name: "Search layers" });
  await search.fill("Source");
  await search.press("Delete");
  await expect(nodeLocator(page, "source")).toBeVisible();
  await page.getByRole("button", { name: "Close layers", exact: true }).click();
  await selectNode(page, "obstacle");
  await page.locator(".diagram-canvas").focus();
  await page.keyboard.press("Delete");
  await expect(nodeLocator(page, "obstacle")).toHaveCount(0);
});

for (const size of [
  { width: 390, height: 800 },
  { width: 1440, height: 900 },
  { width: 1920, height: 1080 },
]) {
  test(`keeps the toolbar, layers, and shape popover inside ${size.width}×${size.height}`, async ({ page }) => {
    await page.setViewportSize(size);
    await openEditor(page, "Studio");
    const tools = page.getByRole("group", { name: "Canvas tools" });
    await expect(tools).toBeInViewport();
    await page.getByRole("button", { name: "Shapes", exact: true }).click();
    const quick = page.getByRole("dialog", { name: "Quick shapes" });
    await expect(quick).toBeInViewport();
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Layers panel", exact: true }).click();
    const layers = page.getByRole("dialog", { name: "Layers" });
    await expect(layers).toBeInViewport();
    const box = await layers.boundingBox();
    if (!box) throw new Error("Missing layers panel.");
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(size.width + 1);
    expect(box.y + box.height).toBeLessThanOrEqual(size.height + 1);
  });
}

async function viewportTransform(page: import("@playwright/test").Page) {
  return page.locator(".react-flow__viewport").evaluate((element) => getComputedStyle(element).transform);
}
