import { finite, has, idParam, nullableInteger, readJson, requireUser, route, text } from "@/lib/http";
import { deleteNode, loadState, updateNode } from "@/lib/repo";

type Ctx = RouteContext<"/api/nodes/[id]">;

export const PATCH = route<Ctx>(async (req, ctx) => {
  const user = await requireUser();
  const id = await idParam(ctx);
  const body = await readJson(req);
  // Ein neuer Titel benennt auch den verknüpften Task um.
  await updateNode(
    id,
    {
      title: has(body, "title") ? text(body.title, "Titel", { max: 120 }) : undefined,
      parentId: has(body, "parentId") ? nullableInteger(body.parentId, "Übergeordneter Knoten") : undefined,
      position: has(body, "position") ? finite(body.position, "Position") : undefined,
    },
    user.id,
  );
  return Response.json({ state: await loadState() });
});

export const DELETE = route<Ctx>(async (req, ctx) => {
  await requireUser();
  // ?tasks=delete löscht die verknüpften Tasks des Knotens und seiner Unterknoten mit.
  const deleteTasks = new URL(req.url).searchParams.get("tasks") === "delete";
  await deleteNode(await idParam(ctx), deleteTasks);
  return Response.json({ state: await loadState() });
});
