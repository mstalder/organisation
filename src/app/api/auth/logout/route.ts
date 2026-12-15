import { logout } from "@/lib/auth";
import { route } from "@/lib/http";

export const POST = route(async () => {
  await logout();
  return Response.json({ ok: true });
});
