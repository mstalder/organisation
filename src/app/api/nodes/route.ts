import { integer, nullableInteger, readJson, requireUser, route, text } from "@/lib/http";
import { boardAccess, createNode, loadState } from "@/lib/repo";

export const POST = route(async (req) => {
  const user = await requireUser();
  const body = await readJson(req);
  const boardId = integer(body.boardId, "Board");
  await boardAccess(user, boardId);
  const item = await createNode({
    boardId,
    parentId: nullableInteger(body.parentId ?? null, "Übergeordneter Knoten"),
    title: text(body.title, "Titel", { max: 120 }),
  });
  return Response.json({ item, state: await loadState(user) }, { status: 201 });
});
