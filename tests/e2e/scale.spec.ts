import { expect, test } from "@playwright/test";
import { addToSelection, dragLocator, dragNode, nodeBox, nodeLocator, openEditor, positionOf, replaceInitial, savedDiagram, scaleDiagram, selectNode, waitSaved } from "./support";

for (const count of [50, 200, 500]) {
  test(`loads and drags a diagram of ${count} elements`, async ({ page }) => {
    test.setTimeout(180_000);
    const fixture = scaleDiagram(count);
    await replaceInitial(fixture.diagram);
    await page.addInitScript(() => {
      window.__longTasks = [];
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) window.__longTasks.push(Math.round(entry.duration));
      }).observe({ type: "longtask", buffered: true });
    });
    const started = Date.now();
    await openEditor(page, `Scale ${count}`);
    const loadMs = Date.now() - started;
    await expect(page.locator(`.react-flow__node[data-id="${fixture.movingId}"]`)).toBeVisible();
    await page.evaluate(() => { window.__longTasks = []; });
    const before = await nodeBox(page, fixture.movingId);
    await dragNode(page, fixture.movingId, 48, -20, { steps: 12 });
    const after = await nodeBox(page, fixture.movingId);
    expect(Math.hypot(after.x - before.x, after.y - before.y)).toBeGreaterThan(20);
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    await expect.poll(async () => Math.round((await nodeBox(page, fixture.movingId)).x)).toBe(Math.round(before.x));
    await waitSaved(page);

    const partnerId = `n${Math.floor(count / 2) - 1}`;
    await selectNode(page, fixture.movingId);
    const widthBefore = (await savedDiagram(page)).body.nodes.find((node) => node.id === fixture.movingId)?.size.width ?? 0;
    await dragLocator(page, page.getByRole("button", { name: "Resize right", exact: true }), 48, 0);
    await waitSaved(page);
    const widthAfter = (await savedDiagram(page)).body.nodes.find((node) => node.id === fixture.movingId)?.size.width ?? 0;
    expect(widthAfter).toBeGreaterThan(widthBefore);
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    await expect.poll(async () => (await savedDiagram(page)).body.nodes.find((node) => node.id === fixture.movingId)?.size.width).toBe(widthBefore);

    const partnerBefore = positionOf((await savedDiagram(page)).body, partnerId);
    const movingBefore = positionOf((await savedDiagram(page)).body, fixture.movingId);
    await selectNode(page, fixture.movingId);
    await addToSelection(page, partnerId);
    await page.locator(".diagram-canvas").focus();
    await page.keyboard.press("Meta+g");
    await dragNode(page, fixture.movingId, 36, 24);
    await waitSaved(page);
    const movedPartner = positionOf((await savedDiagram(page)).body, partnerId);
    expect(Math.hypot(movedPartner.x - partnerBefore.x, movedPartner.y - partnerBefore.y)).toBeGreaterThan(10);
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    await expect.poll(async () => positionOf((await savedDiagram(page)).body, partnerId)).toEqual(partnerBefore);
    await expect.poll(async () => positionOf((await savedDiagram(page)).body, fixture.movingId)).toEqual(movingBefore);

    const view = () => page.locator(".react-flow__viewport").evaluate((element) => getComputedStyle(element).transform);
    const beforeFit = await view();
    await page.locator(".react-flow__controls-fitview").click();
    await expect.poll(view).not.toBe(beforeFit);
    const fitted = await view();
    const pane = await page.locator(".react-flow__pane").boundingBox();
    if (!pane) throw new Error("Missing pane.");
    await page.mouse.move(pane.x + pane.width - 80, pane.y + 80);
    await page.mouse.down({ button: "right" });
    await page.mouse.move(pane.x + pane.width - 150, pane.y + 130, { steps: 6 });
    await page.mouse.up({ button: "right" });
    await expect.poll(view).not.toBe(fitted);
    const panned = await view();
    await page.locator(".react-flow__controls-zoomin").click();
    await expect.poll(view).not.toBe(panned);

    await expect(page.getByRole("heading", { name: "Geometry" })).toBeVisible();
    await expect(page.getByLabel("Clearance (canvas units)")).toBeVisible();
    await expect(page.locator(".diagram-inspector").locator(".diagram-diagnostics, .diagram-geometry-ok")).toBeVisible();
    const saved = await savedDiagram(page);
    expect(saved.body.nodes).toHaveLength(count);
    expect(saved.body.edges.length).toBeGreaterThan(0);
    expect(saved.body.nodes.map((node) => node.parentId ?? "")).toEqual(fixture.diagram.nodes.map((node) => node.parentId ?? ""));
    await expect(nodeLocator(page, fixture.movingId)).toBeAttached();
    const tasks = await page.evaluate(() => window.__longTasks);
    test.info().annotations.push(
      { type: "load-ms", description: String(loadMs) },
      { type: "drag-long-tasks", description: tasks.join(", ") || "none" },
    );
  });
}

declare global {
  interface Window {
    __longTasks: number[];
  }
}
