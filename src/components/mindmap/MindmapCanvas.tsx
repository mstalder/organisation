"use client";

import { useEffect, useRef, type RefObject } from "react";
import type { Board, MindNode, NodeLink, Task } from "@/lib/types";
import { MindmapEngine, type EngineCallbacks } from "./engine";
import type { DropZone, MindSelection } from "./keys";

export interface MindmapHandle {
  pick(clientX: number, clientY: number): MindSelection | null;
  /** Karte unter dem Punkt und wie weit unten auf der Karte er liegt (0 = oben, 1 = unten). */
  pickAt(clientX: number, clientY: number): { sel: MindSelection; fy: number } | null;
  focusNode(nodeId: number): void;
  focusBoard(boardId: number): void;
  /** Zum Spiegelknoten dieser Verbindung. */
  focusMirror(linkId: number): void;
  /** Rückt die Ansicht nach, falls die Karten nicht ganz zu sehen sind. */
  panTo(keys: readonly string[]): void;
  fitView(): void;
  setDropTarget(key: string | null, zone?: DropZone): void;
}

interface Props extends EngineCallbacks {
  /** Sichtbare Boards. */
  boards: Board[];
  /** Knoten aller Boards (Spiegel zeigen auch solche aus ausgeblendeten). */
  nodes: MindNode[];
  links: NodeLink[];
  tasks: Task[];
  /** Zugeklappte Knoten. */
  collapsed: ReadonlySet<number>;
  /** Aufgeklappte Spiegelknoten. */
  openMirrors: ReadonlySet<string>;
  highlightKey: string | null;
  selectedKey: string | null;
  /** Markierte Karten, die sich zusammen ziehen lassen. */
  markedKeys: ReadonlySet<string>;
  /** Klicken markiert und Ziehen spannt einen Rahmen auf, auch ohne Shift-Taste. */
  markMode: boolean;
  /** Knoten, der gerade verbunden wird: Der nächste Klick wählt das Ziel (null: es wird nicht verbunden). */
  linkFrom: number | null;
  /** Karten, die zur Suche passen; alle anderen Knoten werden abgedunkelt. null = keine Suche. */
  searchKeys: ReadonlySet<string> | null;
  /** Leiste und Zettel zur gewählten Karte. */
  overlayRef: RefObject<HTMLDivElement | null>;
  noteRef: RefObject<HTMLDivElement | null>;
  onReady(handle: MindmapHandle | null): void;
}

export default function MindmapCanvas(props: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<MindmapEngine | null>(null);
  const propsRef = useRef(props);

  useEffect(() => {
    propsRef.current = props;
  });

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    let engine: MindmapEngine;
    try {
      engine = new MindmapEngine(container, {
        onHover: (s) => propsRef.current.onHover(s),
        onSelect: (s) => propsRef.current.onSelect(s),
        onDoubleClick: (s) => propsRef.current.onDoubleClick(s),
        onCardAction: (s, action) => propsRef.current.onCardAction(s, action),
        onMark: (id) => propsRef.current.onMark(id),
        onMarkFrame: (ids) => propsRef.current.onMarkFrame(ids),
        onDragStart: (id, x, y) => propsRef.current.onDragStart(id, x, y),
        onDragMove: (x, y) => propsRef.current.onDragMove(x, y),
        onDragEnd: (x, y) => propsRef.current.onDragEnd(x, y),
        onDragCancel: () => propsRef.current.onDragCancel(),
      });
    } catch (err) {
      console.error(err);
      const note = document.createElement("div");
      note.className = "stage-fallback";
      note.textContent = "WebGL ist in diesem Browser nicht verfügbar. Das Board funktioniert trotzdem.";
      container.appendChild(note);
      return () => note.remove();
    }
    engineRef.current = engine;
    const p = propsRef.current;
    engine.setData(p);
    engine.setHighlight(p.highlightKey);
    engine.setSelected(p.selectedKey);
    engine.setMarked(p.markedKeys);
    engine.setMarkMode(p.markMode);
    engine.setLinking(p.linkFrom);
    engine.setSearch(p.searchKeys);
    engine.setOverlays(p.overlayRef.current, p.noteRef.current);
    propsRef.current.onReady({
      pick: (x, y) => engine.pick(x, y),
      pickAt: (x, y) => engine.pickAt(x, y),
      focusNode: (id) => engine.focusNode(id),
      focusBoard: (id) => engine.focusBoard(id),
      focusMirror: (id) => engine.focusMirror(id),
      panTo: (keys) => engine.panTo(keys),
      fitView: () => engine.fitView(true),
      setDropTarget: (key, zone) => engine.setDropTarget(key, zone),
    });
    return () => {
      propsRef.current.onReady(null);
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  const { boards, nodes, links, tasks, collapsed, openMirrors } = props;
  const { highlightKey, selectedKey, markedKeys, markMode, linkFrom, searchKeys } = props;

  useEffect(() => {
    engineRef.current?.setData({ boards, nodes, links, tasks, collapsed, openMirrors });
  }, [boards, nodes, links, tasks, collapsed, openMirrors]);

  useEffect(() => {
    engineRef.current?.setHighlight(highlightKey);
  }, [highlightKey]);

  useEffect(() => {
    engineRef.current?.setSelected(selectedKey);
  }, [selectedKey]);

  useEffect(() => {
    engineRef.current?.setMarked(markedKeys);
  }, [markedKeys]);

  useEffect(() => {
    engineRef.current?.setMarkMode(markMode);
  }, [markMode]);

  useEffect(() => {
    engineRef.current?.setLinking(linkFrom);
  }, [linkFrom]);

  useEffect(() => {
    engineRef.current?.setSearch(searchKeys);
  }, [searchKeys]);

  return <div ref={containerRef} style={{ position: "absolute", inset: 0 }} data-mindmap-canvas="" />;
}
