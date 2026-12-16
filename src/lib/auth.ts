import { createHash, randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { query } from "./db";
import { burnPasswordCheck, hashPassword, verifyPassword } from "./password";
import { LOGIN_HISTORY, type Role, type SessionUser } from "./types";

// Sitzungen liegen in Postgres. Im Cookie steht ein zufälliges Token, in der Datenbank
// nur dessen SHA-256-Hash. Abmelden und Passwortwechsel können Sitzungen sofort beenden.

export const SESSION_COOKIE = "ib_sid";
// Früherer Name, als das Cookie noch SameSite=Lax war. Wird beim Login und Abmelden entfernt;
// ein neuer Name verhindert, dass alte und neue Variante gleichzeitig im Browser liegen.
const LEGACY_SESSION_COOKIE = "ib_session";

// Das Ideen-Board läuft auch eingebettet im Portal, also in einem iframe einer fremden Domain.
// Damit der Browser das Cookie dort mitschickt, braucht es SameSite=None; "Partitioned" (CHIPS)
// lässt es auch bei blockierten Drittanbieter-Cookies zu (eigene Anmeldung je einbettender Seite).
// CSRF-Schutz: siehe assertSameOrigin in http.ts. Lokal (http) geht SameSite=None nicht, dort bleibt Lax.
const cookieAttributes =
  process.env.NODE_ENV === "production"
    ? { httpOnly: true, secure: true, sameSite: "none" as const, partitioned: true, path: "/" }
    : { httpOnly: true, secure: false, sameSite: "lax" as const, path: "/" };

const REMEMBER_MS = 30 * 24 * 60 * 60 * 1000;
const SHORT_MS = 24 * 60 * 60 * 1000;
const MAX_FAILED = 8;
const LOCK_MINUTES = 10;

function hashToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

interface UserRow {
  id: number;
  username: string;
  display_name: string;
  role: Role;
}

function toUser(row: UserRow): SessionUser {
  return { id: row.id, username: row.username, displayName: row.display_name, role: row.role };
}

export type LoginResult =
  | { ok: true; user: SessionUser }
  | { ok: false; reason: "invalid" | "locked"; minutes?: number };

export async function login(usernameInput: string, password: string, remember: boolean): Promise<LoginResult> {
  const username = usernameInput.trim().toLowerCase();
  const { rows } = await query<UserRow & { password_hash: string; locked_minutes: number | null }>(
    `SELECT id, username, display_name, role, password_hash,
            CASE WHEN locked_until > now() THEN ceil(extract(epoch FROM locked_until - now()) / 60)::int END AS locked_minutes
       FROM users WHERE username = $1`,
    [username],
  );
  const row = rows[0];
  if (!row) {
    await burnPasswordCheck(password);
    return { ok: false, reason: "invalid" };
  }
  if (row.locked_minutes) return { ok: false, reason: "locked", minutes: row.locked_minutes };

  if (!(await verifyPassword(password, row.password_hash))) {
    await query(
      `UPDATE users
          SET failed_logins = CASE WHEN failed_logins + 1 >= $2 THEN 0 ELSE failed_logins + 1 END,
              locked_until = CASE WHEN failed_logins + 1 >= $2 THEN now() + make_interval(mins => $3) ELSE locked_until END
        WHERE id = $1`,
      [row.id, MAX_FAILED, LOCK_MINUTES],
    );
    return { ok: false, reason: "invalid" };
  }

  await query("UPDATE users SET failed_logins = 0, locked_until = NULL, last_login_at = now() WHERE id = $1", [row.id]);
  await recordLogin(row.id);
  await query("DELETE FROM sessions WHERE expires_at < now()");
  await startSession(row.id, remember);
  return { ok: true, user: toUser(row) };
}

/** Hält einen erfolgreichen Login im Verlauf fest und kürzt den Verlauf auf LOGIN_HISTORY Einträge. */
async function recordLogin(userId: number) {
  try {
    await query("INSERT INTO logins (user_id) VALUES ($1)", [userId]);
    await query(
      `DELETE FROM logins WHERE id IN (
         SELECT id FROM logins WHERE user_id = $1 ORDER BY created_at DESC, id DESC OFFSET $2)`,
      [userId, LOGIN_HISTORY],
    );
  } catch (err) {
    // Der Verlauf ist eine Zusatzinfo: ein Fehler hier soll den Login nicht verhindern.
    console.error("[auth] Login-Verlauf", err);
  }
}

/** Legt einen Benutzer an (nur für Admins). Doppelte Benutzernamen lehnt die Datenbank ab (23505). */
export async function createUser(input: { username: string; displayName: string; role: Role; password: string }) {
  const hash = await hashPassword(input.password);
  await query("INSERT INTO users (username, display_name, role, password_hash) VALUES ($1, $2, $3, $4)", [
    input.username,
    input.displayName,
    input.role,
    hash,
  ]);
}

async function startSession(userId: number, remember: boolean) {
  const token = randomBytes(32).toString("base64url");
  const ttl = remember ? REMEMBER_MS : SHORT_MS;
  await query("INSERT INTO sessions (id, user_id, expires_at) VALUES ($1, $2, $3)", [
    hashToken(token),
    userId,
    new Date(Date.now() + ttl),
  ]);
  const store = await cookies();
  store.set(SESSION_COOKIE, token, {
    ...cookieAttributes,
    ...(remember ? { maxAge: Math.floor(REMEMBER_MS / 1000) } : {}),
  });
  if (store.has(LEGACY_SESSION_COOKIE)) store.delete({ name: LEGACY_SESSION_COOKIE, path: "/" });
}

/** Aktueller Benutzer aus dem Sitzungs-Cookie, oder null. */
export async function getSessionUser(): Promise<(SessionUser & { sessionId: string }) | null> {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  if (!token) return null;
  const sessionId = hashToken(token);
  const { rows } = await query<UserRow>(
    `SELECT u.id, u.username, u.display_name, u.role
       FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.id = $1 AND s.expires_at > now()`,
    [sessionId],
  );
  return rows[0] ? { ...toUser(rows[0]), sessionId } : null;
}

export async function logout() {
  const store = await cookies();
  for (const name of [SESSION_COOKIE, LEGACY_SESSION_COOKIE]) {
    const token = store.get(name)?.value;
    if (token) await query("DELETE FROM sessions WHERE id = $1", [hashToken(token)]);
  }
  // Ein partitioniertes Cookie lässt sich nur mit denselben Attributen (inkl. Partitioned) löschen.
  store.set(SESSION_COOKIE, "", { ...cookieAttributes, maxAge: 0 });
  if (store.has(LEGACY_SESSION_COOKIE)) store.delete({ name: LEGACY_SESSION_COOKIE, path: "/" });
}

/** Prüft das aktuelle Passwort und setzt ein neues. Andere Sitzungen des Benutzers werden beendet. */
export async function changeOwnPassword(
  userId: number,
  keepSessionId: string,
  currentPassword: string,
  newPassword: string,
): Promise<boolean> {
  const { rows } = await query<{ password_hash: string }>("SELECT password_hash FROM users WHERE id = $1", [userId]);
  if (!rows[0] || !(await verifyPassword(currentPassword, rows[0].password_hash))) return false;
  await setPassword(userId, newPassword);
  await query("DELETE FROM sessions WHERE user_id = $1 AND id <> $2", [userId, keepSessionId]);
  return true;
}

/** Setzt ein Passwort ohne Prüfung des alten (nur für Admins) und beendet alle Sitzungen des Benutzers. */
export async function resetPassword(userId: number, newPassword: string) {
  await setPassword(userId, newPassword);
  await query("DELETE FROM sessions WHERE user_id = $1", [userId]);
}

async function setPassword(userId: number, newPassword: string) {
  const hash = await hashPassword(newPassword);
  await query(
    "UPDATE users SET password_hash = $2, password_changed_at = now(), failed_logins = 0, locked_until = NULL WHERE id = $1",
    [userId, hash],
  );
}
