import { expect, test } from "@playwright/test";
import { dragNode, nodeBox, obstacleDiagram, openEditor, replaceInitial, savedDiagram, selectNode, studioDiagram, waitSaved } from "./support";

test.beforeEach(async () => {
  await replaceInitial(studioDiagram());
});

function visiblePath(page: import("@playwright/test").Page, id: string) {
  return page.locator(`.react-flow__edge[data-id="${id}"] path.react-flow__edge-path`);
}

test("creates a connection, reconnects it, reverses it, and branches from the line", async ({ page }) => {
  await openEditor(page, "Studio");
  const line = visiblePath(page, "link");
  const lineBox = await line.boundingBox();
  if (!lineBox) throw new Error("Missing routed line.");
  await page.mouse.move(lineBox.x + lineBox.width / 2, lineBox.y + lineBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(lineBox.x + lineBox.width / 2, lineBox.y + 120, { steps: 8 });
  await page.mouse.up();
  await expect(page.locator(".react-flow__edge")).toHaveCount(2);

  await page.keyboard.press("Escape");
  await selectNode(page, "source");
  const port = page.getByRole("button", { name: "Source right port", exact: true });
  const portBox = await port.boundingBox();
  const target = await nodeBox(page, "target");
  if (!portBox) throw new Error("Missing source port.");
  await page.mouse.move(portBox.x + portBox.width / 2, portBox.y + portBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(target.x + 12, target.y + target.height / 2, { steps: 10 });
  await page.mouse.up();
  await expect(page.locator(".react-flow__edge")).toHaveCount(3);

  const created = page.locator(".react-flow__edge").last().locator(".react-flow__edge-path");
  const createdBox = await created.boundingBox();
  if (!createdBox) throw new Error("Missing created connection.");
  await page.mouse.click(createdBox.x + createdBox.width / 2, createdBox.y + Math.max(createdBox.height / 2, 1));
  const destination = page.getByRole("button", { name: "Move connection destination", exact: true });
  const destinationBox = await destination.boundingBox();
  const obstacle = await nodeBox(page, "obstacle");
  if (!destinationBox) throw new Error("Missing destination control.");
  await page.mouse.move(destinationBox.x + destinationBox.width / 2, destinationBox.y + destinationBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(obstacle.x + obstacle.width / 2, obstacle.y + obstacle.height / 2, { steps: 10 });
  await page.mouse.up();
  await page.getByRole("button", { name: "Reverse connection", exact: true }).click();
  await waitSaved(page);
  const saved = await savedDiagram(page);
  expect(saved.body.edges.length).toBe(3);
});

test("changes the route when an obstacle lands on it and keeps the preview unsaved", async ({ page }) => {
  await replaceInitial(obstacleDiagram());
  await openEditor(page, "Obstacle route");
  const before = await visiblePath(page, "link").getAttribute("d");
  const puts: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "PUT") puts.push(request.url());
  });
  let duringPath: string | null = null;
  await dragNode(page, "obstacle", 0, 130, {
    beforeRelease: async () => {
      duringPath = await visiblePath(page, "link").getAttribute("d");
    },
  });
  const during = puts.length;
  expect(duringPath).toBe(before);
  await waitSaved(page);
  const after = await visiblePath(page, "link").getAttribute("d");
  expect(after).not.toBe(before);
  expect(during).toBe(0);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect.poll(() => visiblePath(page, "link").getAttribute("d")).toBe(before);
});
