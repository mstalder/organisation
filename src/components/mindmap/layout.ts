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

/** Abstand zwischen zwei Karten derselben Spalte. */
const GAP_Y = SLOT - LEAF_H;

export function nodeHeight(kind: NodeKind) {
  return kind === "root" ? ROOT_H : kind === "branch" ? BRANCH_H : LEAF_H;
}

/** Zeilenhöhe des Titels je Kartenart (passend zur Schrift in textures.ts). */
export function lineHeight(kind: NodeKind) {
  return kind === "branch" ? 17 : 16;
}

/** Kartenhöhe für einen Titel mit so vielen Zeilen; mit einer Zeile (Wurzel: zwei) bleibt es die Grundhöhe. */
export function cardHeight(kind: NodeKind, lines: number) {
  const text = Math.max(1, lines) * lineHeight(kind);
  if (kind === "root") return Math.max(ROOT_H, text + 20);
  if (kind === "branch") return Math.max(BRANCH_H, text + 19);
  return Math.max(LEAF_H, text + 24);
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
  /** Zeilen, die der Titel bei der Breite n.w braucht (lange Titel brechen um, statt abgeschnitten zu werden). */
  lineCount: (n: LayoutNode) => number = () => 1,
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

  // 3) Breite steht fest: Daraus folgen die Zeilen des Titels und damit die Höhe jeder Karte.
  for (const n of result) {
    n.x = xByDepth.get(n.depth)!;
    n.w = widthByDepth.get(n.depth)!;
    n.h = cardHeight(n.kind, lineCount(n));
  }

  // 4) Vertikale Position: Jeder Knoten belegt einen Streifen (mindestens eine Zeile, bei mehrzeiligen
  //    Karten entsprechend mehr), Eltern werden über ihren Kindern zentriert.
  const byKey = new Map(result.map((n) => [n.key, n]));
  const kids = new Map<string, LayoutNode[]>();
  for (const n of result) {
    if (!n.parentKey) continue;
    const list = kids.get(n.parentKey) ?? [];
    list.push(n);
    kids.set(n.parentKey, list);
  }
  const gapAfter = (n: LayoutNode, i: number, count: number) => (n.depth === 0 && i < count - 1 ? GROUP_GAP : 0);
  const extent = new Map<string, number>();
  function measure(n: LayoutNode): number {
    const list = kids.get(n.key) ?? [];
    let sum = 0;
    list.forEach((child, i) => (sum += measure(child) + gapAfter(n, i, list.length)));
    // Die Wurzel steht allein in ihrer Spalte und darf über ihre Äste hinausragen.
    const own = n.kind === "root" ? 0 : Math.max(SLOT, n.h + GAP_Y);
    const e = Math.max(own, sum);
    extent.set(n.key, e);
    return e;
  }
  function place(n: LayoutNode, top: number): number {
    const ext = extent.get(n.key)!;
    const list = kids.get(n.key) ?? [];
    let center = top + ext / 2;
    if (list.length > 0) {
      const sum = list.reduce((acc, child, i) => acc + extent.get(child.key)! + gapAfter(n, i, list.length), 0);
      let y = top + (ext - sum) / 2;
      const centers = list.map((child, i) => {
        const c = place(child, y);
        y += extent.get(child.key)! + gapAfter(n, i, list.length);
        return c;
      });
      center = (centers[0] + centers[centers.length - 1]) / 2;
      // Eine hohe Karte bleibt in ihrem Streifen und ragt nicht in den des Nachbarn.
      if (n.kind !== "root") {
        center = Math.min(Math.max(center, top + (n.h + GAP_Y) / 2), top + ext - (n.h + GAP_Y) / 2);
      }
    }
    n.y = center - n.h / 2;
    return center;
  }

  const empty = result.length === 1;
  let cursor: number;
  if (empty) {
    root.y = TOP;
    cursor = TOP + root.h + 4;
  } else {
    cursor = TOP + measure(root);
    place(root, TOP);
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
