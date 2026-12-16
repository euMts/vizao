import "server-only";
import { resolveIdentity } from "@/modules/auth/server/identity";
import type { Diagram } from "../domain/schema";
import {
  createDiagramForOwner, deleteDiagram, duplicateDiagramForOwner, listDiagrams, loadDiagram, renameDiagram, saveDiagram,
} from "./repository";

export async function authorizeDiagrams() {
  const identity = await resolveIdentity();
  if (!identity) return null;
  const ownerId = identity.id;
  return {
    identity,
    list: () => listDiagrams(ownerId),
    create: () => createDiagramForOwner(ownerId),
    load: (id: string) => loadDiagram(ownerId, id),
    save: (diagram: Diagram) => saveDiagram(ownerId, diagram),
    rename: (id: string, name: string, revision: number) => renameDiagram(ownerId, id, name, revision),
    duplicate: (id: string) => duplicateDiagramForOwner(ownerId, id),
    remove: (id: string) => deleteDiagram(ownerId, id),
  };
}
