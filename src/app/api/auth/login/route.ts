import { login } from "@/lib/auth";
import { HttpError, readJson, route } from "@/lib/http";

export const POST = route(async (req) => {
  const body = await readJson(req);
  const username = typeof body.username === "string" ? body.username : "";
  const password = typeof body.password === "string" ? body.password : "";
  if (!username.trim() || !password) throw new HttpError(400, "Bitte Benutzername und Passwort eingeben.");
  if (username.length > 100 || password.length > 200) throw new HttpError(400, "Eingabe zu lang.");

  const result = await login(username, password, body.remember === true);
  if (!result.ok) {
    if (result.reason === "locked") {
      throw new HttpError(429, `Zu viele Fehlversuche. Bitte in ${result.minutes} Min. erneut versuchen.`);
    }
    throw new HttpError(401, "Benutzername oder Passwort ist falsch.");
  }
  return Response.json({ user: result.user });
});
