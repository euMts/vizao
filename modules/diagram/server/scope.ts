/** Every diagram query includes the owner resolved on the server. */
export function diagramScope(ownerId: string, id?: string) {
  if (ownerId.length < 1) throw new Error("An owner is required.");
  return id === undefined ? { ownerId } : { _id: id, ownerId };
}
