import { createUser } from "@/lib/auth";
import { HttpError, has, readJson, requireAdmin, route, text } from "@/lib/http";
import { listUsers } from "@/lib/repo";
import { MIN_PASSWORD_LENGTH, USERNAME_PATTERN, type Role } from "@/lib/types";

export const GET = route(async () => {
  await requireAdmin();
  return Response.json({ users: await listUsers() }, { headers: { "Cache-Control": "no-store" } });
});

/** Neuen Benutzer anlegen (nur Admins). Antwort: die aktualisierte Benutzerliste. */
export const POST = route(async (req) => {
  await requireAdmin();
  const body = await readJson(req);

  // Beim Login wird der Name ebenfalls getrimmt und klein geschrieben.
  const username = typeof body.username === "string" ? body.username.trim().toLowerCase() : "";
  if (!USERNAME_PATTERN.test(username)) {
    throw new HttpError(400, "Benutzername: 2 bis 32 Zeichen, nur a–z, Ziffern, Punkt, Bindestrich oder Unterstrich.");
  }
  const rawName = typeof body.displayName === "string" ? body.displayName.trim() : "";
  const displayName = rawName
    ? text(rawName, "Anzeigename", { max: 60 })
    : username.charAt(0).toUpperCase() + username.slice(1);
  if (has(body, "role") && body.role !== "admin" && body.role !== "user") throw new HttpError(400, "Rolle ist ungültig");
  const role: Role = body.role === "admin" ? "admin" : "user";
  const password = typeof body.password === "string" ? body.password : "";
  if (password.length < MIN_PASSWORD_LENGTH) {
    throw new HttpError(400, `Das Passwort braucht mindestens ${MIN_PASSWORD_LENGTH} Zeichen.`);
  }
  if (password.length > 200) throw new HttpError(400, "Das Passwort ist zu lang.");

  try {
    await createUser({ username, displayName, role, password });
  } catch (err) {
    if ((err as { code?: string }).code === "23505") throw new HttpError(409, `Den Benutzernamen «${username}» gibt es schon.`);
    throw err;
  }
  return Response.json({ users: await listUsers() }, { status: 201, headers: { "Cache-Control": "no-store" } });
});
