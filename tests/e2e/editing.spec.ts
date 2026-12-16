import { expect, test } from "@playwright/test";
import { createShape } from "../../modules/diagram/domain/schema";
import { buildDiagram, nodeBox, nodeLocator, openEditor, openLayers, positionOf, replaceInitial, savedDiagram, selectNode, studioDiagram, waitSaved } from "./support";

test("fits a text edge to its content", async ({ page }) => {
  const note = createShape("text", "note", { x: 240, y: 180 });
  note.data = { ...note.data, label: "Hi" };
  note.size = { width: 320, height: 180 };
  note.textLayout = { width: "manual", height: "manual" };
  await replaceInitial(buildDiagram("Text fit", [note]));
  await openEditor(page, "Text fit");
  await selectNode(page, "note");
  await page.getByRole("button", { name: "Resize right", exact: true }).dblclick();
  await waitSaved(page);
  const saved = await savedDiagram(page);
  const fitted = saved.body.nodes.find((node) => node.id === "note");
  expect(fitted?.size.width).toBeLessThan(320);
  expect(fitted?.size.height).toBe(180);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect.poll(async () => (await savedDiagram(page)).body.nodes.find((node) => node.id === "note")?.size.width).toBe(320);
});

test("inserts a line break in multiline text", async ({ page }) => {
  const note = createShape("text", "note", { x: 240, y: 180 });
  note.data = { ...note.data, label: "First" };
  await replaceInitial(buildDiagram("Multiline", [note]));
  await openEditor(page, "Multiline");
  await page.getByText("First", { exact: true }).dblclick();
  const field = page.getByRole("textbox", { name: "Text content" });
  await field.evaluate((element: HTMLTextAreaElement) => element.setSelectionRange(element.value.length, element.value.length));
  await field.press("Enter");
  await field.type("Second");
  await page.mouse.click(700, 120);
  await waitSaved(page);
  const rendered = page.locator(".react-flow__node[data-id='note']");
  await expect(rendered).toContainText("First");
  await expect(rendered).toContainText("Second");
  const saved = await savedDiagram(page);
  expect(saved.body.nodes.find((node) => node.id === "note")?.data.label).toBe("First\nSecond");
});

test("keeps canvas shortcuts off while a label is being edited", async ({ page }) => {
  await replaceInitial(studioDiagram());
  await openEditor(page, "Studio");
  await selectNode(page, "source");
  const before = await nodeBox(page, "source");
  await page.keyboard.press("Enter");
  const field = page.getByRole("textbox", { name: "Card content" });
  await field.press("ArrowLeft");
  await field.press("Delete");
  await field.press("Backspace");
  expect(Math.round((await nodeBox(page, "source")).x)).toBe(Math.round(before.x));
  await expect(nodeLocator(page, "source")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByText("Source", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Undo", exact: true })).toBeDisabled();
});

test("keeps canvas shortcuts off in the shape popover, library, and layers search", async ({ page }) => {
  await replaceInitial(studioDiagram());
  await openEditor(page, "Studio");
  await selectNode(page, "source");
  const before = positionOf((await savedDiagram(page)).body, "source");

  await page.getByRole("button", { name: "Shapes", exact: true }).click();
  const quick = page.getByRole("dialog", { name: "Quick shapes" });
  await quick.getByRole("searchbox", { name: "Search shapes" }).press("Delete");
  await quick.getByRole("searchbox", { name: "Search shapes" }).press("Backspace");
  await expect(nodeLocator(page, "source")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(quick).toBeHidden();

  await page.getByRole("button", { name: "Shapes", exact: true }).click();
  await page.getByRole("button", { name: "More options", exact: true }).click();
  const library = page.getByRole("dialog", { name: "Shapes and elements" });
  await library.getByRole("searchbox", { name: "Search shapes" }).press("Delete");
  await page.keyboard.press("Escape");
  await expect(library).toBeVisible();
  await expect(nodeLocator(page, "source")).toBeVisible();
  await page.getByRole("button", { name: "Close shapes and elements", exact: true }).click();

  const layers = await openLayers(page);
  await layers.getByRole("textbox", { name: "Search layers" }).press("ArrowLeft");
  await layers.getByRole("textbox", { name: "Search layers" }).press("Backspace");
  expect(positionOf((await savedDiagram(page)).body, "source")).toEqual(before);
  await expect(nodeLocator(page, "source")).toBeVisible();
});
