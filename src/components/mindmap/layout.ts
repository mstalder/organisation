import type { Board, MindNode, Task } from "@/lib/types";
import { nodeKey, rootKey } from "./keys";

// Baum-Layout einer Mindmap wie im Mockup: Wurzel links, Äste in der Mitte, Blätter rechts.
// Koordinaten in "Pixeln" relativ zur linken oberen Ecke der Ebene (y nach unten).

export type NodeKind = "root" | "branch" | "leaf";

export interface LayoutNode {
  key: string;
  kind: NodeKind;
  nodeId: number | null;
  boardId: number;
  parentKey: string | null;
  depth: number;
  title: string;
  task: Task | null;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface BoardLayout {
  board: Board;
  width: number;
  height: number;
  nodes: LayoutNode[];
  byKey: Map<string, LayoutNode>;
  taskCount: number;
  empty: boolean;
}


const ROOT_W = 136;
const ROOT_H = 52;
const BRANCH_H = 36;
const LEAF_H = 40;
const SLOT = 50;
const TOP = 46;
const LEFT = 14;
const GROUP_GAP = 8;
const EMPTY_HINT_W = 230;

export function nodeHeight(kind: NodeKind) {
  return kind === "root" ? ROOT_H : kind === "branch" ? BRANCH_H : LEAF_H;
}

export function layoutBoard(
  board: Board,
  nodes: MindNode[],
  taskByNode: Map<number, Task>,
  taskCount: number,
  preferredWidth: (kind: NodeKind, title: string, task: Task | null) => number,
): BoardLayout {
  const own = nodes.filter((n) => n.boardId === board.id);
  const ids = new Set(own.map((n) => n.id));
  const children = new Map<number | null, MindNode[]>();
  for (const n of own) {
    const parent = n.parentId !== null && ids.has(n.parentId) ? n.parentId : null;
    const list = children.get(parent) ?? [];
    list.push(n);
    children.set(parent, list);
  }
  for (const list of children.values()) list.sort((a, b) => a.position - b.position || a.id - b.id);

  const root: LayoutNode = {
    key: rootKey(board.id),
    kind: "root",
    nodeId: null,
    boardId: board.id,
    parentKey: null,
    depth: 0,
    title: board.title,
    task: null,
    x: LEFT,
    y: 0,
    w: ROOT_W,
    h: ROOT_H,
  };
  const result: LayoutNode[] = [root];
  const visited = new Set<number>();

  // 1) Tiefe und Reihenfolge bestimmen (Zyklen und verwaiste Knoten abfangen)
  function collect(parentId: number | null, parentKey: string, depth: number) {
    for (const n of children.get(parentId) ?? []) {
      if (visited.has(n.id)) continue;
      visited.add(n.id);
      const task = taskByNode.get(n.id) ?? null;
      const kind: NodeKind = depth === 1 ? "branch" : "leaf";
      result.push({
        key: nodeKey(n.id),
        kind,
        nodeId: n.id,
        boardId: board.id,
        parentKey,
        depth,
        title: n.title,
        task,
        x: 0,
        y: 0,
        w: 0,
        h: nodeHeight(kind),
      });
      collect(n.id, nodeKey(n.id), depth + 1);
    }
  }
  collect(null, root.key, 1);

  // 2) Spaltenbreiten je Tiefe
  const widthByDepth = new Map<number, number>([[0, ROOT_W]]);
  for (const n of result) {
    if (n.depth === 0) continue;
    const pref = preferredWidth(n.kind, n.title, n.task);
    const [min, max] = n.depth === 1 ? [104, 200] : [210, 300];
    const w = Math.min(max, Math.max(min, Math.ceil(pref)));
    widthByDepth.set(n.depth, Math.max(widthByDepth.get(n.depth) ?? 0, w));
  }
  const xByDepth = new Map<number, number>([[0, LEFT]]);
  const maxDepth = Math.max(0, ...result.map((n) => n.depth));
  for (let d = 1; d <= maxDepth; d++) {
    xByDepth.set(d, xByDepth.get(d - 1)! + widthByDepth.get(d - 1)! + (d === 1 ? 42 : 36));
  }

  // 3) Vertikale Position: Blätter belegen Zeilen, Eltern werden über ihren Kindern zentriert
  const byKey = new Map(result.map((n) => [n.key, n]));
  const kids = new Map<string, LayoutNode[]>();
  for (const n of result) {
    if (!n.parentKey) continue;
    const list = kids.get(n.parentKey) ?? [];
    list.push(n);
    kids.set(n.parentKey, list);
  }
  let cursor = TOP;
  function place(n: LayoutNode): number {
    n.x = xByDepth.get(n.depth)!;
    n.w = widthByDepth.get(n.depth)!;
    const list = kids.get(n.key) ?? [];
    let center: number;
    if (list.length === 0) {
      center = cursor + SLOT / 2;
      cursor += SLOT;
    } else {
      const centers = list.map((child, i) => {
        const c = place(child);
        if (n.depth === 0 && i < list.length - 1) cursor += GROUP_GAP;
        return c;
      });
      center = (centers[0] + centers[centers.length - 1]) / 2;
    }
    n.y = center - n.h / 2;
    return center;
  }

  const empty = result.length === 1;
  if (empty) {
    root.y = TOP;
    cursor = TOP + ROOT_H + 4;
  } else {
    place(root);
    root.y = Math.max(TOP - 4, root.y);
  }

  let width = 0;
  let height = cursor;
  for (const n of result) {
    width = Math.max(width, n.x + n.w);
    height = Math.max(height, n.y + n.h + 6);
  }
  if (empty) width += EMPTY_HINT_W;
  return {
    board,
    width: Math.max(360, Math.ceil(width + 18)),
    height: Math.max(124, Math.ceil(height + 12)),
    nodes: result,
    byKey,
    taskCount,
    empty,
  };
}
