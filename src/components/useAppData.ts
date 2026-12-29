"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { AppState } from "@/lib/types";
import { api } from "./client";

export interface MutationResult<T> {
  state: AppState;
  item?: T;
}

/** Knopf in einer Meldung, z. B. «Rückgängig». */
export interface ToastAction {
  label: string;
  run(): void;
}

export interface Toast {
  id: number;
  text: string;
  tone: "info" | "ok" | "error";
  action?: ToastAction;
}

/**
 * Hält den App-Zustand. Änderungen werden sofort lokal angewendet (optimistisch) und
 * nacheinander an den Server geschickt. Die Antwort enthält jeweils den vollständigen
 * Zustand, der nach der letzten offenen Änderung übernommen wird.
 */
export function useAppData(initial: AppState) {
  const [state, setState] = useState(initial);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const pending = useRef(0);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const toastId = useRef(0);

  const dismissToast = useCallback((id: number) => setToasts((list) => list.filter((t) => t.id !== id)), []);

  const toast = useCallback(
    (text: string, tone: Toast["tone"] = "info", action?: ToastAction) => {
      const id = ++toastId.current;
      setToasts((list) => [...list.slice(-3), { id, text, tone, action }]);
      window.setTimeout(() => dismissToast(id), action ? 7000 : tone === "error" ? 6000 : 3500);
    },
    [dismissToast],
  );

  const refresh = useCallback(async () => {
    if (pending.current > 0) return;
    try {
      const next = await api<AppState>("GET", "/api/state");
      if (pending.current === 0) setState(next);
    } catch (err) {
      toast(err instanceof Error ? err.message : "Aktualisieren fehlgeschlagen", "error");
    }
  }, [toast]);

  const mutate = useCallback(
    async <T>(
      optimistic: ((s: AppState) => AppState) | null,
      request: () => Promise<MutationResult<T>>,
    ): Promise<T | null> => {
      if (optimistic) setState(optimistic);
      pending.current += 1;
      const run = queue.current.then(request);
      queue.current = run.catch(() => undefined);
      try {
        const res = await run;
        pending.current -= 1;
        if (pending.current === 0) setState(res.state);
        return res.item ?? null;
      } catch (err) {
        pending.current -= 1;
        toast(err instanceof Error ? err.message : "Speichern fehlgeschlagen", "error");
        if (pending.current === 0) void refresh();
        return null;
      }
    },
    [refresh, toast],
  );

  // Änderungen der anderen Person holen, sobald das Fenster wieder aktiv wird – und eine neue Version laden.
  useEffect(() => {
    let last = Date.now();
    const onVisible = () => {
      if (document.visibilityState !== "visible" || Date.now() - last < 3000) return;
      last = Date.now();
      void refresh();
      void reloadIfOutdated(() => pending.current > 0 || isTyping());
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    window.addEventListener("pageshow", onVisible);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
      window.removeEventListener("pageshow", onVisible);
    };
  }, [refresh]);

  /** Nur lokal ändern, z. B. temporäre IDs nach dem Anlegen durch die echten ersetzen. */
  const setLocal = useCallback((fn: (s: AppState) => AppState) => setState(fn), []);

  /** Wartet, bis alle bisherigen Änderungen auf dem Server sind. */
  const saved = useCallback(() => queue.current, []);

  return { state, mutate, refresh, saved, toast, toasts, dismissToast, setLocal };
}

const APP_VERSION = process.env.NEXT_PUBLIC_APP_VERSION ?? "";
const RELOADED_FOR = "ib:reloadedFor";

/**
 * Läuft auf dem Server eine neuere Version, die Seite neu laden. Wichtig fürs Handy: Dort bleibt ein Tab oft
 * tagelang offen und behielte sonst die alte Version (Vercel hält offene Tabs bei ihrem Deployment).
 * Nicht mitten in einer Eingabe oder während etwas gespeichert wird – dann beim nächsten Mal.
 */
async function reloadIfOutdated(busy: () => boolean) {
  if (!APP_VERSION) return;
  let server: unknown;
  try {
    const res = await fetch("/api/version", { cache: "no-store" });
    if (!res.ok) return;
    server = ((await res.json()) as { version?: unknown }).version;
  } catch {
    return;
  }
  if (typeof server !== "string" || !server || server === APP_VERSION || busy()) return;
  try {
    // Höchstens einmal pro Version neu laden, damit es nie zu einer Endlosschleife kommt.
    if (sessionStorage.getItem(RELOADED_FOR) === server) return;
    sessionStorage.setItem(RELOADED_FOR, server);
  } catch {
    return;
  }
  window.location.reload();
}

function isTyping() {
  const el = document.activeElement;
  return (
    el instanceof HTMLElement &&
    (el.isContentEditable || el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT")
  );
}
