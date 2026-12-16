import { expect, test, type Page } from "@playwright/test";
import { diagramId, dragNode, openEditor, positionOf, replaceInitial, savedDiagram, studioDiagram, waitSaved } from "./support";

async function moveSource(page: Page, dx: number) {
  await dragNode(page, "source", dx, 12);
  await waitSaved(page);
}

test("reloads the saved card position", async ({ page }) => {
  await replaceInitial(studioDiagram());
  await openEditor(page, "Studio");
  await moveSource(page, 48);
  const before = await savedDiagram(page);
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.getByRole("button", { name: "Studio", exact: true })).toBeVisible();
  const after = await savedDiagram(page);
  expect(after.body.revision).toBe(before.body.revision);
  expect(positionOf(after.body, "source")).toEqual(positionOf(before.body, "source"));
});

test("rejects a stale save and does not replace a newer revision", async ({ browser }) => {
  await replaceInitial(studioDiagram());
  const first = await browser.newContext();
  const second = await browser.newContext();
  const tabA = await first.newPage();
  const tabB = await second.newPage();
  await openEditor(tabA, "Studio");
  await openEditor(tabB, "Studio");
  await moveSource(tabA, 40);
  const savedByA = positionOf((await savedDiagram(tabA)).body, "source");
  await dragNode(tabB, "target", 36, 0);
  await expect(tabB.locator(".diagram-save")).toHaveAttribute("data-status", "conflict");
  await expect(tabB.getByRole("status")).toContainText("A newer revision is saved");
  await moveSource(tabA, 30);
  const latest = positionOf((await savedDiagram(tabA)).body, "source");
  expect(latest).not.toEqual(savedByA);
  tabB.once("dialog", (dialog) => dialog.accept());
  await tabB.getByRole("button", { name: "Replace saved version", exact: true }).click();
  await expect(tabB.locator(".diagram-save")).toHaveAttribute("data-status", "conflict");
  const stored = await savedDiagram(tabA);
  expect(positionOf(stored.body, "source")).toEqual(latest);
  expect(positionOf(stored.body, "target")).toEqual({ x: 560, y: 180 });
  await first.close();
  await second.close();
});

test("retries a failed save after the network returns", async ({ page }) => {
  await replaceInitial(studioDiagram());
  await openEditor(page, "Studio");
  await page.route(`**/api/diagrams/${diagramId}`, async (route) => {
    if (route.request().method() === "PUT") await route.abort("failed");
    else await route.continue();
  });
  await dragNode(page, "source", 28, 0);
  await expect(page.locator(".diagram-save")).toHaveAttribute("data-status", "error");
  await expect(page.getByRole("button", { name: "Retry", exact: true })).toBeVisible();
  const local = await page.evaluate(async (id) => {
    const response = await fetch(`/api/diagrams/${id}`);
    const body = await response.json() as { nodes: { id: string; position: { x: number } }[] };
    return body.nodes.find((node) => node.id === "source")?.position.x;
  }, diagramId);
  expect(local).toBe(180);
  await page.unroute(`**/api/diagrams/${diagramId}`);
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await waitSaved(page);
  const saved = await savedDiagram(page);
  expect(saved.body.revision).toBe(1);
  expect(positionOf(saved.body, "source").x).not.toBe(180);
});
