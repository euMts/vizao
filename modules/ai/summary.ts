import type { DiagramCommand } from "@/modules/diagram/domain/commands";

export function summarizeOperations(commands: readonly DiagramCommand[]) {
  let added = 0;
  let moved = 0;
  let resized = 0;
  let rotated = 0;
  let updated = 0;
  let removedNodes = 0;
  let removedEdges = 0;
  let connected = 0;
  let reversed = 0;
  let grouped = 0;
  let ungrouped = 0;
  let reparented = 0;
  let aligned = 0;
  let distributed = 0;
  let reordered = 0;
  let fitted = 0;
  let replaced = 0;
  let styledEdges = 0;
  const addedLabels: string[] = [];
  for (const command of commands) {
    switch (command.type) {
      case "addNode":
        added += 1;
        addedLabels.push(command.node.data.label || command.node.type);
        break;
      case "addElements":
        added += command.nodes.length;
        connected += command.edges.length;
        for (const node of command.nodes) addedLabels.push(node.data.label || node.type);
        break;
      case "moveNodes":
        moved += command.positions.length;
        reparented += command.parents?.length ?? 0;
        break;
      case "resizeNode": resized += 1; break;
      case "rotateNode": rotated += 1; break;
      case "updateNode":
      case "styleNode": updated += 1; break;
      case "removeElements":
        removedNodes += command.nodeIds.length;
        removedEdges += command.edgeIds.length;
        break;
      case "connectPorts": connected += 1; break;
      case "reverseEdge": reversed += 1; break;
      case "updateEdge":
      case "styleEdge":
      case "reconnectEdge": styledEdges += 1; break;
      case "groupNodes": grouped += 1; break;
      case "ungroupNodes": ungrouped += 1; break;
      case "setParent": reparented += command.ids.length; break;
      case "alignNodes": aligned += 1; break;
      case "distributeNodes": distributed += 1; break;
      case "reorderNodes": reordered += 1; break;
      case "fitText": fitted += 1; break;
      case "setNodeType": replaced += 1; break;
      default: break;
    }
  }
  const lines: string[] = [];
  if (added === 1 && addedLabels[0]) lines.push(`Added ${addedLabels[0]}.`);
  else if (added) lines.push(`Added ${added} cards.`);
  if (connected) lines.push(connected === 1 ? "Added 1 connection." : `Added ${connected} connections.`);
  if (updated) lines.push(updated === 1 ? "Updated 1 card." : `Updated ${updated} cards.`);
  if (replaced) lines.push(replaced === 1 ? "Replaced 1 card type." : `Replaced ${replaced} card types.`);
  if (moved) lines.push(moved === 1 ? "Moved 1 card." : `Moved ${moved} cards.`);
  if (resized) lines.push(resized === 1 ? "Resized 1 card." : `Resized ${resized} cards.`);
  if (rotated) lines.push(rotated === 1 ? "Rotated 1 card." : `Rotated ${rotated} cards.`);
  if (fitted) lines.push(fitted === 1 ? "Fit 1 card to its content." : `Fit ${fitted} cards to their content.`);
  if (removedNodes) lines.push(removedNodes === 1 ? "Removed 1 card." : `Removed ${removedNodes} cards.`);
  if (removedEdges) lines.push(removedEdges === 1 ? "Removed 1 connection." : `Removed ${removedEdges} connections.`);
  if (reversed) lines.push(reversed === 1 ? "Reversed 1 connection." : `Reversed ${reversed} connections.`);
  if (styledEdges) lines.push(styledEdges === 1 ? "Updated 1 connection." : `Updated ${styledEdges} connections.`);
  if (grouped) lines.push("Grouped cards.");
  if (ungrouped) lines.push("Ungrouped cards.");
  if (reparented) lines.push("Updated container membership.");
  if (aligned) lines.push("Aligned cards.");
  if (distributed) lines.push("Distributed cards.");
  if (reordered) lines.push("Reordered cards.");
  return lines;
}
