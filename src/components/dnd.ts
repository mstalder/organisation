import type { Status, Task } from "@/lib/types";
import type { MindSelection, MirrorSelection } from "./mindmap/keys";

// Gemeinsame Typen für Drag & Drop zwischen 3D-Mindmap und Kanban-Board.

export type DropTarget =
  | { kind: "column"; status: Status; lane: number | null; index: number }
  /**
   * Knoten oder Wurzel; auf Spiegelknoten lässt sich nichts ablegen.
   * zone: Knoten als Geschwister vor bzw. nach dem Zielknoten einreihen statt darunter einhängen.
   */
  | { kind: "mind"; sel: DropSelection; zone?: "before" | "after" };

export type DropSelection = Exclude<MindSelection, MirrorSelection>;

export type DragState =
  | {
      kind: "node";
      /** Gezogene Knoten von oben nach unten: alle markierten oder nur der angefasste. */
      nodeIds: readonly number[];
      boardId: number;
      boardTitle: string;
      color: string;
      /** Titel des Knotens, bei mehreren «3 Knoten» (ohne Guillemets). */
      title: string;
      /** So viele der Knoten sind schon mit einem Task verknüpft. */
      taskCount: number;
      x0: number;
      y0: number;
      target: DropTarget | null;
    }
  | {
      kind: "task";
      taskId: number;
      title: string;
      color: string;
      letter: string;
      width: number;
      offsetX: number;
      offsetY: number;
      x0: number;
      y0: number;
      target: DropTarget | null;
    };

export type NodeDrag = Extract<DragState, { kind: "node" }>;
export type TaskDrag = Extract<DragState, { kind: "task" }>;

/** Die gezogenen Knoten in einem Satz: «Plakat» oder 3 Knoten. */
export function dragName(d: NodeDrag) {
  return d.nodeIds.length === 1 ? `«${d.title}»` : d.title;
}

/** Was mit den Tasks geschieht, wenn man die gezogenen Knoten in einer Spalte ablegt. */
export function columnEffect(d: NodeDrag) {
  if (d.nodeIds.length === 1) return d.taskCount > 0 ? "Task verschieben" : `neuer Task in ${d.boardTitle}`;
  const created = d.nodeIds.length - d.taskCount;
  const parts: string[] = [];
  if (created > 0) parts.push(`${created === 1 ? "1 neuer Task" : `${created} neue Tasks`} in ${d.boardTitle}`);
  if (d.taskCount > 0) parts.push(`${d.taskCount === 1 ? "1 Task" : `${d.taskCount} Tasks`} verschieben`);
  return parts.join(", ");
}

export function sameTarget(a: DropTarget | null, b: DropTarget | null) {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** Position zwischen zwei Nachbarn (Gleitkomma-Reihenfolge, kein Umnummerieren nötig). */
export function positionAt(list: Task[], index: number): number {
  const prev = list[index - 1];
  const next = list[index];
  if (prev && next) return (prev.position + next.position) / 2;
  if (prev) return prev.position + 1024;
  if (next) return next.position - 1024;
  return 1024;
}
