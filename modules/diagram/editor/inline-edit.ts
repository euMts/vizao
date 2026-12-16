export type InlineEditAction = "cancel" | "commit";

/** Escape restores the previous label. Enter confirms a single-line label. Multiline text keeps Enter as a line break. */
export function inlineEditAction(key: string, multiline: boolean): InlineEditAction | undefined {
  if (key === "Escape") return "cancel";
  if (key === "Enter" && !multiline) return "commit";
  return undefined;
}
