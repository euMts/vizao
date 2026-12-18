import { expect, test } from "@playwright/test";
import { createShape, type DiagramNode } from "../../modules/diagram/domain/schema";
import { buildDiagram, dragNode, nodeBox, openEditor, replaceInitial, savedDiagram, selectNode, studioDiagram, waitSaved } from "./support";

function labeled(id: string, type: DiagramNode["type"], position: { x: number; y: number }, label: string, extra: Partial<DiagramNode> = {}) {
  const node = createShape(type, id, position);
  node.data = { ...node.data, label };
  return { ...node, ...extra };
}

test("places a perimeter endpoint and snaps a later drop to the port", async ({ page }) => {
  await replaceInitial(studioDiagram());
  await openEditor(page, "Studio");
  await selectNode(page, "source");
  const port = page.getByRole("button", { name: "Source right port", exact: true });
  const portBox = await port.boundingBox();
  const target = await nodeBox(page, "target");
  if (!portBox) throw new Error("Missing source port.");
  await page.mouse.move(portBox.x + portBox.width / 2, portBox.y + portBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(target.x + 24, target.y + 2, { steps: 10 });
  await page.mouse.up();
  await waitSaved(page);
  const perimeter = (await savedDiagram(page)).body.edges.find((edge) => edge.id !== "link");
  expect(perimeter?.target.side).toBe("top");
  expect(perimeter?.target.portId).toBeUndefined();

  await selectNode(page, "source");
  const again = await port.boundingBox();
  if (!again) throw new Error("Missing source port.");
  await page.mouse.move(again.x + again.width / 2, again.y + again.height / 2);
  await page.mouse.down();
  await page.mouse.move(target.x - 6, target.y + target.height / 2, { steps: 10 });
  await expect(page.locator(".diagram-snap-anchor")).toBeVisible();
  await page.mouse.up();
  await waitSaved(page);
  const snapped = (await savedDiagram(page)).body.edges.filter((edge) => edge.id !== "link").at(-1);
  expect(snapped?.target.portId).toBe("left");
  expect(snapped?.target.nodeId).toBe("target");
});

test("reconnects the origin of a connection", async ({ page }) => {
  await replaceInitial(studioDiagram());
  await openEditor(page, "Studio");
  const line = page.locator(".react-flow__edge[data-id='link'] path.react-flow__edge-path");
  const box = await line.boundingBox();
  if (!box) throw new Error("Missing connection.");
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  const origin = page.getByRole("button", { name: "Move connection origin", exact: true });
  const originBox = await origin.boundingBox();
  const obstacle = await nodeBox(page, "obstacle");
  if (!originBox) throw new Error("Missing origin control.");
  await page.mouse.move(originBox.x + originBox.width / 2, originBox.y + originBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(obstacle.x + obstacle.width / 2, obstacle.y + obstacle.height - 2, { steps: 10 });
  await page.mouse.up();
  await waitSaved(page);
  const saved = await savedDiagram(page);
  expect(saved.body.edges.find((edge) => edge.id === "link")?.source.nodeId).toBe("obstacle");
  expect(saved.body.edges.find((edge) => edge.id === "link")?.target.nodeId).toBe("target");
});

test("adds, edits, and removes a manual waypoint", async ({ page }) => {
  await replaceInitial(studioDiagram());
  await openEditor(page, "Studio");
  const line = page.locator(".react-flow__edge[data-id='link'] path.react-flow__edge-path");
  const box = await line.boundingBox();
  if (!box) throw new Error("Missing connection.");
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await page.getByRole("button", { name: "Route", exact: true }).click();
  await page.getByRole("dialog", { name: "Route" }).locator("select").selectOption("manual");
  await page.getByRole("button", { name: "Add waypoint", exact: true }).click();
  await waitSaved(page);
  const added = (await savedDiagram(page)).body.edges.find((edge) => edge.id === "link");
  expect(added?.route.mode).toBe("manual");
  expect(added?.route.waypoints?.length).toBeGreaterThan(1);

  const x = page.getByRole("spinbutton", { name: "X" }).first();
  await x.fill("410");
  await x.blur();
  await waitSaved(page);
  expect((await savedDiagram(page)).body.edges.find((edge) => edge.id === "link")?.route.waypoints?.[0]?.x).toBe(410);

  await page.getByRole("button", { name: "Remove", exact: true }).first().click();
  await waitSaved(page);
  const removed = (await savedDiagram(page)).body.edges.find((edge) => edge.id === "link");
  expect(removed?.route.waypoints?.length).toBe((added?.route.waypoints?.length ?? 1) - 1);
  await page.getByRole("button", { name: "Reset route", exact: true }).click();
  await waitSaved(page);
  expect((await savedDiagram(page)).body.edges.find((edge) => edge.id === "link")?.route.mode).toBe("auto");
});

test("connects text, technology, and elements inside and outside a container", async ({ page }) => {
  const note = labeled("note", "text", { x: 80, y: 80 }, "Note");
  const database = labeled("db", "technology.postgresql", { x: 360, y: 80 }, "Database");
  const vpc = labeled("vpc", "container.vpc", { x: 80, y: 280 }, "VPC");
  const inside = labeled("inside", "rectangle", { x: 160, y: 420 }, "Inside", { parentId: "vpc" });
  const sibling = labeled("sibling", "rectangle", { x: 360, y: 420 }, "Sibling", { parentId: "vpc" });
  const outside = labeled("outside", "rectangle", { x: 680, y: 360 }, "Outside");
  await replaceInitial(buildDiagram("Linked", [note, database, vpc, inside, sibling, outside]));
  await openEditor(page, "Linked");

  async function connect(id: string, label: string, to: { x: number; y: number }) {
    await selectNode(page, id);
    const handle = page.getByRole("button", { name: `${label} right port`, exact: true });
    const handleBox = await handle.boundingBox();
    if (!handleBox) throw new Error(`Missing ${label} port.`);
    await page.mouse.move(handleBox.x + handleBox.width / 2, handleBox.y + handleBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 10 });
    await page.mouse.up();
  }

  const databaseBox = await nodeBox(page, "db");
  await connect("note", "Note", { x: databaseBox.x + 8, y: databaseBox.y + databaseBox.height / 2 });
  const insideBox = await nodeBox(page, "inside");
  await connect("db", "Database", { x: insideBox.x + 8, y: insideBox.y + insideBox.height / 2 });
  const siblingBox = await nodeBox(page, "sibling");
  await connect("inside", "Inside", { x: siblingBox.x + 8, y: siblingBox.y + siblingBox.height / 2 });
  const outsideBox = await nodeBox(page, "outside");
  await connect("sibling", "Sibling", { x: outsideBox.x + 8, y: outsideBox.y + outsideBox.height / 2 });
  const frame = await nodeBox(page, "vpc");
  await connect("outside", "Outside", { x: frame.x + frame.width - 6, y: frame.y + 30 });
  await waitSaved(page);

  const edges = (await savedDiagram(page)).body.edges;
  expect(edges).toHaveLength(5);
  expect(edges.map((edge) => [edge.source.nodeId, edge.target.nodeId])).toEqual([
    ["note", "db"],
    ["db", "inside"],
    ["inside", "sibling"],
    ["sibling", "outside"],
    ["outside", "vpc"],
  ]);
  expect(edges[4]?.target.nodeId).toBe("vpc");
  expect(edges[4]?.target.portId).toBeUndefined();
  expect(edges[4]?.target.side).toBe("right");
});

test("renders the available curved arc immediately and recomputes it after moving the blocker", async ({ page }) => {
  const source = labeled("curve-source", "rectangle", { x: 40, y: 120 }, "Curve source");
  const target = labeled("curve-target", "rectangle", { x: 600, y: 120 }, "Curve target");
  const blocker = labeled("curve-blocker", "rectangle", { x: 300, y: 180 }, "Curve blocker");
  await replaceInitial(buildDiagram("Curved route", [source, target, blocker], [{
    id: "curve",
    source: { kind: "attached", nodeId: source.id, portId: "right" },
    target: { kind: "attached", nodeId: target.id, portId: "left" },
    route: { mode: "auto", kind: "curved" }, avoidObstacles: true, style: {},
  }]));
  await openEditor(page, "Curved route");
  const line = page.locator(".react-flow__edge[data-id='curve'] .react-flow__edge-path");
  const isCurved = /(?: L [^L]+){3}/;
  await expect(line).toHaveAttribute("d", isCurved);
  const before = await line.getAttribute("d");
  await dragNode(page, blocker.id, 0, 220);
  await expect(line).not.toHaveAttribute("d", before!);
  await expect(line).toHaveAttribute("d", isCurved);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(line).toHaveAttribute("d", before!);
  await page.getByRole("button", { name: "Redo", exact: true }).click();
  await waitSaved(page);
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(line).toHaveAttribute("d", isCurved);
  expect((await savedDiagram(page)).body.edges[0]?.route.kind).toBe("curved");
});
