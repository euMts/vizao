import type { KeyboardEvent } from "react";

export function ShortcutHint({ shortcut }: { shortcut: string }) {
  return <kbd className="vizao-shortcut-hint" aria-hidden="true">{shortcut.toUpperCase()}</kbd>;
}

/** Activate the matching action inside the focused, active shortcut scope. */
export function handleActionShortcut(event: KeyboardEvent<HTMLElement>) {
  if (event.defaultPrevented || event.nativeEvent.isComposing || event.repeat ||
      event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || !/^[a-z]$/i.test(event.key)) return false;

  const target = event.target;
  if (!(target instanceof Element) || !event.currentTarget.contains(target) ||
      target.closest("input, textarea, select, [contenteditable], [role='textbox']")) return false;

  const action = Array.from(event.currentTarget.querySelectorAll<HTMLElement>("[aria-keyshortcuts]"))
    .find((element) => element.getAttribute("aria-keyshortcuts")?.toLowerCase() === event.key.toLowerCase() &&
      !element.matches(":disabled, [aria-disabled='true']") && !element.closest("[inert], [hidden]") &&
      element.getClientRects().length > 0);
  if (!action) return false;

  event.preventDefault();
  event.stopPropagation();
  action.click();
  return true;
}
