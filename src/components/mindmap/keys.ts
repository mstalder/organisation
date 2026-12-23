// Leichtgewichtige Helfer ohne three.js-Import (für das Haupt-Bundle).

import type { ChecklistItem, Task } from "@/lib/types";

export type MindSelection =
  | { kind: "node"; nodeId: number; boardId: number }
  | { kind: "root"; boardId: number };

/**
 * Zeichen auf einer Knotenkarte: «+» legt einen Unterknoten an, «check» trägt den Knoten in die Checkliste ein,
 * «fold» klappt die Unterknoten zu bzw. wieder auf.
 */
export type CardAction = "add" | "check" | "fold";

/** Ablegen auf einer Knotenkarte: darunter einhängen oder als Geschwister davor bzw. danach einreihen. */
export type DropZone = "into" | "before" | "after";

/** Steht der Knoten schon in der Checkliste des übergeordneten Tasks – und ist er abgehakt? */
export type ChecklistState = "add" | "open" | "done";

export const rootKey = (boardId: number) => `r${boardId}`;
export const nodeKey = (nodeId: number) => `n${nodeId}`;

export function selectionKey(sel: MindSelection | null): string | null {
  if (!sel) return null;
  return sel.kind === "root" ? rootKey(sel.boardId) : nodeKey(sel.nodeId);
}

const normalize = (text: string) => text.trim().replace(/\s+/g, " ").toLocaleLowerCase("de-CH");

/** Checklistenpunkt mit diesem Text (Gross-/Kleinschreibung und Leerzeichen egal). */
export function findChecklistItem(task: Task, text: string): ChecklistItem | undefined {
  const wanted = normalize(text);
  return task.checklist.find((item) => normalize(item.text) === wanted);
}

export function checklistState(task: Task, text: string): ChecklistState {
  const item = findChecklistItem(task, text);
  return !item ? "add" : item.done ? "done" : "open";
}
