"use client";

import { useState } from "react";
import { api } from "./client";

/** Text, den Claude aus den Unterknoten eines Knotens gemacht hat. */
export interface ClaudeText {
  /** null, solange Claude noch nichts geliefert hat. */
  text: string | null;
  /** Unterknoten, aus denen er entstanden ist (siehe lib/outline.ts). */
  outline: string;
  /** Von Hand geändert: Ersetzt wird er nur noch auf Wunsch. */
  edited: boolean;
  busy: boolean;
  error: string | null;
}

const EMPTY: ClaudeText = { text: null, outline: "", edited: false, busy: false, error: null };

/** Texte für den Claude-Input je Knoten. Sie bleiben, solange die Seite offen ist. saved: wartet auf offene Änderungen. */
export function useClaudeInput(saved: () => Promise<unknown>) {
  const [texts, setTexts] = useState<ReadonlyMap<number, ClaudeText>>(new Map());

  const update = (nodeId: number, change: Partial<ClaudeText>) =>
    setTexts((map) => new Map(map).set(nodeId, { ...EMPTY, ...map.get(nodeId), ...change }));

  /** Lässt Claude die Unterknoten zusammenfassen. Klappt es nicht, bleibt ein früherer Text stehen. */
  const summarize = async (nodeId: number) => {
    update(nodeId, { busy: true, error: null });
    try {
      await saved();
      const result = await api<{ text: string; outline: string }>("POST", `/api/nodes/${nodeId}/claude-input`, {});
      update(nodeId, { ...result, edited: false, busy: false });
      return true;
    } catch (err) {
      update(nodeId, { busy: false, error: err instanceof Error ? err.message : "Zusammenfassen fehlgeschlagen" });
      return false;
    }
  };

  /** Beim Öffnen des Zettels: neu zusammenfassen, wenn der Text fehlt oder veraltet und nicht von Hand geändert ist. */
  const prepare = (nodeId: number, outline: string) => {
    const current = texts.get(nodeId);
    if (current?.busy || (current?.text && (current.edited || current.outline === outline))) return;
    void summarize(nodeId);
  };

  return { texts, update, summarize, prepare };
}
