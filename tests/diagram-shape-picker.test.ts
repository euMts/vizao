import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createDiagram, createShape } from "@/modules/diagram/domain/schema";
import { searchShapeLibrary, searchShapes } from "@/modules/diagram/domain/shapes";
import { QuickShapes, quickShapeKey } from "@/modules/diagram/editor/quick-shapes";
import { ShapeLibrary, quickShapes } from "@/modules/diagram/editor/shape-library";
import { commitShapePlacement } from "@/modules/diagram/editor/shape-placement";
import { createShapePreferences } from "@/modules/diagram/editor/shape-preferences";
import { createEditorStore } from "@/modules/diagram/editor/store";

function memoryStorage() {
  const values = new Map<string, string>();
  return {
    values,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
  };
}

test("quick shapes follow the eight registered positions", () => {
  assert.deepEqual(quickShapes, ["square", "circle", "triangle", "star", "rectangle", "diamond", "pentagon", "hexagon"]);
});

test("both shape pickers share metadata matches and rank exact names and aliases first", () => {
  assert.equal(searchShapes("  server  ")[0], "server");
  assert.equal(searchShapes("postgres")[0], "technology.postgresql");
  assert.equal(searchShapes("S3")[0], "aws.s3");
  for (const [query, id] of [
    ["object storage", "aws.s3"],
    ["distributed log", "technology.kafka"],
    ["k8s orchestration", "technology.kubernetes"],
    ["monitoring metrics", "technology.prometheus"],
    ["encrypted tunnel", "architecture.vpn"],
    ["Networking Content Delivery", "aws.route-53"],
    ["AWS security identity permissions", "aws.iam"],
  ]) {
    assert(searchShapes(query).includes(id as ReturnType<typeof searchShapes>[number]), query);
    const library = searchShapeLibrary(query).flatMap(({ groups }) => groups.flatMap(({ items }) => items));
    assert.deepEqual(new Set(searchShapes(query)), new Set(library));
  }
  assert.deepEqual(searchShapes("unavailable-f9f"), []);
  assert(!searchShapes("text").includes("text"));
});

test("keyboard options navigate from the search field and activate the highest ranked result", () => {
  assert.deepEqual(quickShapeKey("ArrowDown", -1, 3, true, 1), { focus: 0 });
  assert.deepEqual(quickShapeKey("ArrowUp", -1, 3, true, 1), { focus: 2 });
  assert.deepEqual(quickShapeKey("Enter", -1, 3, true, 1), { select: 0 });
  assert.deepEqual(quickShapeKey("ArrowDown", 0, 3, false, 1), { focus: 1 });
  assert.deepEqual(quickShapeKey("ArrowUp", 0, 3, false, 1), { focus: "search" });
  assert.deepEqual(quickShapeKey("ArrowDown", 1, 8, false, 4), { focus: 5 });
  assert.equal(quickShapeKey("ArrowLeft", -1, 3, true, 1), undefined);
  assert.equal(quickShapeKey("Backspace", 0, 3, false, 1), undefined);
  assert.equal(quickShapeKey("Tab", 0, 3, false, 1), undefined);
  assert.equal(quickShapeKey("Enter", -1, 0, true, 1), undefined);
  assert.deepEqual(quickShapeKey("Escape", -1, 0, true, 1), { dismiss: true });
});

test("successful placement updates local preferences outside undo history", () => {
  const storage = memoryStorage();
  const preferences = createShapePreferences(() => storage);
  const store = createEditorStore(createDiagram("picker"), () => {});
  const bucket = createShape("aws.s3", "bucket", { x: 20, y: 30 });
  const kafka = createShape("technology.kafka", "kafka", { x: 220, y: 30 });
  assert.deepEqual(preferences.getRecentShapes(), []);
  assert.equal(commitShapePlacement(store, bucket, preferences.recordPlacement), true);
  assert.equal(commitShapePlacement(store, kafka, preferences.recordPlacement), true);
  assert.equal(commitShapePlacement(store, bucket, preferences.recordPlacement), false);
  assert.deepEqual(preferences.getRecentShapes(), ["technology.kafka", "aws.s3"]);

  store.getState().undo();
  assert.deepEqual(store.getState().diagram.nodes, [bucket]);
  assert.deepEqual(createShapePreferences(() => storage).getRecentShapes(), ["technology.kafka", "aws.s3"]);
  store.getState().redo();
  assert.deepEqual(store.getState().diagram.nodes, [bucket, kafka]);
});

test("recent shapes persist at most four unique registered IDs and tolerate unavailable storage", () => {
  const storage = memoryStorage();
  const preferences = createShapePreferences(() => storage);
  for (const id of ["aws.s3", "circle", "technology.postgresql", "technology.rabbitmq", "architecture.api", "circle", "text"] as const) {
    preferences.recordPlacement(id);
  }
  const expected = ["circle", "architecture.api", "technology.rabbitmq", "technology.postgresql"];
  assert.deepEqual([...storage.values.values()], [JSON.stringify(expected)]);
  assert.deepEqual(createShapePreferences(() => storage).getRecentShapes(), expected);

  const [key] = storage.values.keys();
  storage.values.set(key, JSON.stringify(["future.service", "square", "square", "text", 17, "circle"]));
  assert.deepEqual(preferences.getRecentShapes(), ["square", "circle"]);
  storage.values.set(key, "{corrupt");
  assert.deepEqual(createShapePreferences(() => storage).getRecentShapes(), []);

  const offline = createShapePreferences(() => { throw new Error("Storage unavailable"); });
  offline.recordPlacement("aws.s3");
  assert.deepEqual(offline.getRecentShapes(), ["aws.s3"]);
});

test("the compact picker hides empty recents and the library renders a transferred query", () => {
  const compact = renderToStaticMarkup(createElement(QuickShapes, {
    id: "quick",
    getRecentShapes: () => [],
    onSelect: () => {},
    onMore: () => {},
    onDismiss: () => {},
  }));
  assert.match(compact, /Search shapes\.\.\./);
  assert.match(compact, /Basic shapes/);
  assert.doesNotMatch(compact, /Recently used/);
  const library = renderToStaticMarkup(createElement(ShapeLibrary, {
    initialSearch: "aws object storage",
    onSelect: () => {},
    onClose: () => {},
  }));
  assert.match(library, /value="aws object storage"/);
  assert.match(library, /aria-label="Amazon S3"/);
  assert.doesNotMatch(library, /aria-label="Amazon Lambda"|aria-label="Square"/);
});
