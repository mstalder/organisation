import { finite, has, hexColor, HttpError, idParam, letter, readJson, requireUser, route, text, userIds } from "@/lib/http";
import { boardAccess, deleteBoard, loadState, setBoardMembers, updateBoard } from "@/lib/repo";
import { canManageBoard } from "@/lib/types";

type Ctx = RouteContext<"/api/boards/[id]">;

export const PATCH = route<Ctx>(async (req, ctx) => {
  const user = await requireUser();
  const id = await idParam(ctx);
  const board = await boardAccess(user, id);
  const body = await readJson(req);
  const memberIds = has(body, "memberIds") ? userIds(body.memberIds) : undefined;
  if (memberIds && !canManageBoard(user, board)) {
    throw new HttpError(403, "Wer das Board sieht, legen Admins und die Person fest, die es angelegt hat.");
  }
  const patch = {
    title: has(body, "title") ? text(body.title, "Titel", { max: 80 }) : undefined,
    letter: has(body, "letter") ? letter(body.letter) : undefined,
    color: has(body, "color") ? hexColor(body.color) : undefined,
    position: has(body, "position") ? finite(body.position, "Position") : undefined,
  };
  if (Object.values(patch).some((v) => v !== undefined)) await updateBoard(id, patch);
  if (memberIds) await setBoardMembers(id, memberIds);
  return Response.json({ state: await loadState(user) });
});

export const DELETE = route<Ctx>(async (_req, ctx) => {
  const user = await requireUser();
  const id = await idParam(ctx);
  await boardAccess(user, id);
  await deleteBoard(id);
  return Response.json({ state: await loadState(user) });
});
