"use client";

import { useCallback, useEffect, useState } from "react";

export type FullPane = "mindmap" | "board";

/**
 * Läuft das Ideen-Board im Portal (iframe), meldet es dem Portal das Vollbild, damit dieses seine
 * Tab-Leiste ausblendet. Die Nachricht verrät nur «an/aus»; das Portal prüft Absender und Herkunft.
 */
function tellPortal(active: boolean) {
  if (window.parent === window) return;
  const origin = window.location.ancestorOrigins?.[0];
  window.parent.postMessage({ type: "portal:fullscreen", active }, origin?.startsWith("http") ? origin : "*");
}

/**
 * Vollbild für einen Bereich (Mindmap oder Board): Der Bereich legt sich per CSS über die ganze Seite.
 * Wo der Browser es erlaubt (nicht auf dem iPhone), schaltet zusätzlich das echte Browser-Vollbild ein,
 * das auch Adressleiste und Portal verdeckt.
 */
export function usePaneFullscreen() {
  const [pane, setPane] = useState<FullPane | null>(null);

  const enter = useCallback((next: FullPane) => {
    setPane(next);
    if (document.fullscreenEnabled && !document.fullscreenElement) {
      document.documentElement.requestFullscreen({ navigationUI: "hide" }).catch(() => {
        // Abgelehnt (z. B. ohne Erlaubnis im iframe): Das CSS-Vollbild genügt.
      });
    }
  }, []);

  const exit = useCallback(() => {
    setPane(null);
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
  }, []);

  /** Wechselt im Vollbild auf den anderen Bereich (z. B. «In Mindmap zeigen» aus dem Board). */
  const switchTo = useCallback((next: FullPane) => {
    setPane((p) => (p === null ? p : next));
  }, []);

  // Browser-Vollbild mit Esc oder der Zurück-Geste verlassen: Bereich ebenfalls schliessen.
  useEffect(() => {
    const onChange = () => {
      if (!document.fullscreenElement) setPane(null);
    };
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  // Seite hinter dem Bereich nicht mitscrollen lassen. Das Portal hört auch beim Start ein «aus»:
  // So kommt seine Leiste nach einem Neuladen des Ideen-Boards sicher zurück.
  const active = pane !== null;
  useEffect(() => {
    document.documentElement.toggleAttribute("data-pane-full", active);
    tellPortal(active);
  }, [active]);

  return { pane, enter, exit, switchTo };
}
