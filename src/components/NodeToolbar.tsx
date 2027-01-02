"use client";

import { useEffect, useRef, useState, type FormEvent, type SyntheticEvent } from "react";
import type { ChecklistState } from "@/lib/checklist";
import type { NodeTodo } from "@/lib/types";
import { clip } from "./client";
import {
  ArrowDownIcon,
  ArrowRightIcon,
  ArrowUpIcon,
  CheckSquareIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CloseIcon,
  ConnectIcon,
  CopyIcon,
  PasteIcon,
  PencilIcon,
  PlusIcon,
  SummaryIcon,
  TrashIcon,
} from "./Icons";

export type ToolbarMode = "menu" | "add" | "rename" | "delete";

interface Props {
  kind: "root" | "node";
  title: string;
  hasTask: boolean;
  /** Knoten-Task, nur in der Mindmap (null: keiner). */
  todo: NodeTodo | null;
  descendants: number;
  /** So viele Karten hängen darunter: Unterknoten und Spiegel. */
  cardsBelow: number;
  /** Zugeklappt: Sie sind in der Mindmap ausgeblendet. */
  folded: boolean;
  /** Titel der Tasks, die mit dem Knoten oder einem seiner Unterknoten verknüpft sind. */
  linkedTasks: string[];
  /** Übergeordneter Task, in dessen Checkliste sich der Knoten eintragen lässt (null: keiner). */
  checklist: { taskTitle: string; state: ChecklistState } | null;
  initialMode: ToolbarMode;
  /** Was zum Einfügen bereitliegt: «Titel» bzw. «3 Knoten» (null: nichts). */
  copied: string | null;
  /** Den Knoten samt Unterknoten kopieren. */
  onCopy(): void;
  onPaste(): void;
  /** Kopierte Liste ins Feld für einen neuen Knoten eingefügt: Jeder Punkt wird ein Knoten. false: Es ist keine Liste. */
  onPasteList(text: string): boolean;
  onAddChild(title: string): void;
  onRename(title: string): void;
  /** withTasks: verknüpfte Tasks mitlöschen, statt nur ihre Verknüpfung zu lösen. */
  onDelete(withTasks: boolean): void;
  onMakeTask(): void;
  /** Als Knoten-Task kennzeichnen bzw. das Kästchen wieder entfernen. */
  onToggleTodo(): void;
  onOpenTask(): void;
  onAddToChecklist(): void;
  /** Ziel für eine Verbindung wählen. */
  onConnect(): void;
  /** Zettel «Claude-Input» öffnen bzw. schliessen (null: Es gibt keine Unterknoten). */
  onToggleNote: (() => void) | null;
  noteOpen: boolean;
  onToggleFold(): void;
  /** Gibt es darüber bzw. darunter einen Geschwisterknoten, mit dem er den Platz tauschen kann? */
  canMoveUp: boolean;
  canMoveDown: boolean;
  /** Unter den Geschwistern eins nach oben (-1) bzw. nach unten (1) schieben. */
  onMove(dir: -1 | 1): void;
  onEditBoard(): void;
  onClose(): void;
}

const CHECKLIST_BUTTON: Record<ChecklistState, { label: string; className: string; title: (task: string) => string }> = {
  add: { label: "In Checkliste", className: "tb", title: (task) => `Als Checklistenpunkt in «${task}» eintragen` },
  open: { label: "Auf Checkliste", className: "tb listed", title: (task) => `Steht in der Checkliste von «${task}»` },
  done: { label: "Abgehakt", className: "tb done", title: (task) => `In der Checkliste von «${task}» abgehakt` },
};

/** «A» · «A» und «B» · «A», «B» und «C» · «A», «B» und 3 weitere */
function titleList(titles: string[]) {
  const quoted = titles.map((t) => `«${clip(t)}»`);
  if (quoted.length > 3) return `${quoted.slice(0, 2).join(", ")} und ${quoted.length - 2} weitere`;
  if (quoted.length === 1) return quoted[0];
  return `${quoted.slice(0, -1).join(", ")} und ${quoted[quoted.length - 1]}`;
}

export default function NodeToolbar(props: Props) {
  const [mode, setMode] = useState<ToolbarMode>(props.kind === "root" && props.initialMode !== "add" ? "menu" : props.initialMode);
  const [value, setValue] = useState(props.initialMode === "rename" ? props.title : "");
  const inputRef = useRef<HTMLInputElement>(null);

  // autoFocus greift nicht, solange die Leiste unsichtbar ist: Die Mindmap-Szene blendet sie erst im
  // nächsten Frame ein, nach einer Kamerafahrt evtl. später. Deshalb nachfassen, bis das Feld den
  // Fokus hat – ausser es wird inzwischen in einem anderen Feld getippt.
  useEffect(() => {
    if (mode !== "add" && mode !== "rename") return;
    const until = performance.now() + 1500;
    let raf = 0;
    const tryFocus = () => {
      const input = inputRef.current;
      const active = document.activeElement;
      if (!input || active === input) return;
      if (active instanceof HTMLElement && active.closest("input, textarea, select, [contenteditable='true']")) return;
      input.focus();
      if (document.activeElement !== input && performance.now() < until) raf = requestAnimationFrame(tryFocus);
    };
    raf = requestAnimationFrame(tryFocus);
    return () => cancelAnimationFrame(raf);
  }, [mode]);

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

  const taskCount = props.linkedTasks.length;
  const nodeLabel = `«${props.title}»${props.descendants > 0 ? ` und ${props.descendants} Unterknoten` : ""}`;

  return (
    <div className="node-toolbar-inner" onPointerDown={stop} onDoubleClick={stop} role="toolbar" aria-label="Knoten bearbeiten">
      {(mode === "add" || mode === "rename") && (
        <form onSubmit={submit}>
          <input
            ref={inputRef}
            autoFocus
            value={value}
            maxLength={160}
            placeholder={mode === "add" ? `Neuer Knoten unter «${props.title}»` : "Titel"}
            aria-label={mode === "add" ? "Titel des neuen Knotens" : "Neuer Titel"}
            onChange={(e) => setValue(e.target.value)}
            onPaste={(e) => {
              if (mode !== "add" || value.trim()) return;
              if (props.onPasteList(e.clipboardData.getData("text/plain"))) e.preventDefault();
            }}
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

      {mode === "delete" && taskCount === 0 && (
        <>
          <span style={{ fontSize: 12, color: "var(--text-2)", padding: "0 6px" }}>{nodeLabel} löschen?</span>
          <button type="button" className="tb" autoFocus onClick={() => setMode("menu")}>
            Abbrechen
          </button>
          <button type="button" className="tb danger" onClick={() => props.onDelete(false)}>
            <TrashIcon size={14} />
            Löschen
          </button>
        </>
      )}

      {mode === "delete" && taskCount > 0 && (
        <div className="tb-confirm" role="group" aria-label="Löschen bestätigen">
          <strong>{nodeLabel} löschen?</strong>
          <span>
            {taskCount === 1 ? "Verknüpfter Task" : `${taskCount} verknüpfte Tasks`}: {titleList(props.linkedTasks)}.{" "}
            {taskCount === 1 ? "Soll er auch gelöscht werden?" : "Sollen sie auch gelöscht werden?"}
          </span>
          <div className="tb-confirm-actions">
            <button type="button" className="tb" autoFocus onClick={() => setMode("menu")}>
              Abbrechen
            </button>
            <button type="button" className="tb" onClick={() => props.onDelete(false)}>
              {taskCount === 1 ? "Task behalten" : "Tasks behalten"}
            </button>
            <button type="button" className="tb danger" onClick={() => props.onDelete(true)}>
              <TrashIcon size={14} />
              {taskCount === 1 ? "Task auch löschen" : "Tasks auch löschen"}
            </button>
          </div>
        </div>
      )}

      {mode === "menu" && (
        <>
          <button type="button" className="tb" onClick={() => open("add")} title="Unterknoten hinzufügen (N oder Tab)">
            <PlusIcon size={14} />
            Knoten
          </button>
          {props.copied !== null && (
            <button type="button" className="tb" onClick={props.onPaste} title={`${props.copied} hier einfügen (⌘/Strg+V)`}>
              <PasteIcon size={14} />
              Einfügen
            </button>
          )}
          {props.kind === "root" ? (
            <button type="button" className="tb" onClick={props.onEditBoard}>
              <PencilIcon size={14} />
              Board bearbeiten
            </button>
          ) : (
            <>
              <button type="button" className="tb" onClick={() => open("rename")} title="Umbenennen (Enter)">
                <PencilIcon size={14} />
                <span className="tb-opt">Umbenennen</span>
              </button>
              <button
                type="button"
                className="tb"
                onClick={props.onCopy}
                title={`${props.descendants > 0 ? "Mit Unterknoten kopieren" : "Kopieren"} (⌘/Strg+C)`}
              >
                <CopyIcon size={14} />
                <span className="tb-opt">Kopieren</span>
              </button>
              {props.hasTask ? (
                <button type="button" className="tb" onClick={props.onOpenTask}>
                  <ArrowRightIcon size={14} />
                  Task öffnen
                </button>
              ) : (
                <button type="button" className="tb" onClick={props.onMakeTask} title="Als Task ins Board stellen">
                  <ArrowRightIcon size={14} />
                  Als Task
                </button>
              )}
              {!props.hasTask && (
                <button
                  type="button"
                  className={`tb${props.todo ? " listed" : ""}`}
                  onClick={props.onToggleTodo}
                  aria-pressed={props.todo !== null}
                  title={props.todo ? "Kästchen wieder entfernen" : "Mit Kästchen zum Abhaken, nur hier in der Mindmap (nicht im Board)"}
                >
                  <CheckSquareIcon size={14} />
                  Knoten-Task
                </button>
              )}
              {props.checklist && (
                <button
                  type="button"
                  className={CHECKLIST_BUTTON[props.checklist.state].className}
                  onClick={props.onAddToChecklist}
                  title={CHECKLIST_BUTTON[props.checklist.state].title(clip(props.checklist.taskTitle))}
                >
                  <CheckSquareIcon size={14} />
                  {CHECKLIST_BUTTON[props.checklist.state].label}
                </button>
              )}
              <button type="button" className="tb" onClick={props.onConnect} title="Mit einem anderen Knoten verbinden">
                <ConnectIcon size={14} />
                Verbinden
              </button>
              {props.onToggleNote && (
                <button
                  type="button"
                  className={`tb${props.noteOpen ? " listed" : ""}`}
                  onClick={props.onToggleNote}
                  aria-pressed={props.noteOpen}
                  title="Unterknoten als Text für Claude, zum Kopieren"
                >
                  <SummaryIcon size={14} />
                  Claude-Input
                </button>
              )}
              {props.cardsBelow > 0 && (
                <button
                  type="button"
                  className={`tb${props.folded ? " listed" : ""}`}
                  onClick={props.onToggleFold}
                  aria-pressed={props.folded}
                  title={props.folded ? `${props.cardsBelow} Unterknoten wieder zeigen` : "Unterknoten ausblenden"}
                >
                  {props.folded ? <ChevronRightIcon size={14} /> : <ChevronLeftIcon size={14} />}
                  <span className="tb-opt">{props.folded ? `Aufklappen (${props.cardsBelow})` : "Zuklappen"}</span>
                </button>
              )}
              {(props.canMoveUp || props.canMoveDown) && (
                <>
                  <button
                    type="button"
                    className="tb"
                    onClick={() => props.onMove(-1)}
                    disabled={!props.canMoveUp}
                    aria-label="Nach oben"
                    title="Nach oben (Alt+↑)"
                  >
                    <ArrowUpIcon size={14} />
                  </button>
                  <button
                    type="button"
                    className="tb"
                    onClick={() => props.onMove(1)}
                    disabled={!props.canMoveDown}
                    aria-label="Nach unten"
                    title="Nach unten (Alt+↓)"
                  >
                    <ArrowDownIcon size={14} />
                  </button>
                </>
              )}
            </>
          )}
          <div className="tb-end">
            {props.kind === "node" && (
              <>
                <span className="tb-sep" />
                <button type="button" className="tb danger" onClick={() => open("delete")} aria-label="Knoten löschen" title="Löschen (Entf)">
                  <TrashIcon size={14} />
                </button>
              </>
            )}
            <button type="button" className="tb" onClick={props.onClose} aria-label="Auswahl aufheben">
              <CloseIcon size={14} />
            </button>
          </div>
        </>
      )}
    </div>
  );
}
