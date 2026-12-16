"use client";

import { useEffect, useState, type FormEvent } from "react";
import { BOARD_COLORS, BOARD_LETTER_MAX, canManageBoard, type Board, type SessionUser, type UserRef } from "@/lib/types";
import { initials } from "./client";
import { CheckIcon } from "./Icons";

export interface BoardValues {
  title: string;
  letter: string;
  color: string;
  /** Wer das Board sieht; fehlt, wenn man das nicht ändern darf. */
  memberIds?: number[];
}

interface Props {
  board: Board | null;
  usedColors: string[];
  users: UserRef[];
  me: SessionUser;
  onClose(): void;
  onSave(values: BoardValues): void;
  onDelete(): void;
  taskCount: number;
}

export default function BoardDialog({ board, usedColors, users, me, onClose, onSave, onDelete, taskCount }: Props) {
  const firstFree = BOARD_COLORS.find((c) => !usedColors.includes(c)) ?? BOARD_COLORS[0];
  const [title, setTitle] = useState(board?.title ?? "");
  const [letter, setLetter] = useState(board?.letter ?? "");
  const [letterTouched, setLetterTouched] = useState(Boolean(board));
  const [color, setColor] = useState(board?.color ?? firstFree);
  const [confirm, setConfirm] = useState(false);

  // Sichtbarkeit: Ein neues Board sehen zunächst alle; wer es anlegt, bleibt immer dabei.
  // Admins sehen ohnehin alle Boards und stehen deshalb nicht in der Auswahl.
  const canManage = board ? canManageBoard(me, board) : true;
  const creatorId = board ? board.createdBy : me.id;
  const [members, setMembers] = useState(() => new Set(board ? board.memberIds : users.map((u) => u.id)));
  const people = users.filter((u) => u.role !== "admin");
  const admins = users.filter((u) => u.role === "admin");
  const toggleMember = (id: number) =>
    setMembers((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const shownLetter = letterTouched ? letter : (title.trim().match(/\p{L}|\p{N}/u)?.[0] ?? "").toUpperCase();

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const t = title.trim();
    if (!t) return;
    const values: BoardValues = { title: t, letter: (shownLetter.trim() || t[0]).toUpperCase().slice(0, BOARD_LETTER_MAX), color };
    if (canManage) values.memberIds = [...members];
    onSave(values);
  };

  return (
    <>
      <div className="backdrop" onClick={onClose} />
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="board-dialog-title">
        <h2 id="board-dialog-title">{board ? "Board bearbeiten" : "Neues Board"}</h2>
        <form onSubmit={submit}>
          <div className="field">
            <label className="label" htmlFor="board-title">
              Titel
            </label>
            <input
              id="board-title"
              className="input"
              autoFocus
              maxLength={80}
              value={title}
              placeholder="z. B. Herbst-Festival"
              onChange={(e) => setTitle(e.target.value)}
            />
          </div>
          <div className="grid2">
            <div className="field">
              <label className="label" htmlFor="board-letter">
                Kürzel
              </label>
              <input
                id="board-letter"
                className="input"
                maxLength={BOARD_LETTER_MAX}
                value={shownLetter}
                placeholder={`max. ${BOARD_LETTER_MAX} Zeichen`}
                onChange={(e) => {
                  setLetterTouched(true);
                  setLetter(e.target.value.toUpperCase());
                }}
              />
            </div>
            <div className="field">
              <span className="label">Vorschau</span>
              <span style={{ display: "inline-flex", alignItems: "center", gap: 10, minHeight: 42 }}>
                <span className="sq" style={{ background: color }}>
                  {shownLetter || "?"}
                </span>
                <span style={{ fontWeight: 600 }}>{title || "Titel"}</span>
              </span>
            </div>
          </div>
          <div className="field">
            <span className="label">Farbe</span>
            <div className="color-row" role="group" aria-label="Farbe">
              {BOARD_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  className="swatch"
                  style={{ background: c }}
                  aria-pressed={c === color}
                  aria-label={`Farbe ${c}`}
                  onClick={() => setColor(c)}
                />
              ))}
            </div>
          </div>
          <div className="field">
            <span className="label" id="board-members-label">
              Wer sieht das Board?
            </span>
            {people.length > 0 ? (
              <div className="member-row" role="group" aria-labelledby="board-members-label">
                {people.map((u) => {
                  const locked = u.id === creatorId;
                  const on = locked || members.has(u.id);
                  return (
                    <button
                      key={u.id}
                      type="button"
                      className="chip member-chip"
                      aria-pressed={on}
                      disabled={!canManage || locked}
                      title={locked ? "Hat das Board angelegt und sieht es immer" : undefined}
                      onClick={() => toggleMember(u.id)}
                    >
                      <span className="avatar" aria-hidden="true">
                        {initials(u.displayName)}
                      </span>
                      {u.displayName}
                      {u.id === me.id ? " (du)" : ""}
                      {on && <CheckIcon size={14} />}
                    </button>
                  );
                })}
              </div>
            ) : (
              <span className="mut">Es gibt noch keine Benutzer ohne Admin-Rechte.</span>
            )}
            <span className="mut member-note">
              {admins.length > 0 && <>Admins sehen alle Boards ({admins.map((a) => a.displayName).join(", ")}). </>}
              {!canManage && "Ändern können das nur Admins und wer das Board angelegt hat."}
            </span>
          </div>
          <div className="modal-actions" style={{ justifyContent: "space-between" }}>
            <div>
              {board &&
                (confirm ? (
                  <span style={{ display: "inline-flex", gap: 6, alignItems: "center" }}>
                    <span className="mut">
                      Mit {taskCount} Tasks und Mindmap löschen?
                    </span>
                    <button type="button" className="btn btn-sm btn-danger" onClick={onDelete}>
                      Ja, löschen
                    </button>
                  </span>
                ) : (
                  <button type="button" className="btn btn-danger" onClick={() => setConfirm(true)}>
                    Löschen
                  </button>
                ))}
            </div>
            <div style={{ display: "flex", gap: 8 }}>
              <button type="button" className="btn" onClick={onClose}>
                Abbrechen
              </button>
              <button type="submit" className="btn btn-primary" disabled={!title.trim()}>
                {board ? "Speichern" : "Board anlegen"}
              </button>
            </div>
          </div>
        </form>
      </div>
    </>
  );
}
