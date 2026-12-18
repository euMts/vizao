"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";
import { handleActionShortcut, ShortcutHint } from "./action-shortcut";
import "./delete-dialog.css";

export function DeleteDialog({ open, title, children, onCancel, onConfirm, deleting = false, error }: {
  open: boolean;
  title: string;
  children: ReactNode;
  onCancel: () => void;
  onConfirm: () => void;
  deleting?: boolean;
  error?: string | null;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const descriptionId = useId();

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (open && !element.open) element.showModal();
    if (!open && element.open) element.close();
  }, [open]);

  return (
    <dialog ref={dialog} className="vizao-delete-dialog" aria-labelledby={titleId} aria-describedby={descriptionId}
      onKeyDown={(event) => { if (event.currentTarget.open) handleActionShortcut(event); }}
      onCancel={(event) => { if (deleting) event.preventDefault(); }} onClose={() => { if (open) onCancel(); }}>
      <h2 id={titleId}>{title}</h2>
      <p id={descriptionId}>{children}</p>
      {error && <p className="vizao-delete-dialog-error" role="alert">{error}</p>}
      <div className="vizao-delete-dialog-actions">
        <button type="button" className="vizao-button vizao-button-secondary" aria-keyshortcuts="C" disabled={deleting} onClick={onCancel}>Cancel <ShortcutHint shortcut="C" /></button>
        <button type="button" className="vizao-button vizao-button-danger" aria-keyshortcuts="D" disabled={deleting} onClick={onConfirm}>{deleting ? "Deleting…" : "Delete"} <ShortcutHint shortcut="D" /></button>
      </div>
    </dialog>
  );
}
