import { finite, has, idParam, nullableInteger, readJson, requireUser, route, text } from "@/lib/http";
import { deleteNode, loadState, updateNode } from "@/lib/repo";

type Ctx = RouteContext<"/api/nodes/[id]">;

export const PATCH = route<Ctx>(async (req, ctx) => {
  await requireUser();
  const id = await idParam(ctx);
  const body = await readJson(req);
  await updateNode(id, {
    title: has(body, "title") ? text(body.title, "Titel", { max: 120 }) : undefined,
    parentId: has(body, "parentId") ? nullableInteger(body.parentId, "Übergeordneter Knoten") : undefined,
    position: has(body, "position") ? finite(body.position, "Position") : undefined,
  });
  return Response.json({ state: await loadState() });
});

export const DELETE = route<Ctx>(async (_req, ctx) => {
  await requireUser();
  await deleteNode(await idParam(ctx));
  return Response.json({ state: await loadState() });
});
