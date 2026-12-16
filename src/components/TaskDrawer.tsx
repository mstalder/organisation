"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type RefObject } from "react";
import { STATUSES, STATUS_META, type Board, type ChecklistItem, type MindNode, type Task, type UserRef } from "@/lib/types";
import { newId, relativeTime } from "./client";
import { CloseIcon, LinkIcon, PencilIcon, PlusIcon, TrashIcon } from "./Icons";
import RichText from "./RichText";

export interface TaskPatchBody {
  title?: string;
  description?: string;
  status?: Task["status"];
  dueDate?: string | null;
  checklist?: ChecklistItem[];
  nodeId?: number | null;
  boardId?: number;
  position?: number;
  assigneeId?: number | null;
}

interface Props {
  task: Task;
  boards: Board[];
  nodes: MindNode[];
  tasks: Task[];
  /** Alle registrierten Benutzer (Auswahl «Zuständig»). */
  users: UserRef[];
  /** Angemeldete Person, in der Auswahl mit «(du)» markiert. */
  meId: number;
  onClose(): void;
  onPatch(patch: TaskPatchBody): void;
  onDelete(): void;
  onShowInMindmap(nodeId: number): void;
  onShowInBoard(taskId: number): void;
  onCreateNode(parentId: number | null): void;
}

/** Lässt ein Textfeld mit dem Inhalt wachsen: der ganze Text ist sichtbar, ohne eigenen Scrollbalken. */
function useAutoGrow(ref: RefObject<HTMLTextAreaElement | null>, value: string, active: boolean) {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!active || !el) return;
    const fit = () => {
      // Kurz auf "auto" setzen, um die Inhaltshöhe zu messen; die Scrollposition der Ansicht bleibt dabei stehen.
      const scroller = el.closest(".drawer");
      const top = scroller?.scrollTop ?? 0;
      el.style.height = "auto";
      el.style.height = `${el.scrollHeight + el.offsetHeight - el.clientHeight}px`;
      if (scroller) scroller.scrollTop = top;
    };
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [ref, value, active]);
}

export default function TaskDrawer({ task, boards, nodes, tasks, users, meId, ...cb }: Props) {
  const [title, setTitle] = useState(task.title);
  const [description, setDescription] = useState(task.description);
  const [editingDesc, setEditingDesc] = useState(false);
  const [newItem, setNewItem] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const board = boards.find((b) => b.id === task.boardId);
  // Zuständig sein kann, wer das Board sieht (Admins sehen alle); eine bisherige Zuweisung bleibt wählbar.
  const assignable = users.filter(
    (u) => u.role === "admin" || u.id === task.assigneeId || (board?.memberIds.includes(u.id) ?? true),
  );
  const titleRef = useRef<HTMLTextAreaElement>(null);
  const descRef = useRef<HTMLTextAreaElement>(null);
  useAutoGrow(titleRef, title, true);
  useAutoGrow(descRef, description, editingDesc);

  // Bearbeiten beginnt: Fokus ins Textfeld, Cursor ans Ende, ohne dass die Ansicht springt.
  useEffect(() => {
    const el = descRef.current;
    if (!editingDesc || !el) return;
    el.focus({ preventScroll: true });
    el.setSelectionRange(el.value.length, el.value.length);
  }, [editingDesc]);

  const onDescriptionClick = (e: ReactMouseEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest("a")) return; // Links öffnen sich normal
    if (window.getSelection()?.toString()) return; // markierter Text (z. B. zum Kopieren) bleibt markiert
    setEditingDesc(true);
  };

  const nodeById = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);
  const path = useMemo(() => {
    const list: MindNode[] = [];
    let cur = task.nodeId !== null ? nodeById.get(task.nodeId) : undefined;
    const seen = new Set<number>();
    while (cur && !seen.has(cur.id)) {
      seen.add(cur.id);
      list.unshift(cur);
      cur = cur.parentId !== null ? nodeById.get(cur.parentId) : undefined;
    }
    return list;
  }, [task.nodeId, nodeById]);

  const linkedNodeIds = useMemo(
    () => new Set(tasks.filter((t) => t.nodeId !== null && t.id !== task.id).map((t) => t.nodeId!)),
    [tasks, task.id],
  );
  const linkable = nodes.filter((n) => n.boardId === task.boardId && !linkedNodeIds.has(n.id));
  const branches = nodes.filter((n) => n.boardId === task.boardId && n.parentId === null);

  const saveTitle = () => {
    const t = title.trim();
    if (!t) setTitle(task.title);
    else if (t !== task.title) cb.onPatch({ title: t });
  };
  const saveDescription = () => {
    if (description !== task.description) cb.onPatch({ description });
  };
  const setChecklist = (list: ChecklistItem[]) => cb.onPatch({ checklist: list });

  // Beim Schliessen noch nicht gespeicherte Texteingaben übernehmen.
  const latest = { saveTitle, saveDescription, onClose: cb.onClose };
  const close = () => {
    latest.saveTitle();
    latest.saveDescription();
    latest.onClose();
  };
  const closeRef = useRef(close);
  useEffect(() => {
    closeRef.current = close;
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const done = task.checklist.filter((c) => c.done).length;

  return (
    <>
      <div className="backdrop" onClick={close} />
      <aside className="drawer" role="dialog" aria-modal="true" aria-label={`Task: ${task.title}`}>
        <div className="drawer-head">
          <span className="mut">
            {board ? board.title : "Board"} › {STATUS_META[task.status].label}
          </span>
          <button type="button" className="icon-btn" aria-label="Schliessen" onClick={close}>
            <CloseIcon />
          </button>
        </div>

        <textarea
          ref={titleRef}
          className="title-input"
          rows={1}
          value={title}
          maxLength={160}
          aria-label="Titel"
          onChange={(e) => setTitle(e.target.value.replace(/\s*\n\s*/g, " "))}
          onBlur={saveTitle}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              e.currentTarget.blur();
            }
          }}
        />

        <div className="field">
          <div className="field-head">
            <label className="label" htmlFor="task-desc">
              Beschreibung
            </label>
            {!editingDesc && description.trim() && (
              <button type="button" className="linklike field-action" onClick={() => setEditingDesc(true)}>
                <PencilIcon size={13} />
                Bearbeiten
              </button>
            )}
          </div>
          {editingDesc ? (
            <>
              <textarea
                ref={descRef}
                id="task-desc"
                className="input desc-editor"
                maxLength={5000}
                placeholder="Worum geht es? Details, Gedanken, Links …"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                onBlur={() => {
                  saveDescription();
                  setEditingDesc(false);
                }}
                onKeyDown={(e) => {
                  // Esc bzw. Cmd/Ctrl+Enter beenden nur das Bearbeiten, nicht die ganze Ansicht.
                  if (e.key === "Escape" || (e.key === "Enter" && (e.metaKey || e.ctrlKey))) {
                    e.preventDefault();
                    e.stopPropagation();
                    e.currentTarget.blur();
                  }
                }}
              />
              <div className="desc-hint">
                <span>Wird automatisch gespeichert. Zeilen mit «- » werden zur Liste, Links sind anklickbar.</span>
                <button
                  type="button"
                  className="btn btn-sm"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => descRef.current?.blur()}
                >
                  Fertig
                </button>
              </div>
            </>
          ) : description.trim() ? (
            <div className="desc-view" onClick={onDescriptionClick}>
              <RichText text={description} />
            </div>
          ) : (
            <button type="button" className="desc-empty" onClick={() => setEditingDesc(true)}>
              <PlusIcon size={14} />
              Beschreibung hinzufügen …
            </button>
          )}
        </div>

        <div className="grid2">
          <div className="field">
            <label className="label" htmlFor="task-status">
              Status
            </label>
            <select
              id="task-status"
              className="input"
              value={task.status}
              onChange={(e) => cb.onPatch({ status: e.target.value as Task["status"] })}
            >
              {STATUSES.map((s) => (
                <option key={s} value={s}>
                  {STATUS_META[s].label}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label className="label" htmlFor="task-due">
              Fällig
            </label>
            <input
              id="task-due"
              className="input"
              type="date"
              value={task.dueDate ?? ""}
              onChange={(e) => cb.onPatch({ dueDate: e.target.value || null })}
            />
          </div>
        </div>

        <div className="field">
          <label className="label" htmlFor="task-assignee">
            Zuständig
          </label>
          <select
            id="task-assignee"
            className="input"
            value={task.assigneeId ?? ""}
            onChange={(e) => cb.onPatch({ assigneeId: e.target.value ? Number(e.target.value) : null })}
          >
            <option value="">Nicht zugewiesen</option>
            {assignable.map((u) => (
              <option key={u.id} value={u.id}>
                {u.displayName}
                {u.id === meId ? " (du)" : ""}
              </option>
            ))}
          </select>
        </div>

        <div className="field">
          <label className="label" htmlFor="task-board">
            Board
          </label>
          <select
            id="task-board"
            className="input"
            value={task.boardId}
            onChange={(e) => cb.onPatch({ boardId: Number(e.target.value) })}
          >
            {boards.map((b) => (
              <option key={b.id} value={b.id}>
                {b.letter} · {b.title}
              </option>
            ))}
          </select>
        </div>

        <div className="field" style={{ gap: 10 }}>
          <span className="label">
            Checkliste{task.checklist.length > 0 ? ` · ${done}/${task.checklist.length}` : ""}
          </span>
          {task.checklist.length > 0 && (
            <div className="progress" aria-hidden="true">
              <span style={{ width: `${(done / task.checklist.length) * 100}%` }} />
            </div>
          )}
          {task.checklist.map((item) => (
            <div key={item.id} className={`check-row${item.done ? " done" : ""}`}>
              <input
                type="checkbox"
                checked={item.done}
                aria-label={item.text}
                onChange={(e) =>
                  setChecklist(task.checklist.map((c) => (c.id === item.id ? { ...c, done: e.target.checked } : c)))
                }
              />
              <input
                key={item.text}
                className="check-text"
                defaultValue={item.text}
                maxLength={300}
                aria-label="Checklistenpunkt"
                onBlur={(e) => {
                  const text = e.target.value.trim();
                  if (!text) e.target.value = item.text;
                  else if (text !== item.text) {
                    setChecklist(task.checklist.map((c) => (c.id === item.id ? { ...c, text } : c)));
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") (e.target as HTMLInputElement).blur();
                }}
              />
              <button
                type="button"
                className="icon-btn"
                aria-label="Punkt entfernen"
                onClick={() => setChecklist(task.checklist.filter((c) => c.id !== item.id))}
              >
                <CloseIcon size={14} />
              </button>
            </div>
          ))}
          <form
            style={{ display: "flex", gap: 8 }}
            onSubmit={(e) => {
              e.preventDefault();
              const text = newItem.trim();
              if (!text) return;
              setChecklist([...task.checklist, { id: newId(), text, done: false }]);
              setNewItem("");
            }}
          >
            <input
              className="input"
              placeholder="Punkt hinzufügen …"
              value={newItem}
              maxLength={300}
              onChange={(e) => setNewItem(e.target.value)}
            />
            <button type="submit" className="btn" aria-label="Punkt hinzufügen" disabled={!newItem.trim()}>
              <PlusIcon size={14} />
            </button>
          </form>
        </div>

        <div className="link-panel">
          <span className="link-panel-title">
            <LinkIcon size={15} strokeWidth={2} />
            {task.nodeId !== null ? "Verknüpft mit Mindmap-Knoten" : "Noch nicht mit der Mindmap verknüpft"}
          </span>
          {task.nodeId !== null && path.length > 0 ? (
            <>
              <div className="path">
                <span className="pill">
                  <span className="dot" style={{ background: board?.color }} />
                  {board?.title}
                </span>
                {path.map((n, i) => (
                  <span key={n.id} style={{ display: "contents" }}>
                    <span style={{ color: "var(--muted)" }}>›</span>
                    <span className={`pill${i === path.length - 1 ? " on" : ""}`}>{n.title}</span>
                  </span>
                ))}
              </div>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <button
                  type="button"
                  className="btn btn-primary"
                  style={{ flex: "1 1 140px", minHeight: 44 }}
                  onClick={() => cb.onShowInMindmap(task.nodeId!)}
                >
                  In Mindmap zeigen
                </button>
                <button
                  type="button"
                  className="btn"
                  style={{ flex: "1 1 140px", minHeight: 44, background: "#23232F", borderColor: "#23232F" }}
                  onClick={() => cb.onShowInBoard(task.id)}
                >
                  Im Board zeigen
                </button>
              </div>
              <button type="button" className="linklike" style={{ color: "var(--muted)", alignSelf: "flex-start" }} onClick={() => cb.onPatch({ nodeId: null })}>
                Verknüpfung lösen
              </button>
            </>
          ) : (
            <>
              {linkable.length > 0 && (
                <select
                  className="input"
                  value=""
                  aria-label="Mit vorhandenem Knoten verknüpfen"
                  onChange={(e) => e.target.value && cb.onPatch({ nodeId: Number(e.target.value) })}
                >
                  <option value="">Mit vorhandenem Knoten verknüpfen …</option>
                  {linkable.map((n) => (
                    <option key={n.id} value={n.id}>
                      {n.title}
                    </option>
                  ))}
                </select>
              )}
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                <span className="mut">Als neuen Knoten anlegen unter</span>
                <select
                  className="input"
                  style={{ flex: "1 1 180px", width: "auto" }}
                  value=""
                  aria-label="Neuen Knoten anlegen unter"
                  onChange={(e) => {
                    if (!e.target.value) return;
                    cb.onCreateNode(e.target.value === "root" ? null : Number(e.target.value));
                  }}
                >
                  <option value="">Knoten wählen …</option>
                  <option value="root">{board?.title ?? "Board"} (Wurzel)</option>
                  {branches.map((n) => (
                    <option key={n.id} value={n.id}>
                      {n.title}
                    </option>
                  ))}
                </select>
              </div>
              <span className="mut" style={{ fontSize: 12 }}>
                Tipp: Du kannst die Karte auch direkt auf einen Knoten in der Mindmap ziehen.
              </span>
            </>
          )}
        </div>

        <div className="drawer-foot">
          <span>
            Zuletzt geändert {relativeTime(task.updatedAt)}
            {task.updatedBy ? ` von ${task.updatedBy}` : ""}
          </span>
          {confirmDelete ? (
            <span style={{ display: "flex", gap: 6 }}>
              <button type="button" className="btn btn-sm" onClick={() => setConfirmDelete(false)}>
                Abbrechen
              </button>
              <button type="button" className="btn btn-sm btn-danger" onClick={cb.onDelete}>
                Endgültig löschen
              </button>
            </span>
          ) : (
            <button type="button" className="btn btn-sm btn-danger" onClick={() => setConfirmDelete(true)}>
              <TrashIcon size={14} />
              Löschen
            </button>
          )}
        </div>
      </aside>
    </>
  );
}
