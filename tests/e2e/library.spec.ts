import { expect, test } from "@playwright/test";
import { emptyDiagram, openEditor, replaceInitial, waitSaved } from "./support";

test("searches by tag and alias and remembers recent placements in order", async ({ page }) => {
  await replaceInitial(emptyDiagram());
  await page.addInitScript(() => {
    if (sessionStorage.getItem("vizao.e2eRecentsCleared")) return;
    localStorage.removeItem("vizao.recentShapes");
    sessionStorage.setItem("vizao.e2eRecentsCleared", "1");
  });
  await openEditor(page, "Empty diagram");
  await page.getByRole("button", { name: "Shapes", exact: true }).click();
  const quick = page.getByRole("dialog", { name: "Quick shapes" });
  await quick.getByRole("searchbox", { name: "Search shapes" }).fill("relational database");
  await expect(quick.getByRole("button", { name: "PostgreSQL", exact: true })).toBeVisible();
  await quick.getByRole("searchbox", { name: "Search shapes" }).fill("Postgres");
  await quick.getByRole("button", { name: "PostgreSQL", exact: true }).click();
  await page.mouse.click(480, 280);
  await waitSaved(page);

  await page.getByRole("button", { name: "Shapes", exact: true }).click();
  await quick.getByRole("searchbox", { name: "Search shapes" }).fill("virtual private cloud");
  await expect(quick.getByRole("button", { name: "VPC", exact: true })).toBeVisible();
  await quick.getByRole("searchbox", { name: "Search shapes" }).fill("");
  const recent = quick.locator("h3", { hasText: "Recently used" }).locator("xpath=following-sibling::div[1]");
  await expect(recent.getByRole("button").first()).toHaveAccessibleName("PostgreSQL");

  await quick.getByRole("button", { name: "Rectangle", exact: true }).click();
  await page.mouse.click(760, 280);
  await waitSaved(page);
  await page.getByRole("button", { name: "Shapes", exact: true }).click();
  const updated = quick.locator("h3", { hasText: "Recently used" }).locator("xpath=following-sibling::div[1]");
  await expect(updated.getByRole("button").nth(0)).toHaveAccessibleName("Rectangle");
  await expect(updated.getByRole("button").nth(1)).toHaveAccessibleName("PostgreSQL");

  await page.reload({ waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "Empty diagram", exact: true }).waitFor();
  await page.getByRole("button", { name: "Shapes", exact: true }).click();
  const restored = page.getByRole("dialog", { name: "Quick shapes" }).locator("h3", { hasText: "Recently used" }).locator("xpath=following-sibling::div[1]");
  await expect(restored.getByRole("button").nth(0)).toHaveAccessibleName("Rectangle");
  await expect(restored.getByRole("button").nth(1)).toHaveAccessibleName("PostgreSQL");
});
