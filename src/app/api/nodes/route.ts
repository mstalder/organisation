import { finite, has, HttpError, integer, nullableInteger, readJson, requireUser, route, text } from "@/lib/http";
import { boardAccess, createNode, loadState, moveNodes } from "@/lib/repo";
import type { NodeMove } from "@/lib/types";

export const POST = route(async (req) => {
  const user = await requireUser();
  const body = await readJson(req);
  const boardId = integer(body.boardId, "Board");
  await boardAccess(user, boardId);
  const item = await createNode({
    boardId,
    parentId: nullableInteger(body.parentId ?? null, "Übergeordneter Knoten"),
    title: text(body.title, "Titel", { max: 160 }),
  });
  return Response.json({ item, state: await loadState(user) }, { status: 201 });
});

function nodeMoves(value: unknown): NodeMove[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > 1000) throw new HttpError(400, "Knotenliste ist ungültig");
  const moves = value.map((entry): NodeMove => {
    const move = entry as Record<string, unknown> | null;
    if (!move || typeof move !== "object") throw new HttpError(400, "Knotenliste ist ungültig");
    return {
      id: integer(move.id, "Knoten"),
      position: finite(move.position, "Position"),
      ...(has(move, "parentId") ? { parentId: nullableInteger(move.parentId, "Übergeordneter Knoten") } : {}),
    };
  });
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
