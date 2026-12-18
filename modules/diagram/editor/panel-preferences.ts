import { useSyncExternalStore } from "react";

const changeEvent = "vizao:panel-preference";

function createPanelPreference(storageKey: string, defaultOpen: boolean, defaultClosedOn?: string) {
  let sessionPreference: boolean | undefined;

  function getSnapshot() {
    if (sessionPreference !== undefined) return sessionPreference;
    try {
      const saved = window.localStorage.getItem(storageKey);
      if (saved === "true" || saved === "false") return saved === "true";
    } catch {
      // Retain the user's choice in memory when browser storage is unavailable.
    }
    return defaultOpen && (!defaultClosedOn || !window.matchMedia(defaultClosedOn).matches);
  }

  function subscribe(notify: () => void) {
    const screen = defaultClosedOn ? window.matchMedia(defaultClosedOn) : undefined;
    screen?.addEventListener("change", notify);
    window.addEventListener("storage", notify);
    window.addEventListener(changeEvent, notify);
    return () => {
      screen?.removeEventListener("change", notify);
      window.removeEventListener("storage", notify);
      window.removeEventListener(changeEvent, notify);
    };
  }

  function setOpen(open: boolean) {
    try {
      window.localStorage.setItem(storageKey, String(open));
      sessionPreference = undefined;
    } catch {
      sessionPreference = open;
    }
    window.dispatchEvent(new Event(changeEvent));
  }

  return { subscribe, getSnapshot, getServerSnapshot: () => defaultOpen, setOpen };
}

const geometry = createPanelPreference("vizao.geometryOpen", true, "(max-width: 960px)");
const assistant = createPanelPreference("vizao.assistantOpen", false);

export function useGeometryPreference() {
  const open = useSyncExternalStore(geometry.subscribe, geometry.getSnapshot, geometry.getServerSnapshot);
  return [open, geometry.setOpen] as const;
}

export function useAssistantPreference() {
  const open = useSyncExternalStore(assistant.subscribe, assistant.getSnapshot, assistant.getServerSnapshot);
  return [open, assistant.setOpen] as const;
}
