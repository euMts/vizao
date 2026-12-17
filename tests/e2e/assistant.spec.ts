import { expect, test } from "@playwright/test";
import { createShape } from "../../modules/diagram/domain/schema";
import { buildDiagram, diagramId, openEditor, replaceInitial, waitSaved } from "./support";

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
  await page.getByRole("button", { name: "Assistant", exact: true }).click();
  await expect(page.getByRole("complementary", { name: "Assistant" }).getByText("This diagram has 2 cards.")).toBeVisible();
  await expect(page.getByText("Redis", { exact: true })).toHaveCount(1);

  const reopened = page.getByRole("complementary", { name: "Assistant" });
  await reopened.getByRole("textbox", { name: "Message the assistant" }).fill("pause for a moment");
  await reopened.getByRole("button", { name: "Send" }).click();
  await reopened.getByRole("button", { name: "Stop" }).click();
  await expect(reopened.getByText("Stopped before the diagram changed.")).toBeVisible();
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
