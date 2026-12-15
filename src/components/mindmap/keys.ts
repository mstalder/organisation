// Leichtgewichtige Helfer ohne three.js-Import (für das Haupt-Bundle).

export type Layout3d = "flat" | "stack";

export type MindSelection =
  | { kind: "node"; nodeId: number; boardId: number }
  | { kind: "root"; boardId: number };

export const rootKey = (boardId: number) => `r${boardId}`;
export const nodeKey = (nodeId: number) => `n${nodeId}`;

export function selectionKey(sel: MindSelection | null): string | null {
  if (!sel) return null;
  return sel.kind === "root" ? rootKey(sel.boardId) : nodeKey(sel.nodeId);
}
