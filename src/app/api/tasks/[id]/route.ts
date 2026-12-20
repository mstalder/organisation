import {
  finite,
  has,
  HttpError,
  idParam,
  integer,
  isoDateOrNull,
  longText,
  nullableInteger,
  readJson,
  requireUser,
  route,
  status,
  text,
} from "@/lib/http";
import { boardAccess, deleteTask, loadState, taskAccess, updateTask, type TaskPatch } from "@/lib/repo";
import { DESCRIPTION_MAX, type ChecklistItem } from "@/lib/types";

type Ctx = RouteContext<"/api/tasks/[id]">;

function checklist(value: unknown): ChecklistItem[] {
  if (!Array.isArray(value) || value.length > 100) throw new HttpError(400, "Checkliste ist ungültig");
  return value.map((entry) => {
    const item = entry as Partial<ChecklistItem> | null;
    if (!item || typeof item.id !== "string" || item.id.length > 64 || typeof item.done !== "boolean") {
      throw new HttpError(400, "Checkliste ist ungültig");
    }
    return { id: item.id, text: text(item.text, "Checklistenpunkt", { max: 300 }), done: item.done };
  });
}

export const PATCH = route<Ctx>(async (req, ctx) => {
  const user = await requireUser();
  const id = await idParam(ctx);
  await taskAccess(user, id);
  const body = await readJson(req);
  const patch: TaskPatch = {};
  if (has(body, "title")) patch.title = text(body.title, "Titel", { max: 160 });
  if (has(body, "description")) patch.description = longText(body.description, "Beschreibung", DESCRIPTION_MAX);
  if (has(body, "status")) patch.status = status(body.status);
  if (has(body, "position")) patch.position = finite(body.position, "Position");
  if (has(body, "dueDate")) patch.dueDate = isoDateOrNull(body.dueDate, "Fälligkeitsdatum");
  if (has(body, "checklist")) patch.checklist = checklist(body.checklist);
  if (has(body, "nodeId")) patch.nodeId = nullableInteger(body.nodeId, "Mindmap-Knoten");
  if (has(body, "boardId")) patch.boardId = integer(body.boardId, "Board");
  if (has(body, "assigneeId")) patch.assigneeId = nullableInteger(body.assigneeId, "Zuständig");
  // In ein anderes Board verschieben geht nur, wenn man auch dieses sieht.
  if (patch.boardId !== undefined) await boardAccess(user, patch.boardId);

  const item = await updateTask(id, patch, user.id);
  return Response.json({ item, state: await loadState(user) });
});

export const DELETE = route<Ctx>(async (_req, ctx) => {
  const user = await requireUser();
  const id = await idParam(ctx);
  await taskAccess(user, id);
  await deleteTask(id);
  return Response.json({ state: await loadState(user) });
});
