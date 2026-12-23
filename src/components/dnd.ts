import type { Status, Task } from "@/lib/types";
import type { MindSelection } from "./mindmap/keys";

// Gemeinsame Typen für Drag & Drop zwischen 3D-Mindmap und Kanban-Board.

export type DropTarget =
  | { kind: "column"; status: Status; lane: number | null; index: number }
  /** zone: Knoten als Geschwister vor bzw. nach dem Zielknoten einreihen statt darunter einhängen. */
  | { kind: "mind"; sel: MindSelection; zone?: "before" | "after" };

export type DragState =
  | {
      kind: "node";
      nodeId: number;
      boardId: number;
      boardTitle: string;
      color: string;
      title: string;
      hasTask: boolean;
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
