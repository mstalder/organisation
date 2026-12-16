"use client";

import { useEffect, useRef, type RefObject } from "react";
import type { Board, MindNode, Task } from "@/lib/types";
import { MindmapEngine, type EngineCallbacks } from "./engine";
import type { Layout3d, MindSelection } from "./keys";

export interface MindmapHandle {
  pick(clientX: number, clientY: number): MindSelection | null;
  focusNode(nodeId: number): void;
  focusBoard(boardId: number): void;
  fitView(): void;
  setDropTarget(key: string | null): void;
}

interface Props extends EngineCallbacks {
  boards: Board[];
  nodes: MindNode[];
  tasks: Task[];
  /** Zugeklappte Knoten. */
  collapsed: ReadonlySet<number>;
  layout: Layout3d;
  highlightKey: string | null;
  selectedKey: string | null;
  overlayRef: RefObject<HTMLDivElement | null>;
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
    const { boards, nodes, tasks, collapsed, layout, highlightKey, selectedKey, overlayRef } = propsRef.current;
    engine.setLayout(layout);
    engine.setData({ boards, nodes, tasks, collapsed });
    engine.setHighlight(highlightKey);
    engine.setSelected(selectedKey);
    engine.setOverlay(overlayRef.current);
    propsRef.current.onReady({
      pick: (x, y) => engine.pick(x, y),
      focusNode: (id) => engine.focusNode(id),
      focusBoard: (id) => engine.focusBoard(id),
      fitView: () => engine.fitView(true),
      setDropTarget: (key) => engine.setDropTarget(key),
    });
    return () => {
      propsRef.current.onReady(null);
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  const { boards, nodes, tasks, collapsed, layout, highlightKey, selectedKey } = props;

  useEffect(() => {
    engineRef.current?.setData({ boards, nodes, tasks, collapsed });
  }, [boards, nodes, tasks, collapsed]);

  useEffect(() => {
    engineRef.current?.setLayout(layout);
  }, [layout]);

  useEffect(() => {
    engineRef.current?.setHighlight(highlightKey);
  }, [highlightKey]);

  useEffect(() => {
    engineRef.current?.setSelected(selectedKey);
  }, [selectedKey]);

  return <div ref={containerRef} style={{ position: "absolute", inset: 0 }} data-mindmap-canvas="" />;
}
