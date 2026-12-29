import { idParam, requireUser, route } from "@/lib/http";
import { deleteLink, loadState } from "@/lib/repo";

type Ctx = RouteContext<"/api/links/[id]">;

/** Löst die Verbindung; beide Knoten bleiben. */
export const DELETE = route<Ctx>(async (_req, ctx) => {
  const user = await requireUser();
  await deleteLink(user, await idParam(ctx));
  return Response.json({ state: await loadState(user) });
});
