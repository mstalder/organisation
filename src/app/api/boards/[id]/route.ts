import { finite, has, hexColor, idParam, letter, readJson, requireUser, route, text } from "@/lib/http";
import { deleteBoard, loadState, updateBoard } from "@/lib/repo";

type Ctx = RouteContext<"/api/boards/[id]">;

export const PATCH = route<Ctx>(async (req, ctx) => {
  await requireUser();
  const id = await idParam(ctx);
  const body = await readJson(req);
  await updateBoard(id, {
    title: has(body, "title") ? text(body.title, "Titel", { max: 80 }) : undefined,
    letter: has(body, "letter") ? letter(body.letter) : undefined,
    color: has(body, "color") ? hexColor(body.color) : undefined,
    position: has(body, "position") ? finite(body.position, "Position") : undefined,
  });
  return Response.json({ state: await loadState() });
});

export const DELETE = route<Ctx>(async (_req, ctx) => {
  await requireUser();
  await deleteBoard(await idParam(ctx));
  return Response.json({ state: await loadState() });
});
