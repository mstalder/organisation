import { integer, readJson, requireUser, route } from "@/lib/http";
import { createLink, loadState } from "@/lib/repo";

/** Verbindet zwei Knoten: { fromId, toId }. Unter fromId erscheint toId als Spiegelknoten. */
export const POST = route(async (req) => {
  const user = await requireUser();
  const body = await readJson(req);
  const item = await createLink(user, integer(body.fromId, "Knoten"), integer(body.toId, "Knoten"));
  return Response.json({ item, state: await loadState(user) }, { status: 201 });
});
