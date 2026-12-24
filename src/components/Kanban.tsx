"use client";

import { memo, useState, type FormEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { STATUSES, STATUS_META, type Board, type Status, type Task } from "@/lib/types";
import { formatDue, initials, isOverdue } from "./client";
import { CalendarIcon, CheckSquareIcon, LinkIcon, NotesIcon, PlusIcon } from "./Icons";
import { columnEffect, dragName, type DragState } from "./dnd";

export type BoardMode = "einzeln" | "ebenen" | "gestapelt";

interface Props {
  boards: Board[];
  mode: BoardMode;
  tasks: Task[];
  /** Die Tasks sind durch eine Suche gefiltert. */
  filtered?: boolean;
  nodeTitles: Map<number, string>;
  /** Anzeigenamen nach Benutzer-ID (für die zuständige Person auf der Karte). */
  userNames: Map<number, string>;
  highlightTaskId: number | null;
  /** Kurz aufleuchten lassen (eben angelegt, verschoben oder angesprungen). */
  flashTaskIds: readonly number[];
  drag: DragState | null;
  onHoverTask(id: number | null): void;
  onOpenTask(id: number): void;
  onShowNode(nodeId: number): void;
  onCardPointerDown(e: ReactPointerEvent<HTMLElement>, task: Task): void;
  onQuickAdd(boardId: number, status: Status, title: string): void;
}

export function sortTasks(list: Task[]) {
  return [...list].sort((a, b) => a.position - b.position || a.id - b.id);
}

function Kanban(props: Props) {
  const { boards, mode } = props;
  if (boards.length === 0) {
    return <div className="empty-col">Alle Ebenen sind ausgeblendet. Blende oben mindestens ein Board ein.</div>;
  }
  if (mode === "gestapelt") {
    return (
      <div>
        {boards.map((board) => {
          const count = props.tasks.filter((t) => t.boardId === board.id).length;
          return (
            <section className="lane" key={board.id} aria-label={board.title}>
              <div className="lane-head">
                <span className="sq" style={{ background: board.color }}>
                  {board.letter}
                </span>
                {board.title}
                <span className="mut" style={{ fontWeight: 500 }}>
                  {count} {count === 1 ? "Task" : "Tasks"}
                </span>
              </div>
              <Columns {...props} boards={[board]} lane={board.id} />
            </section>
          );
        })}
      </div>
    );
  }
  return <Columns {...props} lane={null} />;
}

export default memo(Kanban);

function Columns(props: Props & { lane: number | null }) {
  const { boards, tasks, lane } = props;
  const boardIds = new Set(boards.map((b) => b.id));
  const own = tasks.filter((t) => boardIds.has(t.boardId));
  return (
    <div className="kanban">
      {STATUSES.map((status) => (
        <Column key={status} {...props} status={status} list={sortTasks(own.filter((t) => t.status === status))} lane={lane} />
      ))}
    </div>
  );
}

function Column(props: Props & { status: Status; list: Task[]; lane: number | null }) {
  const { status, list, lane, boards, drag } = props;
  const meta = STATUS_META[status];
  const [adding, setAdding] = useState(false);
  const target = drag?.target?.kind === "column" && drag.target.status === status && drag.target.lane === lane ? drag.target : null;
  const boardById = new Map(boards.map((b) => [b.id, b]));
  const draggedTaskId = drag?.kind === "task" ? drag.taskId : null;
  const visible = list.filter((t) => t.id !== draggedTaskId);
  const insertAt = target && drag?.kind === "task" ? target.index : -1;

  return (
    <div className={`col${target ? " drop-over" : ""}`} data-col={status} data-lane={lane ?? ""}>
      <div className="col-head">
        <h3>
          <span className="dot" style={{ background: meta.color }} />
          {meta.label}
        </h3>
        <span className="counts">
          {boards.map((b) => {
            const n = list.filter((t) => t.boardId === b.id).length;
            return (
              <span className="cnt" key={b.id} title={`${b.title}: ${n}`}>
                <i style={{ background: b.color }} />
                {n}
              </span>
            );
          })}
        </span>
      </div>
      <div className="cards">
        {list.map((task) => {
          const i = visible.indexOf(task);
          return (
            <FragmentWithMarker key={task.id} showMarker={insertAt >= 0 && i === insertAt}>
              <Card
                task={task}
                board={boardById.get(task.boardId)}
                nodeTitle={task.nodeId !== null ? props.nodeTitles.get(task.nodeId) : undefined}
                assignee={task.assigneeId !== null ? props.userNames.get(task.assigneeId) : undefined}
                linked={props.highlightTaskId === task.id}
                flash={props.flashTaskIds.includes(task.id)}
                dragging={draggedTaskId === task.id}
                onHoverTask={props.onHoverTask}
                onOpenTask={props.onOpenTask}
                onShowNode={props.onShowNode}
                onPointerDown={props.onCardPointerDown}
              />
            </FragmentWithMarker>
          );
        })}
        {insertAt >= 0 && insertAt === visible.length && <InsertMarker />}
        {target && drag?.kind === "node" && (
          <div className="drop-placeholder">
            {dragName(drag)} hier ablegen → {columnEffect(drag)}
          </div>
        )}
        {list.length === 0 && !target && <div className="empty-col">{props.filtered ? "Keine Treffer" : "Keine Tasks"}</div>}
      </div>
      {adding ? (
        <QuickAdd
          boards={boards}
          lane={lane}
          onCancel={() => setAdding(false)}
          onSubmit={(boardId, title) => {
            props.onQuickAdd(boardId, status, title);
          }}
        />
      ) : (
        <button type="button" className="quick-add" onClick={() => setAdding(true)}>
          + Task
        </button>
      )}
    </div>
  );
}

function InsertMarker() {
  return (
    <div style={{ position: "relative", height: 0, marginBottom: -8 }} aria-hidden="true">
      <div className="insert-line" style={{ top: -5.5 }} />
    </div>
  );
}

function FragmentWithMarker({ showMarker, children }: { showMarker: boolean; children: ReactNode }) {
  return (
    <>
      {showMarker && <InsertMarker />}
      {children}
    </>
  );
}

interface CardProps {
  task: Task;
  board: Board | undefined;
  nodeTitle: string | undefined;
  assignee: string | undefined;
  linked: boolean;
  flash: boolean;
  dragging: boolean;
  onHoverTask(id: number | null): void;
  onOpenTask(id: number): void;
  onShowNode(nodeId: number): void;
  onPointerDown(e: ReactPointerEvent<HTMLElement>, task: Task): void;
}

const Card = memo(function Card({ task, board, nodeTitle, assignee, linked, flash, dragging, ...cb }: CardProps) {
  const done = task.status === "erledigt";
  const checked = task.checklist.filter((c) => c.done).length;
  const hasText = task.description.trim().length > 0;
  const classes = ["cc", linked && "linked", flash && "flash", dragging && "dragging", done && "done"].filter(Boolean).join(" ");
  return (
    <div
      className={classes}
      data-task-id={task.id}
      onClick={(e) => {
        // Ein Klick irgendwo auf die Karte öffnet die Details (Links und Knöpfe darin behalten ihre Funktion).
        if (!(e.target as HTMLElement).closest("button, a")) cb.onOpenTask(task.id);
      }}
      onPointerEnter={() => cb.onHoverTask(task.id)}
      onPointerLeave={() => cb.onHoverTask(null)}
      onPointerDown={(e) => cb.onPointerDown(e, task)}
    >
      <div className="ctr">
        {board && (
          <span className="sqs" style={{ background: board.color }} title={board.title}>
            {board.letter}
          </span>
        )}
        <button type="button" className="card-title" onClick={() => cb.onOpenTask(task.id)}>
          {task.title}
        </button>
      </div>
      {(task.nodeId !== null || task.dueDate || task.checklist.length > 0 || hasText || assignee) && (
        <div className="meta">
          {task.nodeId !== null &&
            (linked ? (
              <button type="button" className="linked-pill" onClick={() => cb.onShowNode(task.nodeId!)}>
                ↔ verbunden
              </button>
            ) : (
              <button
                type="button"
                className="ml"
                onClick={() => cb.onShowNode(task.nodeId!)}
                title={nodeTitle ? `Mindmap-Knoten: ${nodeTitle}` : "In der Mindmap zeigen"}
              >
                <LinkIcon />
                Mindmap
              </button>
            ))}
          {task.dueDate && (
            <span className={`chip-mini${!done && isOverdue(task.dueDate) ? " late" : ""}`} title="Fällig">
              <CalendarIcon />
              {formatDue(task.dueDate)}
            </span>
          )}
          {task.checklist.length > 0 && (
            <span className="chip-mini" title="Checkliste">
              <CheckSquareIcon />
              {checked}/{task.checklist.length}
            </span>
          )}
          {hasText && (
            <span className="chip-mini" role="img" aria-label="Mit Beschreibung" title="Mit Beschreibung">
              <NotesIcon />
            </span>
          )}
          {assignee && (
            <span className="assignee" role="img" aria-label={`Zuständig: ${assignee}`} title={`Zuständig: ${assignee}`}>
              {initials(assignee)}
            </span>
          )}
        </div>
      )}
    </div>
  );
});

function QuickAdd({
  boards,
  lane,
  onSubmit,
  onCancel,
}: {
  boards: Board[];
  lane: number | null;
  onSubmit(boardId: number, title: string): void;
  onCancel(): void;
}) {
  const [title, setTitle] = useState("");
  const [boardId, setBoardId] = useState<number>(lane ?? boards[0]?.id ?? 0);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const t = title.trim();
    if (!t || !boardId) return;
    onSubmit(boardId, t);
    setTitle("");
  };
  return (
    <form className="quick-form" onSubmit={submit}>
      <input
        className="input"
        autoFocus
        placeholder="Neuer Task …"
        value={title}
        maxLength={160}
        onChange={(e) => setTitle(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") onCancel();
        }}
      />
      {lane === null && boards.length > 1 && (
        <select className="input" value={boardId} onChange={(e) => setBoardId(Number(e.target.value))} aria-label="Board">
          {boards.map((b) => (
            <option key={b.id} value={b.id}>
              {b.letter} · {b.title}
            </option>
          ))}
        </select>
      )}
      <div className="row">
        <button type="submit" className="btn btn-primary btn-sm" disabled={!title.trim()}>
          <PlusIcon size={14} />
          Hinzufügen
        </button>
        <button type="button" className="btn btn-sm" onClick={onCancel}>
          Fertig
        </button>
      </div>
    </form>
  );
}
