import { resetPassword } from "@/lib/auth";
import { HttpError, idParam, readJson, requireAdmin, route } from "@/lib/http";
import { query } from "@/lib/db";
import { MIN_PASSWORD_LENGTH } from "@/lib/types";

export const POST = route<RouteContext<"/api/admin/users/[id]/password">>(async (req, ctx) => {
  const admin = await requireAdmin();
  const id = await idParam(ctx);
  if (id === admin.id) throw new HttpError(400, "Das eigene Passwort bitte über «Passwort ändern» setzen.");

  const body = await readJson(req);
  const next = typeof body.newPassword === "string" ? body.newPassword : "";
  if (next.length < MIN_PASSWORD_LENGTH) {
    throw new HttpError(400, `Das neue Passwort braucht mindestens ${MIN_PASSWORD_LENGTH} Zeichen.`);
  }
  if (next.length > 200) throw new HttpError(400, "Das neue Passwort ist zu lang.");

  const exists = await query("SELECT 1 FROM users WHERE id = $1", [id]);
  if (exists.rowCount === 0) throw new HttpError(404, "Benutzer nicht gefunden");
  await resetPassword(id, next);
  return Response.json({ ok: true });
});
