import { requireAdmin, route } from "@/lib/http";
import { listUsers } from "@/lib/repo";

export const GET = route(async () => {
  await requireAdmin();
  return Response.json({ users: await listUsers() }, { headers: { "Cache-Control": "no-store" } });
});
