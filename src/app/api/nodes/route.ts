import { integer, nullableInteger, readJson, requireUser, route, text } from "@/lib/http";
import { createNode, loadState } from "@/lib/repo";

export const POST = route(async (req) => {
  await requireUser();
  const body = await readJson(req);
  const item = await createNode({
    boardId: integer(body.boardId, "Board"),
    parentId: nullableInteger(body.parentId ?? null, "Übergeordneter Knoten"),
    title: text(body.title, "Titel", { max: 120 }),
  });
  return Response.json({ item, state: await loadState() }, { status: 201 });
});
