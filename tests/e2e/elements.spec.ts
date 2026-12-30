import { expect, test } from "@playwright/test";
import {
  dragLocator, dragNode, emptyDiagram, nodeBox, nodeLocator, openEditor, positionOf, replaceInitial, savedDiagram,
  selectNode, studioDiagram, waitSaved,
} from "./support";

test("places a rectangle, a text element, and PostgreSQL", async ({ page }) => {
  await replaceInitial(emptyDiagram());
  await openEditor(page, "Empty diagram");
  await page.getByRole("button", { name: "Shapes", exact: true }).click();
  await page.getByRole("dialog", { name: "Quick shapes" }).getByRole("button", { name: "Rectangle", exact: true }).click();
  await page.mouse.click(520, 280);
  await expect(page.locator(".react-flow__node")).toHaveCount(1);
  await page.getByRole("button", { name: "Text", exact: true }).click();
  await page.mouse.click(820, 280);
  const editor = page.getByRole("textbox", { name: "Text content" });
  await editor.fill("Release note");
  await page.mouse.click(520, 480);
  await expect(page.getByText("Release note", { exact: true })).toBeVisible();
  await page.getByText("Release note", { exact: true }).dblclick();
  await page.getByRole("textbox", { name: "Text content" }).fill("Discarded");
  await page.keyboard.press("Escape");
  await expect(page.getByText("Release note", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Shapes", exact: true }).click();
  await page.getByRole("searchbox", { name: "Search shapes" }).fill("PostgreSQL");
  await page.getByRole("dialog", { name: "Quick shapes" }).getByRole("button", { name: "PostgreSQL", exact: true }).click();
  await page.mouse.click(520, 520);
  await expect(page.locator(".react-flow__node")).toHaveCount(3);
  await waitSaved(page);
});

test("confirms a single-line label on click away and restores it with Escape", async ({ page }) => {
  await replaceInitial(studioDiagram());
  await openEditor(page, "Studio");
  await selectNode(page, "source");
  await page.keyboard.press("Enter");
  const field = page.getByRole("textbox", { name: "Card content" });
  await field.fill("Origin");
  await page.mouse.click(900, 120);
  await expect(page.getByText("Origin", { exact: true })).toBeVisible();
  await page.getByText("Origin", { exact: true }).dblclick();
  await page.getByRole("textbox", { name: "Card content" }).fill("Temporary");
  await page.keyboard.press("Escape");
  await expect(page.getByText("Origin", { exact: true })).toBeVisible();
  await expect(page.getByText("Temporary", { exact: true })).toHaveCount(0);
});

test("moves a card, undoes it, and cancels a drag with Escape", async ({ page }) => {
  await replaceInitial(studioDiagram());
  await openEditor(page, "Studio");
  const before = await nodeBox(page, "source");
  await dragNode(page, "source", 70, 24);
  await expect.poll(async () => (await nodeBox(page, "source")).x).toBeGreaterThan(before.x + 40);
  await waitSaved(page);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect.poll(async () => Math.round((await nodeBox(page, "source")).x)).toBe(Math.round(before.x));

  const group = await nodeBox(page, "g1");
  const peer = await nodeBox(page, "g2");
  await dragNode(page, "g1", 40, 20, {
    cancel: true,
    beforeRelease: async () => {
      expect((await nodeBox(page, "g1")).x).toBeGreaterThan(group.x + 15);
      expect((await nodeBox(page, "g2")).x).toBeGreaterThan(peer.x + 15);
    },
  });
  expect(Math.round((await nodeBox(page, "g1")).x)).toBe(Math.round(group.x));
  expect(Math.round((await nodeBox(page, "g2")).x)).toBe(Math.round(peer.x));
  await expect(page.getByRole("button", { name: "Undo", exact: true })).toBeDisabled();
  await expect(page.locator(".diagram-save")).toHaveAttribute("data-status", "saved");
  const beforeCancel = await savedDiagram(page);
  expect(positionOf(beforeCancel.body, "g1")).toEqual({ x: 180, y: 420 });

  const title = page.locator(".react-flow__node[data-id='vpc'] .diagram-card-text");
  const child = await nodeBox(page, "child");
  await dragLocator(page, title, 30, 16, {
    cancel: true,
    beforeRelease: async () => {
      expect((await nodeBox(page, "child")).x).toBeGreaterThan(child.x + 10);
    },
  });
  expect(Math.round((await nodeBox(page, "child")).x)).toBe(Math.round(child.x));
  expect(Math.round((await nodeBox(page, "child")).y)).toBe(Math.round(child.y));
  const afterCancel = await savedDiagram(page);
  expect(afterCancel.body.revision).toBe(beforeCancel.body.revision);
  expect(positionOf(afterCancel.body, "vpc")).toEqual({ x: 760, y: 280 });
  expect(positionOf(afterCancel.body, "child")).toEqual({ x: 820, y: 420 });
});

test("restores resize and rotation when Escape cancels the gesture", async ({ page }) => {
  await replaceInitial(studioDiagram());
  await openEditor(page, "Studio");
  await selectNode(page, "source");
  const before = await nodeBox(page, "source");
  const resize = page.getByRole("button", { name: "Resize right", exact: true });
  await dragLocator(page, resize, 48, 0, { cancel: true });
  const restored = await nodeBox(page, "source");
  expect(Math.round(restored.width)).toBe(Math.round(before.width));
  const rotate = page.getByRole("button", { name: "Rotate card", exact: true });
  await dragLocator(page, rotate, 40, 10, { cancel: true });
  await expect(nodeLocator(page, "source").locator(".diagram-card-frame").first()).toHaveAttribute("style", /rotate\(0deg\)/);
  await expect(page.getByRole("button", { name: "Undo", exact: true })).toBeDisabled();
});

test("duplicates with the keyboard and by holding Alt before the drag", async ({ page }) => {
  await replaceInitial(studioDiagram());
  await openEditor(page, "Studio");
  await expect(nodeLocator(page, "obstacle")).toBeVisible();
  const count = await page.locator(".react-flow__node").count();
  await selectNode(page, "obstacle");
  await page.locator(".diagram-canvas").focus();
  await page.keyboard.press("Meta+d");
  await expect(page.locator(".react-flow__node")).toHaveCount(count + 1);
  await dragNode(page, "third", 36, 0, { alt: "before" });
  await expect(page.locator(".react-flow__node")).toHaveCount(count + 2);
  await expect(nodeLocator(page, "third")).toBeVisible();
});

test("copies and pastes a card", async ({ page }) => {
  await replaceInitial(studioDiagram());
  await openEditor(page, "Studio");
  await expect(nodeLocator(page, "fourth")).toBeVisible();
  const count = await page.locator(".react-flow__node").count();
  await selectNode(page, "fourth");
  await page.locator(".diagram-canvas").focus();
  await page.keyboard.press("ControlOrMeta+c");
  await page.keyboard.press("ControlOrMeta+v");
  await expect(page.locator(".react-flow__node")).toHaveCount(count + 1);
  await waitSaved(page);
});
