import type { Board, MindNode, Task } from "@/lib/types";
import { checklistState, nodeKey, rootKey, type CardAction, type ChecklistState } from "./keys";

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
  /** Task des nächsten darüberliegenden Knotens mit Task: In dessen Checkliste lässt sich der Knoten eintragen. */
  parentTask: Task | null;
  /** Stand des Knotens in dieser Checkliste (null, wenn es keinen übergeordneten Task gibt). */
  check: ChecklistState | null;
  /** Anzahl direkter Unterknoten (auch wenn zugeklappt). */
  childCount: number;
  /** Zugeklappt: Die Unterknoten sind ausgeblendet. */
  folded: boolean;
  /** Zugeklappt: So viele Knoten liegen darunter verborgen (alle Ebenen). */
  hiddenCount: number;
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

// --- Zeichen auf den Karten (Checkliste, «+», Zu-/Aufklappen), rechts aussen -------------

export const ACTION_SIZE = 20;
const ACTION_GAP = 4;
const ACTION_RIGHT = 7;
/** Zusätzliche Breite je weitere Ziffer in der Zahl eines zugeklappten Knotens. */
const DIGIT_W = 7;

type ActionInfo = Pick<LayoutNode, "kind" | "check" | "childCount" | "folded" | "hiddenCount">;

export interface ActionSpot {
  action: CardAction;
  /** Linke obere Ecke in Karten-Pixeln (y nach unten). */
  x: number;
  y: number;
  /** Breite (Höhe ist immer ACTION_SIZE). Zugeklappt zeigt «fold» die Zahl verborgener Knoten. */
  w: number;
}

function actionList(n: ActionInfo): CardAction[] {
  if (n.kind === "root") return [];
  const list: CardAction[] = n.check ? ["check", "add"] : ["add"];
  if (n.childCount > 0) list.push("fold");
  return list;
}

function actionWidth(n: ActionInfo, action: CardAction) {
  return action === "fold" && n.folded ? ACTION_SIZE + Math.max(0, String(n.hiddenCount).length - 1) * DIGIT_W : ACTION_SIZE;
}

function actionsSpan(n: ActionInfo, actions: CardAction[]) {
  return actions.reduce((sum, a) => sum + actionWidth(n, a), 0) + (actions.length - 1) * ACTION_GAP;
}

/** Wo die Zeichen einer Karte liegen – dieselben Werte fürs Zeichnen und fürs Anklicken. */
export function cardActions(n: ActionInfo & Pick<LayoutNode, "w" | "h">): ActionSpot[] {
  const actions = actionList(n);
  const y = (n.h - ACTION_SIZE) / 2;
  let x = n.w - ACTION_RIGHT - actionsSpan(n, actions);
  return actions.map((action) => {
    const spot = { action, x, y, w: actionWidth(n, action) };
    x += spot.w + ACTION_GAP;
    return spot;
  });
}

/** Platz, den die Zeichen einer Karte rechts brauchen (ohne den Rand der Karte). */
export function actionsWidth(n: ActionInfo) {
  const actions = actionList(n);
  return actions.length === 0 ? 0 : actionsSpan(n, actions) + ACTION_RIGHT;
}

/** Welches Zeichen liegt an dieser Stelle der Karte? Etwas grosszügiger als das Zeichen selbst. */
export function actionAt(n: LayoutNode, x: number, y: number): CardAction | null {
  const slop = ACTION_GAP / 2;
  for (const spot of cardActions(n)) {
    if (x >= spot.x - slop && x <= spot.x + spot.w + slop && y >= spot.y - slop && y <= spot.y + ACTION_SIZE + slop) {
      return spot.action;
    }
  }
  return null;
}

export function actionLabel(n: LayoutNode, action: CardAction): string {
  if (action === "add") return `Unterknoten unter «${n.title}» hinzufügen`;
  if (action === "fold") {
    if (!n.folded) return "Zuklappen: Unterknoten ausblenden";
    return n.hiddenCount === 1
      ? "Aufklappen: 1 verborgenen Unterknoten zeigen"
      : `Aufklappen: ${n.hiddenCount} verborgene Unterknoten zeigen`;
  }
  const parent = n.parentTask?.title ?? "";
  if (n.check === "done") return `In der Checkliste von «${parent}» abgehakt`;
  if (n.check === "open") return `Steht in der Checkliste von «${parent}»`;
  return `Als Checklistenpunkt in «${parent}» eintragen`;
}

export function layoutBoard(
  board: Board,
  nodes: MindNode[],
  taskByNode: Map<number, Task>,
  taskCount: number,
  preferredWidth: (n: LayoutNode) => number,
  /** Zugeklappte Knoten: Ihre Unterknoten werden nicht angezeigt. */
  collapsed: ReadonlySet<number> = new Set(),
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
    parentTask: null,
    check: null,
    childCount: children.get(null)?.length ?? 0,
    folded: false,
    hiddenCount: 0,
    x: LEFT,
    y: 0,
    w: ROOT_W,
    h: ROOT_H,
  };
  const result: LayoutNode[] = [root];
  const visited = new Set<number>();

  /** Alle Knoten unter einem Knoten (für die Zahl auf zugeklappten Karten). */
  function countBelow(id: number): number {
    const seen = new Set<number>([id]);
    const stack = [...(children.get(id) ?? [])];
    while (stack.length > 0) {
      const n = stack.pop()!;
      if (seen.has(n.id)) continue;
      seen.add(n.id);
      stack.push(...(children.get(n.id) ?? []));
    }
    return seen.size - 1;
  }

  // 1) Tiefe und Reihenfolge bestimmen (Zyklen und verwaiste Knoten abfangen).
  //    parentTask: der Task des nächsten Vorfahren, der einen hat (für das Checklisten-Zeichen).
  function collect(parentId: number | null, parentKey: string, depth: number, parentTask: Task | null) {
    for (const n of children.get(parentId) ?? []) {
      if (visited.has(n.id)) continue;
      visited.add(n.id);
      const task = taskByNode.get(n.id) ?? null;
      const kind: NodeKind = depth === 1 ? "branch" : "leaf";
      const childCount = children.get(n.id)?.length ?? 0;
      const folded = childCount > 0 && collapsed.has(n.id);
      result.push({
        key: nodeKey(n.id),
        kind,
        nodeId: n.id,
        boardId: board.id,
        parentKey,
        depth,
        title: n.title,
        task,
        parentTask,
        check: parentTask ? checklistState(parentTask, n.title) : null,
        childCount,
        folded,
        hiddenCount: folded ? countBelow(n.id) : 0,
        x: 0,
        y: 0,
        w: 0,
        h: nodeHeight(kind),
      });
      if (!folded) collect(n.id, nodeKey(n.id), depth + 1, task ?? parentTask);
    }
  }
  collect(null, root.key, 1, null);

  // 2) Spaltenbreiten je Tiefe
  const widthByDepth = new Map<number, number>([[0, ROOT_W]]);
  for (const n of result) {
    if (n.depth === 0) continue;
    const pref = preferredWidth(n);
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
