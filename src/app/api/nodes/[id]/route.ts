import { finite, has, HttpError, idParam, nullableInteger, readJson, requireUser, route, text } from "@/lib/http";
import { deleteNode, loadState, nodeAccess, updateNode } from "@/lib/repo";
import type { NodeTodo } from "@/lib/types";

type Ctx = RouteContext<"/api/nodes/[id]">;

function todo(value: unknown): NodeTodo | null {
  if (value !== null && value !== "open" && value !== "done") throw new HttpError(400, "Knoten-Task ist ungültig");
  return value;
}

export const PATCH = route<Ctx>(async (req, ctx) => {
  const user = await requireUser();
  const id = await idParam(ctx);
  await nodeAccess(user, id);
  const body = await readJson(req);
  // Ein neuer Titel benennt auch den verknüpften Task um. parentId und position schicken nur noch offene Tabs mit
  // einer älteren Version; verschoben wird sonst mit PATCH /api/nodes.
  await updateNode(
    id,
    {
      title: has(body, "title") ? text(body.title, "Titel", { max: 160 }) : undefined,
      parentId: has(body, "parentId") ? nullableInteger(body.parentId, "Übergeordneter Knoten") : undefined,
      position: has(body, "position") ? finite(body.position, "Position") : undefined,
      // Knoten-Task: "open" und "done" kennzeichnen den Knoten, null nimmt das Kästchen weg.
      todo: has(body, "todo") ? todo(body.todo) : undefined,
    },
    user.id,
  );
  return Response.json({ state: await loadState(user) });
});

export const DELETE = route<Ctx>(async (req, ctx) => {
  const user = await requireUser();
  const id = await idParam(ctx);
  await nodeAccess(user, id);
  // ?tasks=delete löscht die verknüpften Tasks des Knotens und seiner Unterknoten mit.
  const deleteTasks = new URL(req.url).searchParams.get("tasks") === "delete";
  await deleteNode(id, deleteTasks);
  return Response.json({ state: await loadState(user) });
});
