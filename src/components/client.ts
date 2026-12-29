"use client";

import { useCallback, useMemo, useSyncExternalStore } from "react";

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

/** JSON-Aufruf der eigenen API. Bei abgelaufener Sitzung geht es zurück zum Login. */
export async function api<T>(method: "GET" | "POST" | "PATCH" | "DELETE", url: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, {
      method,
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: "no-store",
    });
  } catch {
    throw new ApiError(0, "Keine Verbindung zum Server.");
  }
  if (res.status === 401 && !url.startsWith("/api/auth/")) {
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- volle Navigation: ein Sitzungswechsel soll den ganzen Client-Zustand verwerfen
    window.location.assign("/login");
    throw new ApiError(401, "Sitzung abgelaufen. Bitte neu anmelden.");
  }
  const data = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw new ApiError(res.status, data.error ?? `Fehler ${res.status}`);
  return data as T;
}

// --- Einstellungen im localStorage (hydrationssicher über useSyncExternalStore) -----------

const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  const onStorage = () => listener();
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

function readStorage(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function useStored<T>(key: string, fallbackJson: string): [T, (value: T) => void] {
  const raw = useSyncExternalStore(
    subscribe,
    () => readStorage(key),
    () => null,
  );
  const value = useMemo(() => {
    try {
      return JSON.parse(raw ?? fallbackJson) as T;
    } catch {
      return JSON.parse(fallbackJson) as T;
    }
  }, [raw, fallbackJson]);
  const set = useCallback(
    (next: T) => {
      try {
        window.localStorage.setItem(key, JSON.stringify(next));
      } catch {
        // Speicher nicht verfügbar (z. B. privater Modus): Einstellung gilt dann nur bis zum Neuladen nicht.
      }
      for (const listener of listeners) listener();
    },
    [key],
  );
  return [value, set];
}

// --- Formatierung -------------------------------------------------------------------------

const MONTHS = ["Jan", "Feb", "März", "Apr", "Mai", "Juni", "Juli", "Aug", "Sep", "Okt", "Nov", "Dez"];

export function formatDue(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  const now = new Date();
  const label = `${d}. ${MONTHS[m - 1]}`;
  return y === now.getFullYear() ? label : `${label} ${y}`;
}

export function isOverdue(iso: string): boolean {
  const today = new Date();
  const t = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
  return iso < t;
}

export function relativeTime(iso: string | null | undefined): string {
  if (!iso) return "–";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "–";
  const now = new Date();
  const time = date.toLocaleTimeString("de-CH", { hour: "2-digit", minute: "2-digit" });
  const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((startOfDay(now) - startOfDay(date)) / 86_400_000);
  if (days <= 0) return `heute, ${time}`;
  if (days === 1) return `gestern, ${time}`;
  if (days < 7) return `vor ${days} Tagen`;
  return date.toLocaleDateString("de-CH", { day: "numeric", month: "short", year: "numeric" });
}

/** Kürzt einen langen Titel für Leisten und Meldungen. */
export function clip(text: string, max = 48) {
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

export function initials(name: string) {
  return name.trim().slice(0, 1).toUpperCase() || "?";
}

/** ID für einen neuen Checklistenpunkt. */
export function newId() {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}
