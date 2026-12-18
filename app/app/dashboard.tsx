"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useHydrated } from "@/lib/client-hydration";
import { inputLimits } from "@/lib/input-limits";
import { filterDiagramsByName, sortDiagrams, type DiagramSort, type DiagramSummary } from "@/modules/diagram/domain/library";
import { ShapeAssets, type ShapeAssetSources } from "@/modules/diagram/editor/shape-asset";
import { Icon, IconButton } from "@/modules/diagram/editor/property-controls";
import { DiagramThumbnail } from "./diagram-thumbnail";
import "./dashboard.css";

type DashboardProps = {
  identityLabel: string;
  diagrams: DiagramSummary[];
  shapeAssets: ShapeAssetSources;
};

export function Dashboard({ identityLabel, diagrams, shapeAssets }: DashboardProps) {
  const hydrated = useHydrated();
  const router = useRouter();
  const [items, setItems] = useState(diagrams);
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<DiagramSort>("updated");
  const [busy, setBusy] = useState<"creating" | "updating" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<DiagramSummary | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const grid = useRef<HTMLUListElement>(null);
  const deleteTitle = useId();
  const menuGroup = useId();
  const visible = useMemo(() => sortDiagrams(filterDiagramsByName(items, query), sort), [items, query, sort]);

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (pendingDelete) element.showModal();
    else if (element.open) element.close();
  }, [pendingDelete]);

  useEffect(() => {
    function dismissMenu(event: PointerEvent) {
      const openMenu = grid.current?.querySelector<HTMLDetailsElement>("details[open]");
      if (openMenu && event.target instanceof Node && !openMenu.contains(event.target)) openMenu.open = false;
    }
    document.addEventListener("pointerdown", dismissMenu);
    return () => document.removeEventListener("pointerdown", dismissMenu);
  }, []);

  async function createDiagram() {
    setBusy("creating");
    setError(null);
    try {
      const response = await fetch("/api/diagrams", { method: "POST" });
      const body = await response.json().catch(() => ({})) as { error?: string; diagram?: { id?: string } };
      if (!response.ok || !body.diagram?.id) throw new Error(body.error ?? "Could not create the diagram.");
      router.push(`/app/diagrams/${body.diagram.id}`);
    } catch (cause) {
      setError(requestError(cause, "Could not create the diagram."));
      setBusy(null);
    }
  }

  async function rename(item: DiagramSummary, name: string) {
    const nextName = name.trim();
    setRenamingId(null);
    if (nextName.length < inputLimits.diagramName.minLength || nextName === item.name) return;
    setError(null);
    try {
      const response = await fetch(`/api/diagrams/${item.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: nextName, revision: item.revision }),
      });
      const body = await response.json().catch(() => ({})) as { error?: string; name?: string; revision?: number; updatedAt?: string };
      if (response.status === 409) throw new Error("This diagram changed somewhere else. Reload the page before renaming it.");
      if (!response.ok || typeof body.name !== "string" || typeof body.revision !== "number" || typeof body.updatedAt !== "string") {
        throw new Error(typeof body.error === "string" ? body.error : "Could not rename the diagram.");
      }
      const renamed = { name: body.name, revision: body.revision, updatedAt: body.updatedAt };
      setItems((current) => current.map((entry) => entry.id === item.id ? { ...entry, ...renamed } : entry));
      router.refresh();
    } catch (cause) {
      setError(requestError(cause, "Could not rename the diagram."));
    }
  }

  async function duplicate(item: DiagramSummary) {
    setBusy("updating");
    setError(null);
    try {
      const response = await fetch(`/api/diagrams/${item.id}/duplicate`, { method: "POST" });
      const body = await response.json().catch(() => ({})) as { error?: string; diagram?: DiagramSummary };
      if (!response.ok || !body.diagram) throw new Error(body.error ?? "Could not duplicate the diagram.");
      setItems((current) => [body.diagram!, ...current.filter((entry) => entry.id !== body.diagram!.id)]);
      router.refresh();
    } catch (cause) {
      setError(requestError(cause, "Could not duplicate the diagram."));
    } finally {
      setBusy(null);
    }
  }

  async function remove(item: DiagramSummary) {
    setPendingDelete(null);
    setBusy("updating");
    setError(null);
    try {
      const response = await fetch(`/api/diagrams/${item.id}`, { method: "DELETE" });
      const body = await response.json().catch(() => ({})) as { error?: string };
      if (!response.ok) throw new Error(body.error ?? "Could not delete the diagram.");
      setItems((current) => current.filter((entry) => entry.id !== item.id));
      router.refresh();
    } catch (cause) {
      setError(requestError(cause, "Could not delete the diagram."));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="diagram-dashboard">
      <header className="dashboard-header">
        <div className="dashboard-frame dashboard-header-content">
          <div className="dashboard-brand">
            <span className="diagram-brand-mark"><Icon name="brand" /></span>
            <span>Vizao</span>
          </div>
          <p className="dashboard-account">{identityLabel}</p>
        </div>
      </header>
      <main className="dashboard-frame dashboard-main">
        <div className="dashboard-title-row">
          <div>
            <h1>Diagrams</h1>
            <p className="dashboard-count" role="status">
              {query.trim() ? `${visible.length} of ${items.length}` : items.length} {items.length === 1 ? "diagram" : "diagrams"}
            </p>
          </div>
          <button type="button" className="dashboard-button dashboard-primary" onClick={createDiagram} disabled={!hydrated || busy !== null}>
            <Icon name="plus" />
            {busy === "creating" ? "Creating…" : "New diagram"}
          </button>
        </div>
        {items.length > 0 && (
          <div className="dashboard-toolbar">
            <div className="dashboard-search">
              <Icon name="search" />
              <input ref={search} type="search" aria-label="Search diagrams" placeholder="Search diagrams" value={query}
                maxLength={inputLimits.diagramSearch.maxLength}
                onChange={(event) => setQuery(event.target.value.slice(0, inputLimits.diagramSearch.maxLength))} />
              {query && <IconButton label="Clear search" icon="close" onClick={() => { setQuery(""); search.current?.focus(); }} />}
            </div>
            <div className="dashboard-sort">
              <select aria-label="Sort diagrams" value={sort} onChange={(event) => setSort(event.target.value as DiagramSort)}>
                <option value="updated">Last modified</option>
                <option value="name">Name</option>
              </select>
              <Icon name="chevronDown" />
            </div>
          </div>
        )}
        {error && <p className="dashboard-error" role="alert">{error}</p>}
        {items.length === 0 ? (
          <section className="dashboard-empty">
            <span className="dashboard-empty-icon"><Icon name="route" /></span>
            <h2>No diagrams yet</h2>
            <p>Create a diagram to start drawing.</p>
          </section>
        ) : visible.length === 0 ? (
          <section className="dashboard-empty">
            <span className="dashboard-empty-icon"><Icon name="search" /></span>
            <h2>No matching diagrams</h2>
            <p>Try a different name.</p>
          </section>
        ) : (
          <ShapeAssets.Provider value={shapeAssets}>
            <ul className="dashboard-grid" ref={grid}>
              {visible.map((item) => (
                <li key={item.id}>
                  <article className="dashboard-card">
                    <DiagramThumbnail preview={item.preview} />
                    <div className="dashboard-card-body">
                      <div className="dashboard-card-meta">
                        {renamingId === item.id ? (
                          <input className="dashboard-rename" aria-label={`Rename ${item.name}`} defaultValue={item.name}
                            autoFocus {...inputLimits.diagramName}
                            onBlur={(event) => {
                              const nextName = event.currentTarget.dataset.cancel === "true" ? null : event.currentTarget.value;
                              setRenamingId(null);
                              if (nextName !== null) void rename(item, nextName);
                            }}
                            onKeyDown={(event) => {
                              if (event.nativeEvent.isComposing || (event.key !== "Enter" && event.key !== "Escape")) return;
                              event.preventDefault();
                              if (event.key === "Escape") event.currentTarget.dataset.cancel = "true";
                              event.currentTarget.blur();
                            }} />
                        ) : (
                          <h2 aria-label={item.name}>
                            <Link className="dashboard-card-open" href={`/app/diagrams/${item.id}`}
                              aria-label={`Open ${item.name}`} title={item.name}>{item.name}</Link>
                          </h2>
                        )}
                        <time dateTime={item.updatedAt} suppressHydrationWarning>{formatUpdated(item.updatedAt)}</time>
                      </div>
                      <details className="dashboard-menu" name={menuGroup}
                        onKeyDown={handleMenuKeyDown}
                        onBlur={(event) => {
                          if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
                        }}>
                        <summary role="button" aria-label={`Actions for ${item.name}`} title="Diagram actions">
                          <Icon name="more" />
                        </summary>
                        <div role="menu">
                          <Link role="menuitem" href={`/app/diagrams/${item.id}`}>Open</Link>
                          <button type="button" role="menuitem" onClick={(event) => { closeMenu(event.currentTarget); setRenamingId(item.id); }}>Rename</button>
                          <button type="button" role="menuitem" disabled={busy !== null} onClick={(event) => { closeMenu(event.currentTarget); void duplicate(item); }}>Duplicate</button>
                          <button type="button" role="menuitem" className="dashboard-menu-danger" disabled={busy !== null} onClick={(event) => { closeMenu(event.currentTarget); setPendingDelete(item); }}>Delete</button>
                        </div>
                      </details>
                    </div>
                  </article>
                </li>
              ))}
            </ul>
          </ShapeAssets.Provider>
        )}
      </main>
      <dialog ref={dialog} className="dashboard-dialog" aria-labelledby={deleteTitle} onClose={() => setPendingDelete(null)}>
        <h2 id={deleteTitle}>Delete diagram</h2>
        <p>Delete “{pendingDelete?.name}”? This cannot be undone.</p>
        <div className="dashboard-dialog-actions">
          <button type="button" className="dashboard-button dashboard-secondary" onClick={() => setPendingDelete(null)}>Cancel</button>
          <button type="button" className="dashboard-button dashboard-danger" onClick={() => pendingDelete && void remove(pendingDelete)}>Delete</button>
        </div>
      </dialog>
    </div>
  );
}

function requestError(cause: unknown, fallback: string) {
  return cause instanceof Error && cause.name !== "TypeError" ? cause.message : fallback;
}

function closeMenu(target: EventTarget | null) {
  if (!(target instanceof Element)) return;
  const menu = target.closest("details");
  if (!menu) return;
  menu.querySelector("summary")?.focus();
  menu.open = false;
}

function handleMenuKeyDown(event: KeyboardEvent<HTMLDetailsElement>) {
  const menu = event.currentTarget;
  if (event.key === "Escape" && menu.open) {
    event.preventDefault();
    closeMenu(event.target);
    return;
  }
  if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;

  event.preventDefault();
  menu.open = true;
  const items = Array.from(menu.querySelectorAll<HTMLElement>('[role="menuitem"]:not(:disabled)'));
  const index = items.findIndex((item) => item === document.activeElement);
  const next = event.key === "ArrowDown"
    ? (index + 1) % items.length
    : index <= 0 ? items.length - 1 : index - 1;
  items[next]?.focus();
}

function formatUpdated(iso: string) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(date);
}

