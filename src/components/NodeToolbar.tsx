"use client";

import { useState, type FormEvent, type SyntheticEvent } from "react";
import { ArrowRightIcon, CloseIcon, PencilIcon, PlusIcon, TrashIcon } from "./Icons";

export type ToolbarMode = "menu" | "add" | "rename" | "delete";

interface Props {
  kind: "root" | "node";
  title: string;
  hasTask: boolean;
  descendants: number;
  initialMode: ToolbarMode;
  onAddChild(title: string): void;
  onRename(title: string): void;
  onDelete(): void;
  onMakeTask(): void;
  onOpenTask(): void;
  onEditBoard(): void;
  onClose(): void;
}

export default function NodeToolbar(props: Props) {
  const [mode, setMode] = useState<ToolbarMode>(props.kind === "root" && props.initialMode !== "add" ? "menu" : props.initialMode);
  const [value, setValue] = useState(props.initialMode === "rename" ? props.title : "");

  const open = (next: ToolbarMode) => {
    setValue(next === "rename" ? props.title : "");
    setMode(next);
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const t = value.trim();
    if (!t) return;
    if (mode === "add") {
      props.onAddChild(t);
      setValue("");
    } else if (mode === "rename") {
      if (t !== props.title) props.onRename(t);
      setMode("menu");
    }
  };

  const stop = (e: SyntheticEvent) => e.stopPropagation();

  return (
    <div className="node-toolbar-inner" onPointerDown={stop} onDoubleClick={stop} role="toolbar" aria-label="Knoten bearbeiten">
      {(mode === "add" || mode === "rename") && (
        <form onSubmit={submit} style={{ display: "flex", gap: 4, margin: 0 }}>
          <input
            autoFocus
            value={value}
            maxLength={120}
            placeholder={mode === "add" ? `Neuer Knoten unter «${props.title}»` : "Titel"}
            aria-label={mode === "add" ? "Titel des neuen Knotens" : "Neuer Titel"}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.stopPropagation();
                setMode("menu");
              }
            }}
          />
          <button type="submit" className="tb primary" disabled={!value.trim()}>
            {mode === "add" ? "Hinzufügen" : "Speichern"}
          </button>
          <button type="button" className="tb" onClick={() => setMode("menu")} aria-label="Abbrechen">
            <CloseIcon size={14} />
          </button>
        </form>
      )}

      {mode === "delete" && (
        <>
          <span style={{ fontSize: 12, color: "var(--text-2)", padding: "0 6px" }}>
            «{props.title}»{props.descendants > 0 ? ` und ${props.descendants} Unterknoten` : ""} löschen?
          </span>
          <button type="button" className="tb" onClick={() => setMode("menu")}>
            Abbrechen
          </button>
          <button type="button" className="tb danger" onClick={props.onDelete}>
            <TrashIcon size={14} />
            Löschen
          </button>
        </>
      )}

      {mode === "menu" && (
        <>
          <button type="button" className="tb" onClick={() => open("add")} title="Unterknoten hinzufügen (Tab)">
            <PlusIcon size={14} />
            Knoten
          </button>
          {props.kind === "root" ? (
            <button type="button" className="tb" onClick={props.onEditBoard}>
              <PencilIcon size={14} />
              Board bearbeiten
            </button>
          ) : (
            <>
              <button type="button" className="tb" onClick={() => open("rename")} title="Umbenennen (Enter)">
                <PencilIcon size={14} />
                Umbenennen
              </button>
              {props.hasTask ? (
                <button type="button" className="tb" onClick={props.onOpenTask}>
                  <ArrowRightIcon size={14} />
                  Task öffnen
                </button>
              ) : (
                <button type="button" className="tb" onClick={props.onMakeTask} title="Als Task in «Ideen» anlegen">
                  <ArrowRightIcon size={14} />
                  Als Task
                </button>
              )}
              <span className="tb-sep" />
              <button type="button" className="tb danger" onClick={() => open("delete")} aria-label="Knoten löschen" title="Löschen (Entf)">
                <TrashIcon size={14} />
              </button>
            </>
          )}
          <button type="button" className="tb" onClick={props.onClose} aria-label="Auswahl aufheben">
            <CloseIcon size={14} />
          </button>
        </>
      )}
    </div>
  );
}
