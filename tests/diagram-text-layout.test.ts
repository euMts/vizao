import assert from "node:assert/strict";
import { test } from "node:test";
import { editDiagram, stripBlankText } from "@/modules/diagram/domain/commands";
import { createDiagram, createShape, diagramSchema, type DiagramEdge, type DiagramNode } from "@/modules/diagram/domain/schema";
import { createEditorStore } from "@/modules/diagram/editor/store";
import {
  isBlankText, reflowText, textBoxSize, type TextMeasure,
} from "@/modules/diagram/geometry/text-layout";

const widthOf = (text: string) => text.length * 10;
const measure: TextMeasure = (label, size, width) => textBoxSize(label, size, width, widthOf);

test("blank text is empty, whitespace, or line breaks only", () => {
  for (const label of ["", " ", "\t", "\n", " \n\t "]) assert.equal(isBlankText(label), true);
  assert.equal(isBlankText(" a "), false);
});

test("text measurement wraps at the current width and grows with explicit lines", () => {
  const open = textBoxSize("abcd", 10, undefined, widthOf);
  assert.deepEqual(open, { width: 40, height: 12 });
  const wrapped = textBoxSize("abcd", 10, 20, widthOf);
  assert.deepEqual(wrapped, { width: 20, height: 24 });
  const lines = textBoxSize("ab\ncd", 10, undefined, widthOf);
  assert.deepEqual(lines, { width: 20, height: 24 });
  const blank = textBoxSize("", 10, undefined, widthOf);
  assert.deepEqual(blank, { width: 5, height: 12 });
});

test("auto text grows from its content and a manual axis keeps the edge the user set", () => {
  const text = createShape("text", "caption", { x: 40, y: 80 });
  assert.deepEqual(text.textLayout, { width: "auto", height: "auto" });
  assert.ok(text.size.width < 160 && text.size.height < 64);
  const store = createEditorStore(createDiagram("notes"), () => {});
  const { dispatch, undo, redo } = store.getState();
  dispatch({ type: "addNode", node: { ...text, data: { ...text.data, label: "Hello" } } });
  const grown = store.getState().diagram.nodes[0];
  assert.ok(grown.size.width > text.size.width);
  assert.equal(grown.position.x, text.position.x);
  assert.equal(grown.position.y, text.position.y);
  assert.equal(grown.style.fontSize, undefined);

  dispatch({ type: "resizeNode", id: text.id, size: { width: 30, height: grown.size.height }, position: grown.position });
  const narrowed = store.getState().diagram.nodes[0];
  assert.equal(narrowed.textLayout?.width, "manual");
  assert.equal(narrowed.textLayout?.height, "auto");
  assert.equal(narrowed.size.width, 30);
  assert.equal(narrowed.style.fontSize, undefined);
  dispatch({ type: "updateNode", id: text.id, label: "Hello hello hello", style: narrowed.style });
  const wrapped = store.getState().diagram.nodes[0];
  assert.equal(wrapped.size.width, 30);
  assert.ok(wrapped.size.height > narrowed.size.height);
  assert.equal(wrapped.textLayout?.width, "manual");

  const left = wrapped.position.x;
  dispatch({ type: "fitText", id: text.id, grip: { x: 1, y: 0 } });
  const wide = store.getState().diagram.nodes[0];
  assert.equal(wide.textLayout?.width, "auto");
  assert.ok(wide.size.width > 30);
  assert.equal(wide.position.x, left);
  assert.equal(wide.style.fontSize, undefined);

  const rectangle = createShape("rectangle", "card", { x: 0, y: 0 });
  dispatch({ type: "resizeNode", id: rectangle.id, size: { width: 40, height: 20 } });
  assert.equal(store.getState().diagram.nodes.some((node) => node.id === rectangle.id), false);
  const resized = editDiagram({ ...createDiagram("cards"), nodes: [rectangle], edges: [] }, {
    type: "resizeNode", id: rectangle.id, size: { width: 40, height: 20 },
  });
  assert.equal(resized.ok && resized.diagram.nodes[0].textLayout, undefined);

  undo();
  assert.equal(store.getState().diagram.nodes[0].size.width, 30);
  redo();
  assert.equal(store.getState().diagram.nodes[0].textLayout?.width, "auto");
});

test("double-click fit keeps the opposite edge and can fit each axis alone", () => {
  const node: DiagramNode = {
    ...createShape("text", "caption", { x: 0, y: 0 }),
    position: { x: 100, y: 50 },
    size: { width: 20, height: 40 },
    style: { fontSize: 10 },
    textLayout: { width: "manual", height: "manual" },
    data: { label: "abcd", metadata: {} },
  };
  const right = reflowText({ ...node, textLayout: { width: "auto", height: "manual" } }, { x: -1 }, measure);
  assert.equal(right.position.x, 100);
  assert.equal(right.size.width, 40);
  assert.equal(right.size.height, 40);
  const left = reflowText({ ...node, textLayout: { width: "auto", height: "manual" } }, { x: 1 }, measure);
  assert.equal(left.position.x, 80);
  assert.equal(left.position.y, 50);
  const bottom = reflowText({ ...node, textLayout: { width: "manual", height: "auto" } }, { y: -1 }, measure);
  assert.equal(bottom.position.y, 50);
  assert.equal(bottom.size.width, 20);
  assert.equal(bottom.size.height, 24);
  const top = reflowText({ ...node, textLayout: { width: "manual", height: "auto" } }, { y: 1 }, measure);
  assert.equal(top.position.y, 66);
  assert.equal(top.size.height, 24);
  const corner = reflowText({ ...node, textLayout: { width: "auto", height: "auto" } }, { x: -1, y: -1 }, measure);
  assert.deepEqual(corner.position, { x: 100, y: 50 });
  assert.deepEqual(corner.size, { width: 40, height: 12 });
});

test("discarding a blank new text leaves undo and redo untouched", () => {
  const store = createEditorStore(createDiagram("notes"), () => {});
  const { dispatch } = store.getState();
  dispatch({ type: "addNode", node: createShape("rectangle", "card", { x: 0, y: 0 }) });
  store.getState().undo();
  assert.equal(store.getState().canRedo, true);
  const baseline = store.getState().diagram;
  const text = createShape("text", "caption", { x: 10, y: 10 });
  const { beginTextEdit, draftText, finishTextEdit } = store.getState();
  beginTextEdit(text, true);
  store.getState().selectOnly([text.id]);
  store.getState().select([{ id: text.id, selected: true }]);
  draftText(text.id, " \n\t");
  assert.equal(store.getState().textEdit?.draft.data.label, " \n\t");
  assert.equal(store.getState().diagram, baseline);
  finishTextEdit(text.id, " \n\t", "commit");
  assert.equal(store.getState().diagram.nodes.length, 0);
  assert.equal(store.getState().canUndo, false);
  assert.equal(store.getState().canRedo, true);
  assert.equal(store.getState().selection.size, 0);
  store.getState().redo();
  assert.equal(store.getState().diagram.nodes[0].type, "rectangle");
});

test("cancelling an existing text restores it and clearing it removes its connections reversibly", () => {
  const text = { ...createShape("text", "caption", { x: 0, y: 0 }), data: { label: "Keep", metadata: {} } };
  const card = createShape("rectangle", "card", { x: 240, y: 0 });
  const edge: DiagramEdge = {
    id: "wire",
    source: { kind: "attached", nodeId: text.id, portId: "right" },
    target: { kind: "attached", nodeId: card.id, portId: "left" },
    route: { mode: "auto", kind: "straight" },
    style: {},
  };
  const store = createEditorStore(createDiagram("notes"), () => {});
  const { dispatch, undo, redo } = store.getState();
  dispatch({ type: "addElements", nodes: [text, card], edges: [edge] });
  const { beginTextEdit, draftText, finishTextEdit } = store.getState();
  beginTextEdit(text, false);
  draftText(text.id, "Changed");
  assert.equal(store.getState().textEdit?.draft.data.label, "Changed");
  finishTextEdit(text.id, "Changed", "cancel");
  assert.equal(store.getState().diagram.nodes[0].data.label, "Keep");
  assert.equal(store.getState().diagram.edges.length, 1);

  beginTextEdit(text, false);
  draftText(text.id, "   ");
  assert.equal(store.getState().diagram.edges.length, 1);
  finishTextEdit(text.id, "   ", "commit");
  assert.deepEqual(store.getState().diagram.nodes.map(({ id }) => id), [card.id]);
  assert.equal(store.getState().diagram.edges.length, 0);
  undo();
  assert.equal(store.getState().diagram.nodes.find(({ id }) => id === text.id)?.data.label, "Keep");
  assert.equal(store.getState().diagram.edges.length, 1);
  redo();
  assert.equal(store.getState().diagram.edges.length, 0);
});

test("a committed text is one history entry and blank text is not stored", () => {
  const seen: string[][] = [];
  const store = createEditorStore(createDiagram("notes"), (diagram) => {
    seen.push(diagram.nodes.map((node) => node.data.label));
  }, measure);
  const text = createShape("text", "caption", { x: 4, y: 6 });
  const { beginTextEdit, draftText, finishTextEdit, undo, redo, dispatch } = store.getState();
  beginTextEdit(text, true);
  draftText(text.id, "One");
  draftText(text.id, "One\nTwo");
  const draft = store.getState().textEdit?.draft;
  assert.equal(store.getState().canUndo, false);
  assert.deepEqual(seen, []);
  finishTextEdit(text.id, "One\nTwo", "commit");
  assert.deepEqual(seen, [["One\nTwo"]]);
  assert.deepEqual(store.getState().diagram.nodes[0], draft);
  assert.equal(store.getState().canUndo, true);
  undo();
  assert.equal(store.getState().diagram.nodes.length, 0);
  redo();
  const parsed = diagramSchema.parse(JSON.parse(JSON.stringify(store.getState().diagram)));
  assert.deepEqual(parsed.nodes[0], draft);

  beginTextEdit(parsed.nodes[0], false);
  draftText(text.id, "");
  dispatch({ type: "rename", name: "Changed while editing" });
  assert.deepEqual(seen.at(-1), ["One\nTwo"]);
  finishTextEdit(text.id, "", "cancel");
  assert.equal(store.getState().diagram.name, "Changed while editing");
  const before = store.getState().diagram;
  beginTextEdit(store.getState().diagram.nodes[0], false);
  finishTextEdit(text.id, "One\nTwo", "commit");
  assert.equal(store.getState().diagram, before);
  const fresh = createShape("text", "fresh", { x: 8, y: 8 });
  beginTextEdit(fresh, true);
  draftText(fresh.id, "Kept");
  finishTextEdit(fresh.id, "Kept", "cancel");
  assert.equal(store.getState().diagram.nodes.some((node) => node.data.label === "Kept"), true);
  const card = createShape("rectangle", "card", { x: 0, y: 0 });
  const blank = createShape("text", "empty", { x: 20, y: 20 });
  const attached: DiagramEdge = {
    id: "attached",
    source: { kind: "attached", nodeId: blank.id, portId: "right" },
    target: { kind: "attached", nodeId: card.id, portId: "left" },
    route: { mode: "auto", kind: "straight" },
    style: {},
  };
  const stored = stripBlankText({ ...createDiagram("draft"), nodes: [card, blank], edges: [attached] });
  assert.deepEqual(stored.nodes.map(({ id }) => id), [card.id]);
  assert.equal(stored.edges.length, 0);
  assert.equal(diagramSchema.safeParse({
    ...createDiagram("bad"), nodes: [{ ...card, textLayout: { width: "auto", height: "auto" } }], edges: [],
  }).success, false);
  assert.equal(diagramSchema.safeParse({ ...createDiagram("old"), nodes: [{ ...text, textLayout: undefined }], edges: [] }).success, true);
});
