import assert from "node:assert/strict";
import test from "node:test";
import { acceptsCanvasShortcut } from "@/modules/diagram/editor/shortcut-scope";
import { inlineEditAction } from "@/modules/diagram/editor/inline-edit";

function target(hits: readonly string[]) {
  return {
    closest(selector: string) {
      const parts = selector.split(",").map((part) => part.trim());
      return hits.find((item) => parts.includes(item)) ?? null;
    },
  };
}

test("delete and other canvas shortcuts ignore panels, popovers, fields, and focused controls", () => {
  const blocked = [
    [".diagram-layers-panel", "button"],
    [".diagram-ai-panel", "textarea"],
    [".diagram-tool-popover", "button"],
    [".diagram-shape-library", "[role='dialog']"],
    [".diagram-contextual-toolbar", "button"],
    ["input"],
    ["textarea"],
    ["[contenteditable]"],
    ["button"],
    ["a"],
  ];
  for (const hits of blocked) {
    assert.equal(acceptsCanvasShortcut(target(hits), true), false, hits.join(" "));
  }
  assert.equal(acceptsCanvasShortcut(target([".outside"]), false), false);
  assert.equal(acceptsCanvasShortcut(target([".react-flow__node"]), true), true);
  assert.equal(acceptsCanvasShortcut(target([]), true), true);
});

test("escape cancels every label and enter confirms only a single-line label", () => {
  assert.equal(inlineEditAction("Escape", false), "cancel");
  assert.equal(inlineEditAction("Escape", true), "cancel");
  assert.equal(inlineEditAction("Enter", false), "commit");
  assert.equal(inlineEditAction("Enter", true), undefined);
  assert.equal(inlineEditAction("Delete", false), undefined);
});
