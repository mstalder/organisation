import { finite, has, HttpError, integer, nullableInteger, readJson, requireUser, route, text } from "@/lib/http";
import { boardAccess, createNode, createNodes, loadState, moveNodes } from "@/lib/repo";
import type { NewNode, NodeMove } from "@/lib/types";

const MAX_NODES = 1000;

function entries(value: unknown): Record<string, unknown>[] {
  if (!Array.isArray(value) || value.length === 0) throw new HttpError(400, "Knotenliste ist ungültig");
  if (value.length > MAX_NODES) throw new HttpError(400, `Das sind zu viele Knoten auf einmal (höchstens ${MAX_NODES}).`);
  if (value.some((entry) => !entry || typeof entry !== "object")) throw new HttpError(400, "Knotenliste ist ungültig");
  return value;
}

function newNodes(value: unknown): NewNode[] {
  return entries(value).map((entry, i) => {
    const under = nullableInteger(entry.under, "Übergeordneter Knoten");
    // Nur auf frühere Einträge: So kann in der Liste kein Kreis entstehen.
    if (under !== null && (under < 0 || under >= i)) throw new HttpError(400, "Knotenliste ist ungültig");
    return { under, title: text(entry.title, "Titel", { max: 160 }), position: finite(entry.position, "Position") };
  });
}

/**
 * Legt einen Knoten an: { boardId, parentId, title }. Oder mehrere samt Unterknoten (Kopien), entweder alle oder keinen:
 * { boardId, parentId, nodes: [{ under, title, position }] }.
 */
export const POST = route(async (req) => {
  const user = await requireUser();
  const body = await readJson(req);
  const boardId = integer(body.boardId, "Board");
  await boardAccess(user, boardId);
  const parentId = nullableInteger(body.parentId ?? null, "Übergeordneter Knoten");
  const item = has(body, "nodes")
    ? await createNodes({ boardId, parentId, nodes: newNodes(body.nodes) })
    : await createNode({ boardId, parentId, title: text(body.title, "Titel", { max: 160 }) });
  return Response.json({ item, state: await loadState(user) }, { status: 201 });
});

function nodeMoves(value: unknown): NodeMove[] {
  const moves = entries(value).map(
    (move): NodeMove => ({
      id: integer(move.id, "Knoten"),
      position: finite(move.position, "Position"),
      ...(has(move, "parentId") ? { parentId: nullableInteger(move.parentId, "Übergeordneter Knoten") } : {}),
    }),
  );
  if (new Set(moves.map((m) => m.id)).size < moves.length) throw new HttpError(400, "Knotenliste ist ungültig");
  return moves;
}

/** Verschiebt einen oder mehrere Knoten: { moves: [{ id, position, parentId? }] }. */
export const PATCH = route(async (req) => {
  const user = await requireUser();
  const body = await readJson(req);
  await moveNodes(user, nodeMoves(body.moves));
  return Response.json({ state: await loadState(user) });
});
