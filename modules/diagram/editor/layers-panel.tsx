import { useId, useMemo, useState } from "react";
import { useReactFlow } from "@xyflow/react";
import { inputLimits } from "../../../lib/input-limits";
import { getNodeOrder } from "../domain/node-order";
import {
  descendantsOf, isContainer, isEffectivelyHidden, isEffectivelyLocked, wouldCycle,
} from "../domain/membership";
import type { Diagram, DiagramNode } from "../domain/schema";
import { shapes } from "../domain/shapes";
import { editingPausedMessage, Icon, IconButton, type IconName } from "./property-controls";
import type { EditorState } from "./store";

type DropRegion = "before" | "into" | "after";

function nodeLabel(node: DiagramNode) {
  return node.data.label || shapes[node.type].name;
}

function nodeIcon(node: DiagramNode): IconName {
  const renderer = shapes[node.type].renderer;
  if (renderer === "container") return "container";
  if (renderer === "text") return "text";
  return "shapes";
}

function dropRegion(node: DiagramNode, target: HTMLElement, y: number): DropRegion {
  const rect = target.getBoundingClientRect();
  const ratio = rect.height ? (y - rect.top) / rect.height : 0.5;
  return isContainer(node) && ratio > 0.28 && ratio < 0.72 ? "into" : ratio < 0.5 ? "before" : "after";
}

export function LayersPanel({ diagram, selection, dispatch, selectOnly, select, onClose, readOnly }: {
  diagram: Diagram;
  selection: ReadonlySet<string>;
  readOnly: boolean;
  dispatch: EditorState["dispatch"];
  selectOnly: EditorState["selectOnly"];
  select: EditorState["select"];
  onClose: () => void;
}) {
  const pausedDescriptionId = useId();
  const flow = useReactFlow();
  const [query, setQuery] = useState("");
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const [drop, setDrop] = useState<{ id: string; region: DropRegion }>();
  const nodes = useMemo(() => new Map(diagram.nodes.map((node) => [node.id, node])), [diagram.nodes]);
  const order = getNodeOrder(diagram);
  const text = query.slice(0, inputLimits.layersSearch.maxLength).trim().toLowerCase();
  const visible = useMemo(() => {
    if (!text) return new Set(diagram.nodes.map(({ id }) => id));
    const matched = new Set(diagram.nodes.filter((node) =>
      [nodeLabel(node), shapes[node.type].name, node.type].join(" ").toLowerCase().includes(text)).map(({ id }) => id));
    for (const id of matched) {
      let parent = nodes.get(id)?.parentId;
      while (parent) {
        matched.add(parent);
        parent = nodes.get(parent)?.parentId;
      }
    }
    return matched;
  }, [diagram.nodes, nodes, text]);

  function membersOf(id: string) {
    const node = nodes.get(id);
    if (!node?.groupId) return [id];
    return diagram.nodes.filter((item) => item.groupId === node.groupId).map((item) => item.id);
  }

  function choose(ids: string[], extend: boolean) {
    if (!extend) {
      selectOnly(ids);
      return;
    }
    const selected = ids.every((id) => selection.has(id));
    select(ids.map((id) => ({ id, selected: !selected })));
  }

  function frame(ids: string[]) {
    const present = ids.filter((id) => nodes.has(id));
    if (present.length) void flow.fitView({ nodes: present.map((id) => ({ id })), padding: 0.4, duration: 200, maxZoom: 1.5 });
  }

  function finishDrop(targetId: string, region: DropRegion, draggedId: string) {
    const memberIds = membersOf(draggedId);
    if (memberIds.some((id) => isEffectivelyLocked(diagram.nodes, id))) return;
    const target = nodes.get(targetId);
    if (!target || memberIds.includes(targetId)) return;
    if (region === "into") {
      if (!isContainer(target) || wouldCycle(diagram.nodes, memberIds, targetId)) return;
      dispatch({ type: "setParent", ids: memberIds, parentId: targetId });
      return;
    }
    if ((nodes.get(draggedId)?.parentId ?? undefined) !== (target.parentId ?? undefined)) return;
    dispatch({
      type: "reorderNodes",
      ids: memberIds,
      operation: region === "before" ? "front-of" : "back-of",
      targetId,
    });
  }

  const rows = useMemo(() => {
    const children = new Map<string, DiagramNode[]>();
    const roots: DiagramNode[] = [];
    const rank = new Map(order.map((id, index) => [id, index]));
    const byFront = (a: DiagramNode, b: DiagramNode) => (rank.get(b.id) ?? 0) - (rank.get(a.id) ?? 0);
    for (const node of diagram.nodes) {
      if (!visible.has(node.id)) continue;
      if (node.parentId && nodes.has(node.parentId)) {
        const list = children.get(node.parentId) ?? [];
        list.push(node);
        children.set(node.parentId, list);
      } else roots.push(node);
    }
    const list: { node: DiagramNode; depth: number; groupHeader?: string }[] = [];
    const walk = (items: DiagramNode[], depth: number) => {
      items.sort(byFront);
      const seenGroups = new Set<string>();
      for (const node of items) {
        const members = node.groupId ? items.filter((item) => item.groupId === node.groupId) : [node];
        if (members.length > 1 && node.groupId) {
          if (seenGroups.has(node.groupId)) continue;
          seenGroups.add(node.groupId);
          list.push({ node, depth, groupHeader: node.groupId });
          if (collapsed.has(node.groupId)) continue;
          for (const item of members) {
            list.push({ node: item, depth: depth + 1 });
            if (!collapsed.has(item.id)) walk(children.get(item.id) ?? [], depth + 2);
          }
          continue;
        }
        list.push({ node, depth });
        if (!collapsed.has(node.id)) walk(children.get(node.id) ?? [], depth + 1);
      }
    };
    walk(roots, 0);
    return list;
  }, [collapsed, diagram.nodes, nodes, order, visible]);

  const selectedNodes = diagram.nodes.filter(({ id }) => selection.has(id));
  const locked = selectedNodes.length > 0 && selectedNodes.every((node) => isEffectivelyLocked(diagram.nodes, node.id));
  const hidden = selectedNodes.length > 0 && selectedNodes.every((node) => isEffectivelyHidden(diagram.nodes, node.id));

  return (
    <section className="diagram-layers-panel diagram-property-popover" role="dialog" aria-label="Layers"
      onPointerDown={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Escape") onClose();
        if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
        if (!(event.target instanceof HTMLButtonElement) || !event.target.dataset.layerSelect) return;
        const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("[data-layer-select]")];
        const next = buttons[buttons.indexOf(event.target) + (event.key === "ArrowDown" ? 1 : -1)];
        next?.focus();
        event.preventDefault();
      }}>
      {readOnly && <p className="sr-only" id={pausedDescriptionId}>{editingPausedMessage}</p>}
      <header className="diagram-layers-header">
        <h2>Layers</h2>
        <button type="button" className="diagram-inspector-close" aria-label="Close layers" onClick={onClose}>
          <Icon name="close" />
        </button>
      </header>
      <input aria-label="Search layers" placeholder="Search by name or type" value={query}
        maxLength={inputLimits.layersSearch.maxLength}
        onChange={(event) => setQuery(event.currentTarget.value)} />
      <div className="diagram-layers-actions">
        <IconButton label={locked ? "Unlock" : "Lock"} icon={locked ? "unlock" : "lock"} disabled={readOnly || !selectedNodes.length} disabledReason={readOnly ? editingPausedMessage : undefined}
          onClick={() => dispatch({ type: "setLocked", ids: selectedNodes.map(({ id }) => id), locked: !locked })} />
        <IconButton label={hidden ? "Show" : "Hide"} icon={hidden ? "eye" : "eyeOff"} disabled={readOnly || !selectedNodes.length} disabledReason={readOnly ? editingPausedMessage : undefined}
          onClick={() => dispatch({ type: "setHidden", ids: selectedNodes.map(({ id }) => id), hidden: !hidden })} />
        <IconButton label="Bring forward" icon="layerForward" disabled={readOnly || !selectedNodes.length} disabledReason={readOnly ? editingPausedMessage : undefined}
          onClick={() => dispatch({ type: "reorderNodes", ids: selectedNodes.map(({ id }) => id), operation: "forward" })} />
        <IconButton label="Send backward" icon="layerBackward" disabled={readOnly || !selectedNodes.length} disabledReason={readOnly ? editingPausedMessage : undefined}
          onClick={() => dispatch({ type: "reorderNodes", ids: selectedNodes.map(({ id }) => id), operation: "backward" })} />
        <IconButton label="Show in view" icon="frame" disabled={!selectedNodes.length}
          onClick={() => frame(selectedNodes.map(({ id }) => id))} />
      </div>
      <div className="diagram-layers-scroll">
        {rows.length === 0 ? <p className="diagram-muted">{text ? "No matching elements." : "No elements yet."}</p> : (
          <ul className="diagram-layers-list">
            {rows.map(({ node, depth, groupHeader }) => {
              if (groupHeader) {
                const expanded = !collapsed.has(groupHeader);
                const memberIds = diagram.nodes.filter((item) => item.groupId === groupHeader).map(({ id }) => id);
                return (
                  <li key={`group:${groupHeader}`} style={{ paddingLeft: 8 + depth * 14 }}>
                    <button type="button" className="diagram-layers-disclosure" aria-expanded={expanded}
                      aria-label={expanded ? "Collapse group" : "Expand group"}
                      onClick={() => setCollapsed((current) => {
                        const next = new Set(current);
                        if (next.has(groupHeader)) next.delete(groupHeader);
                        else next.add(groupHeader);
                        return next;
                      })}>{expanded ? "▾" : "▸"}</button>
                    <button type="button" data-layer-select="true" className="diagram-layers-row"
                      aria-pressed={memberIds.every((id) => selection.has(id))}
                      onClick={(event) => choose(memberIds, event.shiftKey || event.metaKey || event.ctrlKey)}>
                      <Icon name="layers" />
                      <span>Group ({memberIds.length})</span>
                    </button>
                  </li>
                );
              }
              const childCount = descendantsOf(diagram.nodes, [node.id]).length;
              const expanded = !collapsed.has(node.id);
              return (
                <li key={node.id} data-drop={drop?.id === node.id ? drop.region : undefined}
                  style={{ paddingLeft: 8 + depth * 14 }}
                  onDragOver={(event) => {
                    if (readOnly || !event.dataTransfer.types.includes("application/x-vizao-layer")) return;
                    event.preventDefault();
                    setDrop({ id: node.id, region: dropRegion(node, event.currentTarget, event.clientY) });
                  }}
                  onDrop={(event) => {
                    if (readOnly) return;
                    const draggedId = event.dataTransfer.getData("application/x-vizao-layer");
                    if (!draggedId) return;
                    event.preventDefault();
                    finishDrop(node.id, dropRegion(node, event.currentTarget, event.clientY), draggedId);
                    setDrop(undefined);
                  }}>
                  {childCount > 0 ? (
                    <button type="button" aria-label={expanded ? `Collapse ${nodeLabel(node)}` : `Expand ${nodeLabel(node)}`}
                      aria-expanded={expanded} className="diagram-layers-disclosure"
                      onClick={() => setCollapsed((current) => {
                        const next = new Set(current);
                        if (next.has(node.id)) next.delete(node.id);
                        else next.add(node.id);
                        return next;
                      })}>{expanded ? "▾" : "▸"}</button>
                  ) : <span className="diagram-layers-disclosure" aria-hidden="true" />}
                  <button type="button" data-layer-select="true" className="diagram-layers-row"
                    aria-pressed={selection.has(node.id)} draggable={!readOnly && !isEffectivelyLocked(diagram.nodes, node.id)}
                    onDragStart={(event) => {
                      event.dataTransfer.setData("application/x-vizao-layer", node.id);
                      event.dataTransfer.setData("text/plain", node.id);
                      event.dataTransfer.effectAllowed = "move";
                    }}
                    onClick={(event) => choose(membersOf(node.id), event.shiftKey || event.metaKey || event.ctrlKey)}>
                    <Icon name={nodeIcon(node)} />
                    <span>{nodeLabel(node)}</span>
                  </button>
                  {node.parentId && <button type="button" className="diagram-layers-icon" aria-label={`Remove ${nodeLabel(node)} from container`}
                    disabled={readOnly || isEffectivelyLocked(diagram.nodes, node.id)} title={readOnly ? editingPausedMessage : undefined} aria-describedby={readOnly ? pausedDescriptionId : undefined}
                    onClick={() => dispatch({ type: "setParent", ids: membersOf(node.id), parentId: null })}>↗</button>}
                  <button type="button" className="diagram-layers-icon" aria-label={isEffectivelyLocked(diagram.nodes, node.id) ? `Unlock ${nodeLabel(node)}` : `Lock ${nodeLabel(node)}`}
                    disabled={readOnly} title={readOnly ? editingPausedMessage : undefined} aria-describedby={readOnly ? pausedDescriptionId : undefined} aria-pressed={isEffectivelyLocked(diagram.nodes, node.id)}
                    onClick={() => dispatch({ type: "setLocked", ids: [node.id], locked: !isEffectivelyLocked(diagram.nodes, node.id) })}>
                    <Icon name={isEffectivelyLocked(diagram.nodes, node.id) ? "lock" : "unlock"} />
                  </button>
                  <button type="button" className="diagram-layers-icon" aria-label={isEffectivelyHidden(diagram.nodes, node.id) ? `Show ${nodeLabel(node)}` : `Hide ${nodeLabel(node)}`}
                    disabled={readOnly} title={readOnly ? editingPausedMessage : undefined} aria-describedby={readOnly ? pausedDescriptionId : undefined} aria-pressed={isEffectivelyHidden(diagram.nodes, node.id)}
                    onClick={() => dispatch({ type: "setHidden", ids: [node.id], hidden: !isEffectivelyHidden(diagram.nodes, node.id) })}>
                    <Icon name={isEffectivelyHidden(diagram.nodes, node.id) ? "eyeOff" : "eye"} />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        <h3>Connections</h3>
        {diagram.edges.length === 0 ? <p className="diagram-muted">No connections.</p> : (
          <ul className="diagram-layers-list">
            {diagram.edges.filter((edge) => {
              if (!text) return true;
              return edge.id.toLowerCase().includes(text) || [edge.source, edge.target].some((endpoint) =>
                endpoint.kind === "attached" && (nodes.get(endpoint.nodeId)?.data.label ?? "").toLowerCase().includes(text));
            }).map((edge) => {
              const name = (endpoint: typeof edge.source) => {
                if (endpoint.kind === "free") return "Free point";
                const endpointNode = nodes.get(endpoint.nodeId);
                return endpointNode ? nodeLabel(endpointNode) : "Missing card";
              };
              const concealed = [edge.source, edge.target].some((endpoint) => endpoint.kind === "attached" && isEffectivelyHidden(diagram.nodes, endpoint.nodeId));
              return (
                <li key={edge.id}>
                  <span className="diagram-layers-disclosure" aria-hidden="true" />
                  <button type="button" data-layer-select="true" className="diagram-layers-row" aria-pressed={selection.has(edge.id)}
                    onClick={(event) => choose([edge.id], event.shiftKey || event.metaKey || event.ctrlKey)}>
                    <Icon name="route" />
                    <span>{name(edge.source)} to {name(edge.target)}{concealed ? " (hidden)" : ""}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}
