import { expect, test } from "@playwright/test";
import { createShape } from "../../modules/diagram/domain/schema";
import {
  buildDiagram, dragLocator, grabPoint, nodeBox, nodeLocator, openEditor, openLayers, positionOf, replaceInitial,
  savedDiagram, selectNode, studioDiagram, waitSaved,
} from "./support";

test.beforeEach(async ({ page }) => {
  await replaceInitial(studioDiagram());
  await openEditor(page, "Studio");
});

test("resizes a container without moving its child", async ({ page }) => {
  const child = positionOf((await savedDiagram(page)).body, "child");
  await selectNode(page, "vpc");
  const before = await nodeBox(page, "vpc");
  await dragLocator(page, page.getByRole("button", { name: "Resize right", exact: true }), 48, 0);
  await waitSaved(page);
  const saved = await savedDiagram(page);
  expect(positionOf(saved.body, "child")).toEqual(child);
  expect(saved.body.nodes.find((node) => node.id === "vpc")?.size.width).toBeGreaterThan(before.width - 1);
});

test("drops a card into a container", async ({ page }) => {
  const vpc = await nodeBox(page, "vpc");
  const start = grabPoint(await nodeBox(page, "third"));
  const drop = { x: vpc.x + vpc.width * 0.55, y: vpc.y + vpc.height * 0.62 };
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(drop.x, drop.y, { steps: 12 });
  await page.mouse.up();
  await waitSaved(page);
  const nested = await savedDiagram(page);
  expect(nested.body.nodes.find((node) => node.id === "third")?.parentId).toBe("vpc");
});

test("deletes a container and leaves its children in place", async ({ page }) => {
  await selectNode(page, "vpc");
  await page.getByRole("button", { name: "More actions", exact: true }).click();
  await page.getByRole("button", { name: "Delete container", exact: true }).click();
  await waitSaved(page);
  const promoted = await savedDiagram(page);
  expect(promoted.body.nodes.some((node) => node.id === "vpc")).toBe(false);
  expect(promoted.body.nodes.find((node) => node.id === "child")?.parentId).toBeUndefined();
  await expect(nodeLocator(page, "child")).toBeVisible();
});

test("removes a container and its descendants together", async ({ page }) => {
  await selectNode(page, "vpc");
  await page.getByRole("button", { name: "More actions", exact: true }).click();
  await page.getByRole("button", { name: "Delete with contents", exact: true }).click();
  await waitSaved(page);
  const saved = await savedDiagram(page);
  expect(saved.body.nodes.some((node) => node.id === "vpc" || node.id === "child")).toBe(false);
  await expect(nodeLocator(page, "vpc")).toHaveCount(0);
  await expect(nodeLocator(page, "child")).toHaveCount(0);
  await expect(nodeLocator(page, "source")).toBeVisible();
});

test("duplicates a container with its child", async ({ page }) => {
  await selectNode(page, "vpc");
  await page.locator(".diagram-canvas").focus();
  await page.keyboard.press("Meta+d");
  await waitSaved(page);
  const saved = await savedDiagram(page);
  const containers = saved.body.nodes.filter((node) => node.type === "container.vpc");
  const children = saved.body.nodes.filter((node) => node.data.label === "Inside");
  expect(containers).toHaveLength(2);
  expect(children).toHaveLength(2);
  expect(new Set(children.map((node) => node.parentId)).size).toBe(2);
});

test("nests a container and promotes its child when that container is deleted", async ({ page }) => {
  const outer = createShape("container.vpc", "outer", { x: 180, y: 140 });
  outer.data = { ...outer.data, label: "Outer" };
  const inner = createShape("container.subnet", "inner", { x: 220, y: 240 });
  inner.data = { ...inner.data, label: "Inner" };
  inner.parentId = "outer";
  const leaf = createShape("rectangle", "leaf", { x: 280, y: 340 });
  leaf.data = { ...leaf.data, label: "Leaf" };
  leaf.parentId = "inner";
  await replaceInitial(buildDiagram("Nested", [outer, inner, leaf]));
  await openEditor(page, "Nested");
  const leafBefore = positionOf((await savedDiagram(page)).body, "leaf");
  await selectNode(page, "inner");
  await page.getByRole("button", { name: "More actions", exact: true }).click();
  await page.getByRole("button", { name: "Delete container", exact: true }).click();
  await waitSaved(page);
  const saved = await savedDiagram(page);
  expect(saved.body.nodes.some((node) => node.id === "inner")).toBe(false);
  expect(saved.body.nodes.find((node) => node.id === "leaf")?.parentId).toBe("outer");
  expect(positionOf(saved.body, "leaf")).toEqual(leafBefore);
});

test("refuses to place a container inside its own descendant", async ({ page }) => {
  const outer = createShape("container.vpc", "outer", { x: 180, y: 140 });
  outer.data = { ...outer.data, label: "Outer" };
  const inner = createShape("container.subnet", "inner", { x: 220, y: 240 });
  inner.data = { ...inner.data, label: "Inner" };
  inner.parentId = "outer";
  await replaceInitial(buildDiagram("Cycle", [outer, inner]));
  await openEditor(page, "Cycle");
  const layers = await openLayers(page);
  const outerRow = layers.getByRole("button", { name: "Outer", exact: true });
  const innerRow = layers.getByRole("button", { name: "Inner", exact: true });
  const innerBox = await innerRow.boundingBox();
  if (!innerBox) throw new Error("Missing inner layer row.");
  await outerRow.dragTo(innerRow, { targetPosition: { x: innerBox.width / 2, y: innerBox.height / 2 } });
  await page.waitForTimeout(300);
  const saved = await savedDiagram(page);
  expect(saved.body.nodes.find((node) => node.id === "outer")?.parentId).toBeUndefined();
  expect(saved.body.nodes.find((node) => node.id === "inner")?.parentId).toBe("outer");
  expect(saved.body.revision).toBe(0);
});

test("reorders and reparents from the layers panel and collapses the hierarchy", async ({ page }) => {
  const layers = await openLayers(page);
  await layers.getByRole("button", { name: "Collapse VPC", exact: true }).click();
  await expect(layers.getByRole("button", { name: "Inside", exact: true })).toHaveCount(0);
  await layers.getByRole("button", { name: "Expand VPC", exact: true }).click();
  await expect(layers.getByRole("button", { name: "Inside", exact: true })).toBeVisible();

  const source = layers.getByRole("button", { name: "Source", exact: true });
  const fifth = layers.getByRole("button", { name: "Fifth", exact: true });
  const fifthBox = await fifth.boundingBox();
  if (!fifthBox) throw new Error("Missing fifth layer row.");
  await source.dragTo(fifth, { targetPosition: { x: fifthBox.width / 2, y: 4 } });
  await waitSaved(page);
  await expect.poll(async () => (await savedDiagram(page)).body.nodeOrder?.at(-1)).toBe("source");

  const third = layers.getByRole("button", { name: "Third", exact: true });
  const vpc = layers.getByRole("button", { name: "VPC", exact: true });
  const vpcBox = await vpc.boundingBox();
  if (!vpcBox) throw new Error("Missing VPC layer row.");
  await third.dragTo(vpc, { targetPosition: { x: vpcBox.width / 2, y: vpcBox.height / 2 } });
  await waitSaved(page);
  await expect.poll(async () => (await savedDiagram(page)).body.nodes.find((node) => node.id === "third")?.parentId).toBe("vpc");
});
