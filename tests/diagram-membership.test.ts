import assert from "node:assert/strict";
import test from "node:test";
import { contentsBlockedIds, isEffectivelyHidden, isEffectivelyLocked, moveBlockedByLockedDescendant } from "@/modules/diagram/domain/membership";
import { createDiagram, createRectangle, createShape, type DiagramNode } from "@/modules/diagram/domain/schema";
import { createEditorStore } from "@/modules/diagram/editor/store";

function rectangle(id: string, position: { x: number; y: number }, extra: Partial<DiagramNode> = {}): DiagramNode {
  return { ...createRectangle(id, position), ...extra };
}

test("lock and visibility follow ancestors and group members", () => {
  const parent: DiagramNode = { ...createShape("container.vpc", "parent", { x: 0, y: 0 }), locked: true };
  const child = rectangle("child", { x: 40, y: 80 }, { parentId: "parent" });
  const visible = rectangle("visible", { x: 0, y: 0 }, { groupId: "pair" });
  const concealed = rectangle("concealed", { x: 80, y: 0 }, { groupId: "pair", hidden: true });
  const nodes: DiagramNode[] = [parent, child, visible, concealed];
  assert.equal(isEffectivelyLocked(nodes, "child"), true);
  assert.equal(isEffectivelyLocked(nodes, "parent"), true);
  assert.equal(isEffectivelyLocked(nodes, "visible"), false);
  assert.equal(isEffectivelyHidden(nodes, "visible"), true);
  assert.equal(isEffectivelyHidden(nodes, "concealed"), true);
  assert.equal(isEffectivelyHidden(nodes, "child"), false);

  const free = [rectangle("free", { x: 0, y: 0 })];
  assert.equal(isEffectivelyLocked(free, "free"), false);
  assert.equal(isEffectivelyLocked(nodes, "child"), true);
  assert.equal(isEffectivelyHidden(nodes, "missing"), false);
});

test("moving a container is blocked by a locked descendant, while the locked card itself is not", () => {
  const container = createShape("container.vpc", "container", { x: 0, y: 0 });
  const inner = rectangle("inner", { x: 40, y: 80 }, { parentId: "container", locked: true });
  const nodes: DiagramNode[] = [container, inner];
  assert.equal(moveBlockedByLockedDescendant(nodes, ["container"]), true);
  assert.equal(moveBlockedByLockedDescendant(nodes, ["inner"]), false);
});

test("the blocked-contents set matches a per-card move check", () => {
  const diagrams: DiagramNode[][] = [
    [createShape("container.vpc", "container", { x: 0, y: 0 }), rectangle("inner", { x: 40, y: 80 }, { parentId: "container", locked: true })],
    [rectangle("a", { x: 0, y: 0 }, { groupId: "pair", locked: true }), rectangle("b", { x: 80, y: 0 }, { groupId: "pair" })],
    [
      rectangle("locked-parent", { x: 0, y: 0 }, { locked: true }),
      rectangle("child", { x: 20, y: 40 }, { parentId: "locked-parent", groupId: "pair" }),
      rectangle("sibling", { x: 200, y: 0 }, { groupId: "pair" }),
    ],
    [
      createShape("container.vpc", "outer", { x: 0, y: 0 }),
      { ...createShape("container.vpc", "inner", { x: 40, y: 80 }), parentId: "outer" },
      rectangle("leaf", { x: 60, y: 140 }, { parentId: "inner", locked: true }),
      rectangle("free", { x: 400, y: 0 }),
    ],
  ];
  for (const nodes of diagrams) {
    const blocked = contentsBlockedIds(nodes);
    for (const node of nodes) {
      assert.equal(blocked.has(node.id), moveBlockedByLockedDescendant(nodes, [node.id]), node.id);
    }
  }
});

test("a batched move preview does not record history or notify autosave", () => {
  const diagram = { ...createDiagram("preview"), nodes: [rectangle("a", { x: 0, y: 0 }), rectangle("b", { x: 80, y: 0 })], edges: [] };
  let saves = 0;
  const store = createEditorStore(diagram, () => { saves += 1; });
  store.getState().previewNodes(new Map([
    ["a", { position: { x: 12, y: 4 } }],
    ["b", { position: { x: 92, y: 4 } }],
  ]));
  assert.equal(saves, 0);
  assert.equal(store.getState().canUndo, false);
  assert.deepEqual(store.getState().preview.get("a")?.position, { x: 12, y: 4 });
  store.getState().previewNodes(new Map([["a", null], ["b", null]]));
  assert.equal(store.getState().preview.size, 0);
  assert.equal(store.getState().diagram.nodes[0].position.x, 0);
});
