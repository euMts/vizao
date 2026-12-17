import { expect, test } from "@playwright/test";
import { createRectangle } from "../../modules/diagram/domain/schema";
import {
  buildDiagram, clearOwnedDiagrams, diagramId, insertOwned, openEditor, replaceInitial, studioDiagram, waitSaved, dragNode,
} from "./support";

test("shows an empty dashboard and reports a failed create", async ({ page }) => {
  await clearOwnedDiagrams();
  await page.goto("/app", { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { name: "No diagrams yet" })).toBeVisible();
  await expect(page.getByText("Local development")).toBeVisible();
  await page.route(/\/api\/diagrams$/, async (route) => {
    if (route.request().method() === "POST") await route.abort("failed");
    else await route.continue();
  });
  await page.getByRole("button", { name: "New diagram", exact: true }).click();
  await expect(page.locator(".dashboard-error")).toHaveText("Could not create the diagram.");
  await expect(page).toHaveURL(/\/app$/);
});

test("searches, sorts, and opens a saved diagram", async ({ page }) => {
  await clearOwnedDiagrams();
  const viewport = { x: 0, y: 0, zoom: 1 };
  await insertOwned(buildDiagram("Alpha", [], [], viewport, "e2e-alpha"), "local-development", "e2e-alpha", new Date("2024-01-01T00:00:00.000Z"));
  await insertOwned(buildDiagram("Zebra", [], [], viewport, "e2e-zebra"), "local-development", "e2e-zebra", new Date("2024-06-01T00:00:00.000Z"));
  await page.goto("/app", { waitUntil: "load" });
  await expect(page.locator(".dashboard-card h2")).toHaveText(["Zebra", "Alpha"]);
  const sort = page.getByLabel("Sort diagrams");
  await page.waitForFunction(() => {
    const select = document.querySelector('select[aria-label="Sort diagrams"]');
    return !!select && Object.keys(select).some((key) => key.startsWith("__reactProps"));
  });
  await sort.selectOption("name");
  await expect(page.locator(".dashboard-card h2")).toHaveText(["Alpha", "Zebra"]);
  await page.getByLabel("Search diagrams").fill("alp");
  await expect(page.locator(".dashboard-card")).toHaveCount(1);
  await page.getByRole("link", { name: "Open Alpha", exact: true }).click();
  await expect(page).toHaveURL(/\/app\/diagrams\/e2e-alpha$/);
  await expect(page.getByRole("button", { name: "Alpha", exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Back to diagrams", exact: true }).click();
  await expect(page).toHaveURL(/\/app$/);
  await expect(page.getByRole("heading", { name: "Alpha", exact: true })).toBeVisible();
});

test("creates, renames, duplicates, and deletes diagrams", async ({ page }) => {
  await replaceInitial(studioDiagram());
  await page.goto("/app", { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { name: "Studio", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "New diagram", exact: true }).click();
  await expect(page).toHaveURL(/\/app\/diagrams\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("button", { name: "Untitled diagram", exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Back to diagrams", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Untitled diagram", exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Actions for Studio", exact: true }).click();
  await page.getByRole("menuitem", { name: "Rename", exact: true }).click();
  const rename = page.getByRole("textbox", { name: "Rename Studio", exact: true });
  await rename.fill("Studio renamed");
  await rename.press("Enter");
  await expect(page.getByRole("heading", { name: "Studio renamed", exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Actions for Studio renamed", exact: true }).click();
  await page.getByRole("menuitem", { name: "Duplicate", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Copy of Studio renamed", exact: true })).toBeVisible();
  const compared = await page.evaluate(async () => {
    const list = await fetch("/api/diagrams").then((response) => response.json()) as { diagrams: { id: string; name: string }[] };
    const copy = list.diagrams.find((item) => item.name === "Copy of Studio renamed");
    const original = list.diagrams.find((item) => item.name === "Studio renamed");
    if (!copy || !original) return null;
    const copyDoc = await fetch(`/api/diagrams/${copy.id}`).then((response) => response.json()) as {
      id: string; revision: number; nodes: { id: string }[]; edges: { id: string }[]; viewport: { zoom: number };
    };
    const originalDoc = await fetch(`/api/diagrams/${original.id}`).then((response) => response.json()) as typeof copyDoc;
    return { copyDoc, originalDoc };
  });
  expect(compared).not.toBeNull();
  expect(compared?.copyDoc.id).not.toBe(compared?.originalDoc.id);
  expect(compared?.copyDoc.revision).toBe(0);
  expect(compared?.copyDoc.nodes.map((node) => node.id)).toEqual(compared?.originalDoc.nodes.map((node) => node.id));
  expect(compared?.copyDoc.edges.map((edge) => edge.id)).toEqual(compared?.originalDoc.edges.map((edge) => edge.id));
  expect(compared?.copyDoc.viewport).toEqual(compared?.originalDoc.viewport);

  await page.getByRole("button", { name: "Actions for Copy of Studio renamed", exact: true }).click();
  await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
  await page.getByRole("dialog", { name: "Delete diagram" }).getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Copy of Studio renamed", exact: true })).toHaveCount(0);
  const removed = await page.evaluate(async () => {
    const list = await fetch("/api/diagrams").then((response) => response.json()) as { diagrams: { name: string }[] };
    const copy = list.diagrams.find((item) => item.name === "Copy of Studio renamed");
    return copy ? 200 : 404;
  });
  expect(removed).toBe(404);
});

test("hides another owner's diagram and keeps autosave on the open document", async ({ page }) => {
  await replaceInitial(studioDiagram());
  const note = createRectangle("note", { x: 40, y: 40 });
  note.data = { ...note.data, label: "Note" };
  await insertOwned(buildDiagram("Notes", [note], [], { x: 0, y: 0, zoom: 1 }, "e2e-notes"));
  await insertOwned(buildDiagram("Private", [], [], { x: 0, y: 0, zoom: 1 }, "e2e-foreign"), "e2e-other", "initial");
  await page.goto("/app", { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { name: "Studio", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Notes", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Private", exact: true })).toHaveCount(0);
  const access = await page.evaluate(async () => {
    const foreign = await fetch("/api/diagrams/e2e-foreign");
    const list = await fetch("/api/diagrams").then((response) => response.json()) as { diagrams: { id: string }[] };
    return { status: foreign.status, ids: list.diagrams.map((item) => item.id) };
  });
  expect(access.status).toBe(404);
  expect(access.ids).toContain(diagramId);
  expect(access.ids).toContain("e2e-notes");
  expect(access.ids).not.toContain("e2e-foreign");
  await page.goto("/app/diagrams/e2e-foreign", { waitUntil: "domcontentloaded" });
  await expect(page.getByText("This page could not be found.")).toBeVisible();
  await expect(page.locator(".diagram-save")).toHaveCount(0);

  await openEditor(page, "Studio");
  await dragNode(page, "source", 48, 12);
  await waitSaved(page);
  await page.goto("/app/diagrams/e2e-notes", { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("button", { name: "Notes", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Undo", exact: true })).toBeDisabled();
  await expect(page.locator(".react-flow__node.selected")).toHaveCount(0);
  const saved = await page.evaluate(async (studioId) => {
    const notes = await fetch("/api/diagrams/e2e-notes").then((response) => response.json()) as {
      revision: number; nodes: { id: string; position: { x: number; y: number } }[];
    };
    const studio = await fetch(`/api/diagrams/${studioId}`).then((response) => response.json()) as typeof notes;
    return { notes, studio };
  }, diagramId);
  expect(saved.notes.revision).toBe(0);
  expect(saved.notes.nodes[0]?.position).toEqual({ x: 40, y: 40 });
  expect(saved.studio.revision).toBe(1);
  expect(saved.studio.nodes.find((node) => node.id === "source")?.position.x).not.toBe(180);
});
