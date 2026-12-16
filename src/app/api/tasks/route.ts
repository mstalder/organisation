import { finite, has, integer, isoDateOrNull, longText, nullableInteger, readJson, requireUser, route, status, text } from "@/lib/http";
import { createTask, loadState } from "@/lib/repo";

export const POST = route(async (req) => {
  const user = await requireUser();
  const body = await readJson(req);
  const nodeId = nullableInteger(body.nodeId ?? null, "Mindmap-Knoten");
  const item = await createTask(
    {
      boardId: integer(body.boardId, "Board"),
      nodeId,
      title: text(body.title, "Titel", { max: 160 }),
      status: has(body, "status") ? status(body.status) : "ideen",
      position: has(body, "position") && body.position !== null ? finite(body.position, "Position") : null,
      description: has(body, "description") ? longText(body.description, "Beschreibung", 5000) : "",
      dueDate: has(body, "dueDate") ? isoDateOrNull(body.dueDate, "Fälligkeitsdatum") : null,
      // Ohne Angabe gehört ein Task aus der Mindmap der Person, die ihn anlegt.
      assigneeId: has(body, "assigneeId") ? nullableInteger(body.assigneeId, "Zuständig") : nodeId !== null ? user.id : null,
    },
    user.id,
  );
  return Response.json({ item, state: await loadState() }, { status: 201 });
});
