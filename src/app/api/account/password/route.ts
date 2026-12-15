import { changeOwnPassword } from "@/lib/auth";
import { HttpError, readJson, requireUser, route } from "@/lib/http";
import { MIN_PASSWORD_LENGTH } from "@/lib/types";

export const POST = route(async (req) => {
  const user = await requireUser();
  const body = await readJson(req);
  const current = typeof body.currentPassword === "string" ? body.currentPassword : "";
  const next = typeof body.newPassword === "string" ? body.newPassword : "";

  if (!current) throw new HttpError(400, "Bitte das aktuelle Passwort eingeben.");
  if (next.length < MIN_PASSWORD_LENGTH) {
    throw new HttpError(400, `Das neue Passwort braucht mindestens ${MIN_PASSWORD_LENGTH} Zeichen.`);
  }
  if (next.length > 200) throw new HttpError(400, "Das neue Passwort ist zu lang.");
  if (next === current) throw new HttpError(400, "Das neue Passwort muss sich vom aktuellen unterscheiden.");

  const ok = await changeOwnPassword(user.id, user.sessionId, current, next);
  if (!ok) throw new HttpError(400, "Das aktuelle Passwort ist falsch.");
  return Response.json({ ok: true });
});
