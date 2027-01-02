import { checklistState, type ChecklistState } from "@/lib/checklist";
import type { Progress } from "@/lib/progress";
import type { Board, MindNode, NodeLink, NodeTodo, Task } from "@/lib/types";
import { mirrorKey, nodeKey, rootKey, type CardAction } from "./keys";

// Baum-Layout einer Mindmap wie im Mockup: Wurzel links, Äste in der Mitte, Blätter rechts.
// Koordinaten in "Pixeln" relativ zur linken oberen Ecke der Ebene (y nach unten).

export type NodeKind = "root" | "branch" | "leaf" | "mirror";

export interface LayoutNode {
  key: string;
  kind: NodeKind;
  /** Der Knoten dieser Karte (null bei der Wurzel und bei Spiegeln). */
  nodeId: number | null;
  /** Nur bei Spiegeln: der gezeigte Knoten und die Verbindung, zu der die Karte gehört. */
  mirror: { nodeId: number; linkId: number } | null;
  boardId: number;
  parentKey: string | null;
  depth: number;
  title: string;
  task: Task | null;
  /** Knoten-Task: Kästchen zum Abhaken vor dem Titel (null: keiner, auch bei Spiegeln). */
  todo: NodeTodo | null;
  /** Task des nächsten darüberliegenden Knotens mit Task: In dessen Checkliste lässt sich der Knoten eintragen. */
  parentTask: Task | null;
  /** Stand des Knotens in dieser Checkliste (null, wenn es keinen übergeordneten Task gibt). */
  check: ChecklistState | null;
  /** So viele Spiegel dieses Knotens gibt es. */
  mirrorCount: number;
  /** Ganz oder teilweise erledigt, bei Spiegeln wie das Original (null: noch nichts). */
  progress: Progress | null;
  /** Anzahl direkter Unterknoten und Spiegel darunter (auch wenn zugeklappt). */
  childCount: number;
  /** Zugeklappt: Die Unterknoten sind ausgeblendet. */
  folded: boolean;
  /** Zugeklappt: So viele Knoten liegen darunter verborgen (alle Ebenen, bei Spiegeln nur die nächste). */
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

/** Knoten und Verbindungen aller Boards zum Nachschlagen: Ein Spiegel zeigt auch Knoten aus anderen Boards. */
export interface MindGraph {
  byId: ReadonlyMap<number, MindNode>;
  byBoard: ReadonlyMap<number, readonly MindNode[]>;
  /** Knoten direkt an der Wurzel, je Board. */
  tops: ReadonlyMap<number, readonly MindNode[]>;
  children: ReadonlyMap<number, readonly MindNode[]>;
  /** Verbindungen, deren Spiegel unter diesem Knoten stehen. */
  linksFrom: ReadonlyMap<number, readonly NodeLink[]>;
  /** Verbindungen, die diesen Knoten spiegeln. */
  linksTo: ReadonlyMap<number, readonly NodeLink[]>;
}

export function buildGraph(nodes: MindNode[], links: NodeLink[]): MindGraph {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const byBoard = new Map<number, MindNode[]>();
  const tops = new Map<number, MindNode[]>();
  const children = new Map<number, MindNode[]>();
  const linksFrom = new Map<number, NodeLink[]>();
  const linksTo = new Map<number, NodeLink[]>();
  const push = <T>(map: Map<number, T[]>, key: number, value: T) => {
    const list = map.get(key);
    if (list) list.push(value);
    else map.set(key, [value]);
  };
  for (const n of [...nodes].sort((a, b) => a.position - b.position || a.id - b.id)) {
    push(byBoard, n.boardId, n);
    // Verwaiste Knoten hängen direkt an der Wurzel.
    if (n.parentId !== null && byId.get(n.parentId)?.boardId === n.boardId) push(children, n.parentId, n);
    else push(tops, n.boardId, n);
  }
  for (const link of links) {
    if (!byId.has(link.fromId) || !byId.has(link.toId)) continue;
    push(linksFrom, link.fromId, link);
    push(linksTo, link.toId, link);
  }
  return { byId, byBoard, tops, children, linksFrom, linksTo };
}

const ROOT_W = 136;
const ROOT_H = 52;
const BRANCH_H = 36;
const LEAF_H = 40;
const MIRROR_H = 34;
const SLOT = 50;
const TOP = 46;
const LEFT = 14;
const GROUP_GAP = 8;
const EMPTY_HINT_W = 230;

/** Abstand zwischen zwei Karten derselben Spalte; Spiegel stehen etwas enger. */
const GAP_Y = SLOT - LEAF_H;
const MIRROR_GAP_Y = 8;

/** Zeilenhöhe des Titels je Kartenart (passend zur Schrift in textures.ts). */
export function lineHeight(kind: NodeKind) {
  return kind === "branch" ? 17 : 16;
}

/** Kartenhöhe für einen Titel mit so vielen Zeilen; mit einer Zeile (Wurzel: zwei) bleibt es die Grundhöhe. */
export function cardHeight(kind: NodeKind, lines: number) {
  const text = Math.max(1, lines) * lineHeight(kind);
  if (kind === "root") return Math.max(ROOT_H, text + 20);
  if (kind === "branch") return Math.max(BRANCH_H, text + 19);
  if (kind === "mirror") return Math.max(MIRROR_H, text + 18);
  return Math.max(LEAF_H, text + 24);
}

/** Höhe einer Karte samt Abstand zur nächsten. */
const heightWithGap = (n: LayoutNode) => n.h + (n.kind === "mirror" ? MIRROR_GAP_Y : GAP_Y);

// --- Zeichen auf den Karten (Spiegel, Checkliste, «+», Zu-/Aufklappen), rechts aussen --------

export const ACTION_SIZE = 20;
const ACTION_GAP = 4;
const ACTION_RIGHT = 7;
/** Zusätzliche Breite je weitere Ziffer in der Zahl eines zugeklappten Knotens. */
const DIGIT_W = 7;
/** Kette mit der Anzahl Spiegel: Breite ohne die Ziffern. */
const CHAIN_W = 25;

type ActionInfo = Pick<LayoutNode, "kind" | "todo" | "check" | "mirrorCount" | "childCount" | "folded" | "hiddenCount">;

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
  const list: CardAction[] = [];
  if (n.kind === "mirror") list.push("origin");
  else {
    if (n.mirrorCount > 0) list.push("mirrors");
    // Ein Knoten-Task hat schon ein Kästchen: Ein zweites gibt es nur, wenn er bereits in der Checkliste steht.
    if (n.check && !(n.todo && n.check === "add")) list.push("check");
    list.push("add");
  }
  if (n.childCount > 0) list.push("fold");
  return list;
}

function actionWidth(n: ActionInfo, action: CardAction) {
  if (action === "mirrors") return CHAIN_W + String(n.mirrorCount).length * DIGIT_W;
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

/** Mitte des ersten Zeichens vor dem Titel. */
export const MARK_X = 17;

/** Gibt es dieses Zeichen auf der Karte? */
export function hasAction(n: LayoutNode, action: CardAction) {
  return action === "todo" ? n.todo !== null : actionList(n).includes(action);
}

/** Welches Zeichen liegt an dieser Stelle der Karte? Etwas grosszügiger als das Zeichen selbst. */
export function actionAt(n: LayoutNode, x: number, y: number): CardAction | null {
  const slop = ACTION_GAP / 2;
  const reach = ACTION_SIZE / 2 + slop;
  if (n.todo && Math.abs(x - MARK_X) <= reach && Math.abs(y - n.h / 2) <= reach) return "todo";
  for (const spot of cardActions(n)) {
    if (x >= spot.x - slop && x <= spot.x + spot.w + slop && y >= spot.y - slop && y <= spot.y + ACTION_SIZE + slop) {
      return spot.action;
    }
  }
  return null;
}

export function actionLabel(n: LayoutNode, action: CardAction): string {
  if (action === "add") return `Unterknoten unter «${n.title}» hinzufügen`;
  if (action === "todo") return n.todo === "done" ? `«${n.title}» wieder öffnen` : `«${n.title}» abhaken`;
  if (action === "origin") return `Zum Original «${n.title}» springen`;
  if (action === "mirrors") {
    return n.mirrorCount === 1
      ? `Zum Spiegel von «${n.title}» springen`
      : `Der Reihe nach zu den ${n.mirrorCount} Spiegeln von «${n.title}» springen`;
  }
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

/** Erklärt das Zeichen «teilweise erledigt», leer bei allen anderen Karten. */
export function progressLabel({ progress }: LayoutNode): string {
  if (progress?.state !== "partial") return "";
  if (progress.open === 0) return "Teilweise erledigt: Darunter ist alles erledigt, nur der Knoten selbst ist noch offen";
  return `Teilweise erledigt: Darunter ${progress.open === 1 ? "ist noch 1 Punkt" : `sind noch ${progress.open} Punkte`} offen`;
}

/** Werte, die nur einzelne Karten haben. Lage und Grösse kommen erst in den Schritten 2 bis 4 dazu. */
const PLAIN = {
  nodeId: null,
  mirror: null,
  task: null,
  todo: null,
  parentTask: null,
  check: null,
  mirrorCount: 0,
  progress: null,
  childCount: 0,
  folded: false,
  hiddenCount: 0,
  x: 0,
  y: 0,
  w: 0,
  h: 0,
};

export interface LayoutInput {
  board: Board;
  graph: MindGraph;
  taskByNode: ReadonlyMap<number, Task>;
  progress: ReadonlyMap<number, Progress>;
  taskCount: number;
  /** Zugeklappte Knoten: Ihre Unterknoten werden nicht angezeigt. */
  collapsed: ReadonlySet<number>;
  /** Aufgeklappte Spiegel (Schlüssel der Karte): Sie zeigen auch die Unterknoten ihres Originals. */
  openMirrors: ReadonlySet<string>;
  preferredWidth(n: LayoutNode): number;
  /** Zeilen, die der Titel bei der Breite n.w braucht (lange Titel brechen um, statt abgeschnitten zu werden). */
  lineCount(n: LayoutNode): number;
}

export function layoutBoard(input: LayoutInput): BoardLayout {
  const { board, graph, taskByNode, progress, taskCount, collapsed, openMirrors, preferredWidth, lineCount } = input;
  const boardId = board.id;
  const tops = graph.tops.get(boardId) ?? [];
  const root: LayoutNode = {
    ...PLAIN,
    key: rootKey(boardId),
    kind: "root",
    boardId,
    parentKey: null,
    depth: 0,
    title: board.title,
    childCount: tops.length,
    x: LEFT,
    w: ROOT_W,
    h: ROOT_H,
  };
  const result: LayoutNode[] = [root];
  const visited = new Set<number>();

  /** Alle Knoten und Spiegel unter einem Knoten (für die Zahl auf zugeklappten Karten). */
  function countBelow(id: number): number {
    const seen = new Set([id]);
    let mirrors = 0;
    for (const cur of seen) {
      mirrors += graph.linksFrom.get(cur)?.length ?? 0;
      for (const n of graph.children.get(cur) ?? []) seen.add(n.id);
    }
    return seen.size - 1 + mirrors;
  }

  // 1) Tiefe und Reihenfolge bestimmen (Zyklen abfangen).
  //    parentTask: der Task des nächsten Vorfahren, der einen hat (für das Checklisten-Zeichen).
  function collect(nodes: readonly MindNode[], parentKey: string, depth: number, parentTask: Task | null) {
    for (const n of nodes) {
      if (visited.has(n.id)) continue;
      visited.add(n.id);
      const key = nodeKey(n.id);
      const task = taskByNode.get(n.id) ?? null;
      const children = graph.children.get(n.id) ?? [];
      const links = graph.linksFrom.get(n.id) ?? [];
      const childCount = children.length + links.length;
      const folded = childCount > 0 && collapsed.has(n.id);
      result.push({
        ...PLAIN,
        key,
        kind: depth === 1 ? "branch" : "leaf",
        nodeId: n.id,
        boardId,
        parentKey,
        depth,
        title: n.title,
        task,
        todo: task ? null : n.todo,
        parentTask,
        check: parentTask ? checklistState(parentTask, n.title) : null,
        mirrorCount: graph.linksTo.get(n.id)?.length ?? 0,
        progress: progress.get(n.id) ?? null,
        childCount,
        folded,
        hiddenCount: folded ? countBelow(n.id) : 0,
      });
      if (folded) continue;
      collect(children, key, depth + 1, task ?? parentTask);
      for (const link of links) addMirror(mirrorKey(link.id), link.toId, link.id, key, depth + 1);
    }
  }

  /** Spiegelknoten; aufgeklappt folgen die Unterknoten des Originals, ebenfalls als Spiegel. */
  function addMirror(key: string, nodeId: number, linkId: number, parentKey: string, depth: number) {
    const children = graph.children.get(nodeId) ?? [];
    const folded = children.length > 0 && !openMirrors.has(key);
    result.push({
      ...PLAIN,
      key,
      kind: "mirror",
      mirror: { nodeId, linkId },
      boardId,
      parentKey,
      depth,
      title: graph.byId.get(nodeId)?.title ?? "",
      progress: progress.get(nodeId) ?? null,
      childCount: children.length,
      folded,
      hiddenCount: folded ? children.length : 0,
    });
    if (folded) return;
    for (const child of children) addMirror(`${key}/${child.id}`, child.id, linkId, key, depth + 1);
  }
  collect(tops, root.key, 1, null);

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
  //    Karten entsprechend mehr, Spiegel nur ihre Höhe), Eltern werden über ihren Kindern zentriert.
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
    const own = n.kind === "root" ? 0 : Math.max(n.kind === "mirror" ? 0 : SLOT, heightWithGap(n));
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
        const half = heightWithGap(n) / 2;
        center = Math.min(Math.max(center, top + half), top + ext - half);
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
