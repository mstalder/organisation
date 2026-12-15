"use client";

import { useEffect, useState, type FormEvent } from "react";
import { MIN_PASSWORD_LENGTH, type SessionUser } from "@/lib/types";
import { api, relativeTime } from "./client";
import { CloseIcon } from "./Icons";

interface UserInfo {
  id: number;
  username: string;
  displayName: string;
  role: string;
  lastLoginAt: string | null;
  passwordChangedAt: string | null;
}

export default function AccountDialog({ user, onClose }: { user: SessionUser; onClose(): void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <>
      <div className="backdrop" onClick={onClose} />
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="account-title">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
          <div>
            <h2 id="account-title">Konto</h2>
            <span className="mut">
              Angemeldet als <strong style={{ color: "var(--text)" }}>{user.username}</strong>
              {user.role === "admin" ? " · Admin" : ""}
            </span>
          </div>
          <button type="button" className="icon-btn" aria-label="Schliessen" onClick={onClose}>
            <CloseIcon />
          </button>
        </div>
        <ChangePassword />
        {user.role === "admin" && (
          <>
            <div className="divider" />
            <AdminUsers selfId={user.id} />
          </>
        )}
      </div>
    </>
  );
}

function ChangePassword() {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [repeat, setRepeat] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setOk(false);
    if (next.length < MIN_PASSWORD_LENGTH) return setError(`Mindestens ${MIN_PASSWORD_LENGTH} Zeichen.`);
    if (next !== repeat) return setError("Die beiden neuen Passwörter stimmen nicht überein.");
    setBusy(true);
    try {
      await api("POST", "/api/account/password", { currentPassword: current, newPassword: next });
      setOk(true);
      setCurrent("");
      setNext("");
      setRepeat("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Ändern fehlgeschlagen.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit}>
      <h3>Passwort ändern</h3>
      <input type="text" autoComplete="username" hidden readOnly />
      <div className="field">
        <label className="label" htmlFor="pw-current">
          Aktuelles Passwort
        </label>
        <input
          id="pw-current"
          className="input"
          type="password"
          autoComplete="current-password"
          value={current}
          onChange={(e) => setCurrent(e.target.value)}
          required
        />
      </div>
      <div className="grid2">
        <div className="field">
          <label className="label" htmlFor="pw-new">
            Neues Passwort
          </label>
          <input
            id="pw-new"
            className="input"
            type="password"
            autoComplete="new-password"
            minLength={MIN_PASSWORD_LENGTH}
            value={next}
            onChange={(e) => setNext(e.target.value)}
            required
          />
        </div>
        <div className="field">
          <label className="label" htmlFor="pw-repeat">
            Wiederholen
          </label>
          <input
            id="pw-repeat"
            className="input"
            type="password"
            autoComplete="new-password"
            value={repeat}
            onChange={(e) => setRepeat(e.target.value)}
            required
          />
        </div>
      </div>
      <span className="mut" style={{ fontSize: 12 }}>
        Mindestens {MIN_PASSWORD_LENGTH} Zeichen. Andere angemeldete Geräte werden dabei abgemeldet.
      </span>
      {error && (
        <div className="form-error" role="alert">
          {error}
        </div>
      )}
      {ok && (
        <div className="form-ok" role="status">
          Passwort geändert.
        </div>
      )}
      <div className="modal-actions">
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? "Speichern …" : "Passwort ändern"}
        </button>
      </div>
    </form>
  );
}

function AdminUsers({ selfId }: { selfId: number }) {
  const [users, setUsers] = useState<UserInfo[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    api<{ users: UserInfo[] }>("GET", "/api/admin/users")
      .then((res) => alive && setUsers(res.users))
      .catch((err: unknown) => alive && setError(err instanceof Error ? err.message : "Laden fehlgeschlagen."));
    return () => {
      alive = false;
    };
  }, []);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <h3>Benutzer</h3>
      {error && <div className="form-error">{error}</div>}
      {!users && !error && <span className="mut">Wird geladen …</span>}
      {users?.map((u) => (
        <UserRow key={u.id} user={u} isSelf={u.id === selfId} />
      ))}
    </div>
  );
}

function UserRow({ user, isSelf }: { user: UserInfo; isSelf: boolean }) {
  const [open, setOpen] = useState(false);
  const [pw, setPw] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (pw.length < MIN_PASSWORD_LENGTH) return setMsg({ ok: false, text: `Mindestens ${MIN_PASSWORD_LENGTH} Zeichen.` });
    setBusy(true);
    setMsg(null);
    try {
      await api("POST", `/api/admin/users/${user.id}/password`, { newPassword: pw });
      setMsg({ ok: true, text: `Neues Passwort für ${user.username} gesetzt. Bitte sicher weitergeben.` });
      setPw("");
      setOpen(false);
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : "Fehlgeschlagen." });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="user-row">
      <div className="user-row-head">
        <span>
          {user.username}
          <span className="mut" style={{ fontWeight: 400 }}>
            {" "}
            · {user.role === "admin" ? "Admin" : "Benutzer"}
          </span>
        </span>
        {!isSelf && !open && (
          <button type="button" className="btn btn-sm" onClick={() => setOpen(true)}>
            Passwort zurücksetzen
          </button>
        )}
      </div>
      <span className="mut" style={{ fontSize: 12 }}>
        Letzter Login: {relativeTime(user.lastLoginAt)} · Passwort geändert: {user.passwordChangedAt ? relativeTime(user.passwordChangedAt) : "noch nie"}
      </span>
      {open && (
        <form onSubmit={submit} style={{ flexDirection: "row", gap: 8 }}>
          <input type="text" autoComplete="username" value={user.username} hidden readOnly />
          <input
            className="input"
            type="password"
            autoComplete="new-password"
            placeholder={`Neues Passwort (min. ${MIN_PASSWORD_LENGTH})`}
            value={pw}
            autoFocus
            onChange={(e) => setPw(e.target.value)}
          />
          <button type="submit" className="btn btn-primary" disabled={busy}>
            Setzen
          </button>
          <button type="button" className="btn" onClick={() => setOpen(false)}>
            Abbrechen
          </button>
        </form>
      )}
      {msg && <div className={msg.ok ? "form-ok" : "form-error"}>{msg.text}</div>}
    </div>
  );
}
