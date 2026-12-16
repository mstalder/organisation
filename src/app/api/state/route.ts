import { requireUser, route } from "@/lib/http";
import { loadState } from "@/lib/repo";

export const GET = route(async () => {
  const user = await requireUser();
  return Response.json(await loadState(user), { headers: { "Cache-Control": "no-store" } });
});
