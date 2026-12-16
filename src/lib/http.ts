import { getSessionUser } from "./auth";
import { BOARD_LETTER_MAX, isStatus, type Status } from "./types";

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

/**
 * Mutierende Anfragen müssen vom eigenen Origin kommen. Das ist der CSRF-Schutz, seit das
 * Session-Cookie SameSite=None hat (nötig für die Einbettung im Portal). Dazu nimmt die API nur JSON an.
 */
function assertSameOrigin(req: Request) {
  const origin = req.headers.get("origin");
  if (!origin) {
    // Ohne Origin-Header: Fetch-Metadaten prüfen, die alle aktuellen Browser mitschicken.
    const site = req.headers.get("sec-fetch-site");
    if (site && site !== "same-origin" && site !== "none") throw new HttpError(403, "Ungültige Herkunft der Anfrage");
    return;
  }
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  let originHost: string;
  try {
    originHost = new URL(origin).host;
  } catch {
    throw new HttpError(403, "Ungültige Herkunft der Anfrage");
  }
  if (originHost !== host) throw new HttpError(403, "Ungültige Herkunft der Anfrage");
}

const PG_ERRORS: Record<string, [number, string]> = {
  "23505": [409, "Das ist bereits verknüpft oder vorhanden."],
  "23503": [400, "Verweis auf ein Element, das es nicht (mehr) gibt."],
  "23514": [400, "Ungültiger Wert."],
  "22P02": [400, "Ungültiger Wert."],
  "22007": [400, "Ungültiges Datum."],
  "22008": [400, "Ungültiges Datum."],
};

type Handler<C> = (req: Request, ctx: C) => Promise<Response>;

export function route<C = unknown>(handler: Handler<C>): Handler<C> {
  return async (req, ctx) => {
    try {
      if (req.method !== "GET" && req.method !== "HEAD") assertSameOrigin(req);
      return await handler(req, ctx);
    } catch (err) {
      if (err instanceof HttpError) return Response.json({ error: err.message }, { status: err.status });
      const code = (err as { code?: string }).code;
      if (code && PG_ERRORS[code]) {
        const [status, message] = PG_ERRORS[code];
        return Response.json({ error: message }, { status });
      }
      console.error("[api]", err);
      return Response.json({ error: "Interner Fehler. Bitte später erneut versuchen." }, { status: 500 });
    }
  };
}

export async function requireUser() {
  const user = await getSessionUser();
  if (!user) throw new HttpError(401, "Nicht angemeldet");
  return user;
}

export async function requireAdmin() {
  const user = await requireUser();
  if (user.role !== "admin") throw new HttpError(403, "Nur für Admins");
  return user;
}

export async function readJson(req: Request): Promise<Record<string, unknown>> {
  if (!req.headers.get("content-type")?.includes("application/json")) {
    throw new HttpError(415, "Erwartet JSON");
  }
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    throw new HttpError(400, "Ungültiges JSON");
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new HttpError(400, "Ungültige Daten");
  return body as Record<string, unknown>;
}

export async function idParam(ctx: { params: Promise<{ id: string }> }): Promise<number> {
  const { id } = await ctx.params;
  const value = Number(id);
  if (!Number.isSafeInteger(value) || value <= 0) throw new HttpError(404, "Nicht gefunden");
  return value;
}

// --- kleine Validierungshelfer ---------------------------------------------------------

export function text(value: unknown, field: string, opts: { min?: number; max: number }): string {
  if (typeof value !== "string") throw new HttpError(400, `${field} fehlt`);
  const trimmed = value.trim();
  if (trimmed.length < (opts.min ?? 1)) throw new HttpError(400, `${field} ist zu kurz`);
  if (trimmed.length > opts.max) throw new HttpError(400, `${field} ist zu lang (max. ${opts.max} Zeichen)`);
  return trimmed;
}

export function longText(value: unknown, field: string, max: number): string {
  if (typeof value !== "string") throw new HttpError(400, `${field} fehlt`);
  if (value.length > max) throw new HttpError(400, `${field} ist zu lang (max. ${max} Zeichen)`);
  return value;
}

export function integer(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value)) throw new HttpError(400, `${field} ist ungültig`);
  return value;
}

export function nullableInteger(value: unknown, field: string): number | null {
  return value === null ? null : integer(value, field);
}

export function finite(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) throw new HttpError(400, `${field} ist ungültig`);
  return value;
}

export function status(value: unknown): Status {
  if (!isStatus(value)) throw new HttpError(400, "Status ist ungültig");
  return value;
}

export function isoDateOrNull(value: unknown, field: string): string | null {
  if (value === null || value === "") return null;
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new HttpError(400, `${field} ist ungültig`);
  return value;
}

export function hexColor(value: unknown): string {
  if (typeof value !== "string" || !/^#[0-9a-fA-F]{6}$/.test(value)) throw new HttpError(400, "Farbe ist ungültig");
  return value.toUpperCase();
}

/** Kürzel eines Boards: 1 bis 8 Zeichen, in Grossbuchstaben gespeichert. */
export function letter(value: unknown): string {
  const t = text(value, "Kürzel", { max: BOARD_LETTER_MAX });
  return t.toUpperCase();
}

/** Liste von Benutzer-IDs (z. B. wer ein Board sieht). */
export function userIds(value: unknown): number[] {
  if (!Array.isArray(value) || value.length > 500) throw new HttpError(400, "Benutzerliste ist ungültig");
  return [...new Set(value.map((id) => integer(id, "Benutzer")))];
}

export function has(body: Record<string, unknown>, key: string) {
  return Object.prototype.hasOwnProperty.call(body, key);
}
