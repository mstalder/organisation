import type { MindNode, NodeMove } from "@/lib/types";

// Reihenfolge und Zweige der Mindmap-Knoten, dazu das Verschieben und Kopieren von einem oder mehreren Knoten (ohne React
// und three.js).
// Die move…-Funktionen ändern nichts, sie liefern die neuen Stellen. Eine leere Liste heisst: geht dort nicht oder
// ändert nichts. Alle Knoten in ids gehören zur selben Mindmap.

/** Alle Knoten unterhalb eines Knotens. */
export function descendantIds(nodes: MindNode[], rootId: number): Set<number> {
  const children = new Map<number, number[]>();
  for (const n of nodes) {
    if (n.parentId === null) continue;
    const list = children.get(n.parentId);
    if (list) list.push(n.id);
    else children.set(n.parentId, [n.id]);
  }
  const out = new Set<number>();
  const stack = [rootId];
  while (stack.length > 0) {
    for (const child of children.get(stack.pop()!) ?? []) {
      if (out.has(child)) continue;
      out.add(child);
      stack.push(child);
    }
  }
  return out;
}

/** Reihenfolge von Geschwistern in der Mindmap (so sortiert auch layoutBoard). */
const bySlot = (a: MindNode, b: MindNode) => a.position - b.position || a.id - b.id;

function siblingsOf(nodes: MindNode[], boardId: number, parentId: number | null) {
  return nodes.filter((n) => n.boardId === boardId && n.parentId === parentId).sort(bySlot);
}

/** Die Knoten aus ids, wie die Mindmap sie zeigt: von oben nach unten, ohne die in zugeklappten Zweigen. */
export function visibleInOrder(
  nodes: MindNode[],
  boardId: number,
  ids: ReadonlySet<number>,
  collapsed: ReadonlySet<number>,
): MindNode[] {
  const children = new Map<number | null, MindNode[]>();
  for (const n of nodes) {
    if (n.boardId !== boardId) continue;
    const list = children.get(n.parentId);
    if (list) list.push(n);
    else children.set(n.parentId, [n]);
  }
  const out: MindNode[] = [];
  const visit = (parentId: number | null) => {
    for (const n of (children.get(parentId) ?? []).sort(bySlot)) {
      if (ids.has(n.id)) out.push(n);
      if (!collapsed.has(n.id)) visit(n.id);
    }
  };
  visit(null);
  return out;
}

/** Steht der Knoten selbst oder einer seiner Vorfahren in der Menge? */
function isWithin(byId: ReadonlyMap<number, MindNode>, id: number | null, ids: ReadonlySet<number>) {
  const seen = new Set<number>();
  for (let cur = id; cur !== null && !seen.has(cur); cur = byId.get(cur)?.parentId ?? null) {
    if (ids.has(cur)) return true;
    seen.add(cur);
  }
  return false;
}

/** Ohne Knoten, die unter einem anderen der Liste hängen: Sie wandern mit dessen Zweig mit. */
function branchTops(byId: ReadonlyMap<number, MindNode>, ids: readonly number[]): MindNode[] {
  const chosen = new Set(ids);
  return ids.flatMap((id) => byId.get(id) ?? []).filter((n) => !isWithin(byId, n.parentId, chosen));
}

const indexById = (nodes: MindNode[]) => new Map(nodes.map((n) => [n.id, n]));
const idSet = (nodes: MindNode[]) => new Set(nodes.map((n) => n.id));
const sameOrder = (a: MindNode[], b: MindNode[]) => a.length === b.length && a.every((n, i) => n === b[i]);

/**
 * Neue Stellen für die Reihenfolge `order` unter parentId. Meist genügt es, den verschobenen Knoten Positionen zwischen
 * ihren Nachbarn zu geben; ist dort kein Platz (z. B. gleiche Positionen), wird die ganze Reihe neu durchnummeriert.
 */
function renumber(order: MindNode[], parentId: number | null, moving: ReadonlySet<number>): NodeMove[] {
  const positions = order.map((n) => n.position);
  for (let start = 0; start < order.length; start++) {
    if (!moving.has(order[start].id)) continue;
    let end = start;
    while (end < order.length && moving.has(order[end].id)) end++;
    const count = end - start;
    const prev = start > 0 ? positions[start - 1] : null;
    const next = end < order.length ? positions[end] : null;
    for (let i = 0; i < count; i++) {
      if (prev !== null && next !== null) positions[start + i] = prev + ((next - prev) * (i + 1)) / (count + 1);
      else if (prev !== null) positions[start + i] = prev + i + 1;
      else positions[start + i] = (next ?? count + 1) - count + i;
    }
    start = end;
  }
  // Gleiche Positionen stören nur neben einem verschobenen Knoten, sonst entscheidet wie bisher die ID.
  const fits = positions.every((position, i) => {
    if (i === 0 || position > positions[i - 1]) return true;
    return position === positions[i - 1] && !moving.has(order[i].id) && !moving.has(order[i - 1].id);
  });
  return order.flatMap((n, i): NodeMove[] => {
    const position = fits ? positions[i] : i + 1;
    if (n.parentId !== parentId) return [{ id: n.id, parentId, position }];
    return n.position === position ? [] : [{ id: n.id, position }];
  });
}

/**
 * Hängt die Knoten unter parentId ein (null: direkt am Board), nach dessen bisherigen Unterknoten und in der
 * Reihenfolge von ids. Knoten, die schon dort hängen, bleiben an ihrer Stelle.
 */
export function moveInto(nodes: MindNode[], ids: readonly number[], parentId: number | null): NodeMove[] {
  const byId = indexById(nodes);
  const tops = branchTops(byId, ids);
  if (isWithin(byId, parentId, idSet(tops))) return [];
  const joining = tops.filter((n) => n.parentId !== parentId);
  if (joining.length === 0) return [];
  return renumber([...siblingsOf(nodes, joining[0].boardId, parentId), ...joining], parentId, idSet(joining));
}

/** Reiht die Knoten in der Reihenfolge von ids vor bzw. nach einem anderen ein, auch unter einem anderen Elternknoten. */
export function moveBeside(
  nodes: MindNode[],
  ids: readonly number[],
  targetId: number,
  zone: "before" | "after",
): NodeMove[] {
  const byId = indexById(nodes);
  const target = byId.get(targetId);
  const tops = branchTops(byId, ids);
  const moving = idSet(tops);
  if (!target || tops.length === 0 || isWithin(byId, targetId, moving)) return [];
  const current = siblingsOf(nodes, target.boardId, target.parentId);
  const order = current.filter((n) => !moving.has(n.id));
  order.splice(order.indexOf(target) + (zone === "after" ? 1 : 0), 0, ...tops);
  return sameOrder(order, current) ? [] : renumber(order, target.parentId, moving);
}

/** Schiebt die Knoten unter ihren Geschwistern eins nach oben (-1) bzw. unten (1). Wer schon am Rand steht, bleibt dort. */
export function moveByOne(nodes: MindNode[], ids: readonly number[], dir: -1 | 1): NodeMove[] {
  const tops = branchTops(indexById(nodes), ids);
  const moving = idSet(tops);
  const parents = new Set(tops.map((n) => n.parentId));
  return [...parents].flatMap((parentId) => {
    const current = siblingsOf(nodes, tops[0].boardId, parentId);
    const order = [...current];
    if (dir > 0) order.reverse();
    for (let i = 1; i < order.length; i++) {
      if (moving.has(order[i].id) && !moving.has(order[i - 1].id)) [order[i - 1], order[i]] = [order[i], order[i - 1]];
    }
    if (dir > 0) order.reverse();
    return sameOrder(order, current) ? [] : renumber(order, parentId, moving);
  });
}

/** Die Knoten an ihren neuen Stellen. */
export function withMoves(nodes: MindNode[], moves: readonly NodeMove[]): MindNode[] {
  const byId = new Map(moves.map((m) => [m.id, m]));
  return nodes.map((n) => {
    const move = byId.get(n.id);
    if (!move) return n;
    const moved = move.parentId !== undefined && move.parentId !== n.parentId;
    return { ...n, ...move, addedAt: moved ? null : n.addedAt };
  });
}

/** Neuer Knoten in einer Liste. under: Stelle seines Elternknotens in derselben Liste, null bei den obersten. */
export interface Branch {
  under: number | null;
  title: string;
}

/** Kopie eines Knotens. */
export interface NodeCopy extends Branch {
  /** Das Original. */
  id: number;
}

/** Kopiert die Knoten mit allem, was darunter hängt: Eltern vor ihren Unterknoten, Geschwister in ihrer Reihenfolge. */
export function copyBranches(nodes: MindNode[], ids: readonly number[]): NodeCopy[] {
  const out: NodeCopy[] = [];
  const add = (node: MindNode, under: number | null) => {
    const index = out.push({ id: node.id, under, title: node.title }) - 1;
    for (const child of siblingsOf(nodes, node.boardId, node.id)) add(child, index);
  };
  for (const top of branchTops(indexById(nodes), ids)) add(top, null);
  return out;
}

/**
 * Die Liste als neue Knoten mit den IDs aus ids. Die obersten kommen unter parentId (null: direkt ans Board), gleich
 * nach dem Unterknoten afterId oder ohne diesen zuunterst.
 */
export function placeBranches(
  nodes: MindNode[],
  branches: readonly Branch[],
  ids: readonly number[],
  { boardId, parentId, afterId }: { boardId: number; parentId: number | null; afterId?: number },
): MindNode[] {
  const siblings = siblingsOf(nodes, boardId, parentId);
  const index = afterId === undefined ? siblings.length : siblings.findIndex((n) => n.id === afterId) + 1;
  const prev = siblings[index - 1]?.position ?? 0;
  const next = siblings[index]?.position;
  const tops = branches.filter((b) => b.under === null).length;
  const gap = next === undefined ? 1 : (next - prev) / (tops + 1);
  let top = 0;
  return branches.map(({ under, title }, i) => ({
    id: ids[i],
    boardId,
    parentId: under === null ? parentId : ids[under],
    title,
    position: under === null ? prev + gap * ++top : i,
    addedAt: null,
    todo: null,
    todoDoneAt: null,
  }));
}

/** Die Kopien als Text: eine Zeile pro Knoten, Unterknoten mit «- » eingerückt. */
export function copiesAsText(copies: readonly NodeCopy[]): string {
  const depths: number[] = [];
  const lines = copies.map(({ under, title }) => {
    const depth = under === null ? 0 : depths[under] + 1;
    depths.push(depth);
    return depth === 0 ? title : `${"  ".repeat(depth - 1)}- ${title}`;
  });
  return lines.join("\n");
}
