type ShortcutTarget = {
  closest(selector: string): unknown;
};

/** Panels and popovers that own their keys before the canvas sees them. */
export const canvasPanelSelector = ".diagram-layers-panel, .diagram-tool-popover, .diagram-ai-panel";

/** Fields and dialogs whose keys must not edit the diagram. */
export const canvasFieldSelector = "input, textarea, select, [contenteditable], [role='dialog'], .diagram-contextual-toolbar";

/** Focused controls keep Delete, Backspace, and arrow keys. */
export const canvasControlSelector = "button, a";

/**
 * Canvas shortcuts apply on the diagram surface.
 * They stay inactive in panels, popovers, fields, and focused controls.
 */
export function acceptsCanvasShortcut(target: ShortcutTarget, insideCanvas: boolean) {
  if (target.closest(`${canvasPanelSelector}, ${canvasFieldSelector}`)) return false;
  if (!insideCanvas) return false;
  if (target.closest(canvasControlSelector)) return false;
  return true;
}
