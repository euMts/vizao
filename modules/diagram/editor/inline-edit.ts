export type InlineEditAction = "cancel" | "commit";

/**
 * Escape restores the previous label. Enter confirms a single-line label and Shift+Enter
 * inserts a line break in it. Multiline text keeps Enter as a line break.
 */
export function inlineEditAction(key: string, multiline: boolean, shift = false): InlineEditAction | undefined {
  if (key === "Escape") return "cancel";
  if (key === "Enter" && !multiline && !shift) return "commit";
  return undefined;
}
