import { requireUser, route } from "@/lib/http";
import { loadState } from "@/lib/repo";

export const GET = route(async () => {
  await requireUser();
  return Response.json(await loadState(), { headers: { "Cache-Control": "no-store" } });
});
