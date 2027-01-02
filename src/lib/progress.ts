import { findChecklistItem } from "./checklist";
import type { ChecklistItem, MindNode, Task } from "./types";

// Was in der Mindmap erledigt ist und was erst teilweise. Gespeichert wird das nicht, es folgt aus Tasks und Checklisten.

export interface Progress {
  /** partial: Ein Teil ist erledigt, darunter (oder beim Knoten selbst) ist aber noch etwas offen. */
  state: "done" | "partial";
  /** Offene Punkte darunter. */
  open: number;
}

/** Zeitpunkt in Millisekunden. Ohne Angabe (eben erst geändert, der Server hat noch nicht geantwortet): gilt für alles. */
const since = (at: string | null | undefined) => (at ? Date.parse(at) : Infinity);

/**
 * Seit wann der Knoten selbst erledigt ist (null: offen). Ein Knoten-Task hat sein eigenes Kästchen. Sonst zählt der Task
 * im Board oder das Häkchen in der Checkliste des übergeordneten Tasks. Hat er nichts davon, ist er mit dem Knoten darüber erledigt, ausser er kam erst danach dazu.
 */
export function doneSince(
  node: MindNode,
  task: Task | null,
  check: ChecklistItem | undefined,
  parentDone: number | null,
): number | null {
  if (!task && node.todo) return node.todo === "done" ? since(node.todoDoneAt) : null;
  const own = [
    ...(task?.status === "erledigt" ? [since(task.doneAt)] : []),
    ...(check?.done ? [since(check.doneAt)] : []),
  ];
  if (own.length > 0) return Math.max(...own);
  if (task || check || parentDone === null || node.addedAt === null) return null;
  return Date.parse(node.addedAt) <= parentDone ? parentDone : null;
}

/**
 * Stand aller Knoten unter `tops`, samt Unterknoten. Wo noch nichts erledigt ist, fehlt der Eintrag. Ein Knoten ohne
 * eigenen Task ist erledigt, sobald alles darunter erledigt ist.
 */
export function progressOf(
  tops: Iterable<MindNode>,
  children: ReadonlyMap<number, readonly MindNode[]>,
  taskByNode: ReadonlyMap<number, Task>,
): Map<number, Progress> {
  const result = new Map<number, Progress>();
  const seen = new Set<number>();
  /** Liefert, wie viel an diesem Knoten samt Unterknoten offen ist und ob etwas erledigt ist. */
  const visit = (node: MindNode, parentTask: Task | null, parentDone: number | null): { open: number; any: boolean } => {
    if (seen.has(node.id)) return { open: 0, any: false };
    seen.add(node.id);
    const task = taskByNode.get(node.id) ?? null;
    const check = parentTask ? findChecklistItem(parentTask, node.title) : undefined;
    const done = doneSince(node, task, check, parentDone);
    const kids = children.get(node.id) ?? [];
    let below = 0;
    let any = done !== null;
    for (const kid of kids) {
      const r = visit(kid, task ?? parentTask, done);
      below += r.open;
      any ||= r.any;
    }
    const selfOpen = done === null && (task !== null || node.todo !== null || check !== undefined || kids.length === 0);
    const open = below + (selfOpen ? 1 : 0);
    if (any) result.set(node.id, { state: open === 0 ? "done" : "partial", open: below });
    return { open, any };
  };
  for (const node of tops) visit(node, null, null);
  return result;
}
