"use client";

import { STATUSES, STATUS_META, type Board, type MindNode, type Task, type UserRef } from "@/lib/types";
import { formatDue, isOverdue, relativeTime } from "./client";
import { LayersIcon, LinkIcon, PencilIcon, PlusIcon, StackIcon, UsersIcon } from "./Icons";

interface Props {
  boards: Board[];
  users: UserRef[];
  nodes: MindNode[];
  tasks: Task[];
  hidden: Set<number>;
  onToggleVisible(id: number): void;
  onOpenBoard(id: number): void;
  onEditBoard(id: number): void;
  onNewBoard(): void;
  onOpenTask(id: number): void;
  onShowMindmap(id: number): void;
  onShowStacked(): void;
  onShowLayered(): void;
}

/** Wer ein Board sieht, in Worten (Admins sehen alle Boards und zählen nicht mit). */
function audience(board: Board, users: UserRef[]) {
  const people = users.filter((u) => u.role !== "admin");
  const members = people.filter((u) => board.memberIds.includes(u.id));
  if (people.length > 0 && members.length === people.length) return "Sichtbar für alle";
  if (members.length === 0) return "Nur für Admins sichtbar";
  return `Sichtbar für ${members.map((u) => u.displayName).join(", ")}`;
}

export default function BoardsView(props: Props) {
  const { boards, tasks, nodes, hidden, users } = props;
  const visibleCount = boards.filter((b) => !hidden.has(b.id)).length;
  const boardById = new Map(boards.map((b) => [b.id, b]));
  const upcoming = tasks
    .filter((t) => t.dueDate && t.status !== "erledigt")
    .sort((a, b) => a.dueDate!.localeCompare(b.dueDate!))
    .slice(0, 6);

  return (
    <div className="boards-view">
      <div className="titlerow">
        <div>
          <h1>Meine Boards</h1>
          <div className="mut sub">
            {boards.length} {boards.length === 1 ? "Board" : "Boards"} · {visibleCount} eingeblendet
          </div>
        </div>
        <div className="titlerow-actions">
          <button type="button" className="btn" onClick={props.onShowStacked}>
            <StackIcon />
            Gestapelt anzeigen
          </button>
          <button type="button" className="btn btn-primary" onClick={props.onShowLayered}>
            <LayersIcon />
            Übereinanderlegen ({visibleCount})
          </button>
        </div>
      </div>

      <div className="tiles">
        {boards.map((board) => {
          const own = tasks.filter((t) => t.boardId === board.id);
          const linked = own.filter((t) => t.nodeId !== null).length;
          const hasMindmap = nodes.some((n) => n.boardId === board.id);
          const visible = !hidden.has(board.id);
          return (
            <article key={board.id} className={`tile${visible ? " sel" : ""}`}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                <label className="tile-title">
                  <input type="checkbox" checked={visible} onChange={() => props.onToggleVisible(board.id)} aria-label={`${board.title} einblenden`} />
                  <span className="sq" style={{ background: board.color }}>
                    {board.letter}
                  </span>
                  <span className="name">{board.title}</span>
                </label>
                <button type="button" className="icon-btn" aria-label={`${board.title} bearbeiten`} onClick={() => props.onEditBoard(board.id)}>
                  <PencilIcon size={14} />
                </button>
              </div>
              <span className="mut">
                {own.length} {own.length === 1 ? "Task" : "Tasks"} · zuletzt {relativeTime(board.updatedAt)}
              </span>
              <span className="mut tile-audience">
                <UsersIcon size={14} />
                {audience(board, users)}
              </span>
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                <div className="bar" aria-hidden="true">
                  {STATUSES.map((s) => {
                    const n = own.filter((t) => t.status === s).length;
                    return n > 0 ? <span key={s} style={{ flex: n, background: STATUS_META[s].color }} /> : null;
                  })}
                </div>
                <div className="leg">
                  {STATUSES.map((s) => (
                    <span className="lg" key={s}>
                      <span className="dot" style={{ background: STATUS_META[s].color }} />
                      {own.filter((t) => t.status === s).length} {STATUS_META[s].label}
                    </span>
                  ))}
                </div>
              </div>
              <div className="tile-foot">
                {hasMindmap ? (
                  <button type="button" className="lk" onClick={() => props.onShowMindmap(board.id)}>
                    <LinkIcon size={12} strokeWidth={2} />
                    Mindmap · {linked} verknüpft
                  </button>
                ) : (
                  <button type="button" className="lk" style={{ background: "#1C1C26", color: "#C9C9D6" }} onClick={() => props.onShowMindmap(board.id)}>
                    + Mindmap anlegen
                  </button>
                )}
                <button type="button" className="linklike" style={{ fontWeight: 600 }} onClick={() => props.onOpenBoard(board.id)}>
                  Öffnen →
                </button>
              </div>
            </article>
          );
        })}
        <button type="button" className="tile tile-new" onClick={props.onNewBoard}>
          <span className="plus">
            <PlusIcon size={20} />
          </span>
          Neues Board
        </button>
      </div>

      <section className="table-card">
        <div className="table-card-head">
          <h2>Als Nächstes fällig · alle Boards</h2>
          <span className="mut">{upcoming.length} Tasks</span>
        </div>
        {upcoming.length === 0 ? (
          <div className="mut" style={{ padding: "0 16px 16px" }}>
            Keine offenen Tasks mit Fälligkeitsdatum.
          </div>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table className="due-table">
              <thead>
                <tr>
                  <th scope="col" style={{ width: "40%" }}>
                    Task
                  </th>
                  <th scope="col" style={{ width: "28%" }}>
                    Board
                  </th>
                  <th scope="col" style={{ width: "18%" }}>
                    Spalte
                  </th>
                  <th scope="col" style={{ width: "14%", textAlign: "right" }}>
                    Fällig
                  </th>
                </tr>
              </thead>
              <tbody>
                {upcoming.map((task) => {
                  const board = boardById.get(task.boardId);
                  return (
                    <tr key={task.id} onClick={() => props.onOpenTask(task.id)}>
                      <th scope="row">
                        <button type="button" className="card-title" onClick={() => props.onOpenTask(task.id)}>
                          {task.title}
                        </button>
                      </th>
                      <td>
                        <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                          <span className="sq" style={{ minWidth: 18, height: 18, fontSize: 10, background: board?.color }}>
                            {board?.letter}
                          </span>
                          {board?.title}
                        </span>
                      </td>
                      <td>
                        <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                          <span className="dot" style={{ background: STATUS_META[task.status].color }} />
                          {STATUS_META[task.status].label}
                        </span>
                      </td>
                      <td style={{ textAlign: "right", color: isOverdue(task.dueDate!) ? "#FCA5A5" : "var(--muted)" }}>
                        {formatDue(task.dueDate!)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
