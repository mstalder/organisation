"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { AppState } from "@/lib/types";
import { api } from "./client";

export interface MutationResult<T> {
  state: AppState;
  item?: T;
}

export interface Toast {
  id: number;
  text: string;
  tone: "info" | "ok" | "error";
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

  const toast = useCallback((text: string, tone: Toast["tone"] = "info") => {
    const id = ++toastId.current;
    setToasts((list) => [...list.slice(-3), { id, text, tone }]);
    window.setTimeout(() => setToasts((list) => list.filter((t) => t.id !== id)), tone === "error" ? 6000 : 3500);
  }, []);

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

  // Änderungen der anderen Person holen, sobald das Fenster wieder aktiv wird.
  useEffect(() => {
    let last = Date.now();
    const onVisible = () => {
      if (document.visibilityState !== "visible" || Date.now() - last < 3000) return;
      last = Date.now();
      void refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
    };
  }, [refresh]);

  /** Nur lokal ändern, z. B. temporäre IDs nach dem Anlegen durch die echten ersetzen. */
  const setLocal = useCallback((fn: (s: AppState) => AppState) => setState(fn), []);

  return { state, mutate, refresh, toast, toasts, setLocal };
}
