"use client";

import { useRef, type KeyboardEvent, type PointerEvent, type RefObject } from "react";

// Verschiebbare Trennlinie zwischen Mindmap und Board. Der Anteil der Mindmap (0–1) steht in der
// CSS-Variable --split des Split-Containers; beim Ziehen wird nur sie gesetzt (kein Neu-Rendern),
// gespeichert wird beim Loslassen.

export type SplitDir = "row" | "column";

/** Anteil der Mindmap ohne gespeicherte Einstellung. */
export const SPLIT_DEFAULT: Record<SplitDir, number> = { row: 0.46, column: 0.55 };

/** Breite der Trennlinie in Pixeln (ersetzt den Abstand zwischen den Bereichen, siehe globals.css). */
const HANDLE = 16;
/** Mindestgrösse in Pixeln: [Mindmap, Board]. */
const MIN_SIZE: Record<SplitDir, [number, number]> = { row: [280, 320], column: [200, 160] };
const STEP = 0.02;

function bounds(dir: SplitDir, container: HTMLElement | null): [number, number] {
  const size = container ? (dir === "row" ? container.clientWidth : container.clientHeight) - HANDLE : 0;
  if (size <= 0) return [0.15, 0.85];
  const [minMindmap, minBoard] = MIN_SIZE[dir];
  const lo = Math.max(0.1, minMindmap / size);
  const hi = Math.min(0.9, 1 - minBoard / size);
  return lo <= hi ? [lo, hi] : [0.5, 0.5];
}

function clampSplit(dir: SplitDir, value: number, container: HTMLElement | null) {
  const [lo, hi] = bounds(dir, container);
  return Math.round(Math.min(hi, Math.max(lo, value)) * 1000) / 1000;
}

interface Props {
  dir: SplitDir;
  value: number;
  containerRef: RefObject<HTMLElement | null>;
  onChange(value: number): void;
}

export default function SplitHandle({ dir, value, containerRef, onChange }: Props) {
  const drag = useRef<{ pointerId: number; value: number } | null>(null);

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.focus({ preventScroll: true });
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { pointerId: e.pointerId, value };
    document.documentElement.dataset.resizing = dir;
  };

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    const container = containerRef.current;
    if (!d || d.pointerId !== e.pointerId || !container) return;
    const rect = container.getBoundingClientRect();
    const raw =
      dir === "row"
        ? (e.clientX - rect.left - HANDLE / 2) / (rect.width - HANDLE)
        : (e.clientY - rect.top - HANDLE / 2) / (rect.height - HANDLE);
    d.value = clampSplit(dir, raw, container);
    container.style.setProperty("--split", String(d.value));
  };

  const finish = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.pointerId !== e.pointerId) return;
    drag.current = null;
    delete document.documentElement.dataset.resizing;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    if (d.value !== value) onChange(d.value);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 0.1 : STEP;
    const smaller = dir === "row" ? "ArrowLeft" : "ArrowUp";
    const larger = dir === "row" ? "ArrowRight" : "ArrowDown";
    let next: number | null = null;
    if (e.key === smaller) next = value - step;
    else if (e.key === larger) next = value + step;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = 1;
    else if (e.key === "Enter") next = SPLIT_DEFAULT[dir];
    if (next === null) return;
    // preventDefault: Die Tastenkürzel der Mindmap (z. B. Enter = umbenennen) sollen nicht greifen.
    e.preventDefault();
    onChange(clampSplit(dir, next, containerRef.current));
  };

  const percent = Math.round(value * 100);
  return (
    <div
      className="split-handle"
      role="separator"
      tabIndex={0}
      aria-orientation={dir === "row" ? "vertical" : "horizontal"}
      aria-label="Grösse von Mindmap und Board"
      aria-valuemin={10}
      aria-valuemax={90}
      aria-valuenow={percent}
      aria-valuetext={`Mindmap ${percent} Prozent`}
      title="Ziehen ändert die Grösse, Doppelklick stellt sie zurück"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={finish}
      onPointerCancel={finish}
      onLostPointerCapture={finish}
      onDoubleClick={() => onChange(clampSplit(dir, SPLIT_DEFAULT[dir], containerRef.current))}
      onKeyDown={onKeyDown}
    />
  );
}
