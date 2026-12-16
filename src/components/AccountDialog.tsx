"use client";

import { useEffect, useState, type FormEvent } from "react";
import { MIN_PASSWORD_LENGTH, USERNAME_PATTERN, type Role, type SessionUser, type UserInfo } from "@/lib/types";
import { api, relativeTime } from "./client";
import { CloseIcon, PlusIcon } from "./Icons";

interface Props {
  user: SessionUser;
  onClose(): void;
  /** Nach dem Anlegen eines Benutzers: App-Zustand neu laden (Auswahl «Zuständig»). */
  onUsersChanged(): void;
}

export default function AccountDialog({ user, onClose, onUsersChanged }: Props) {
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
            <AdminUsers selfId={user.id} onUsersChanged={onUsersChanged} />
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

function AdminUsers({ selfId, onUsersChanged }: { selfId: number; onUsersChanged(): void }) {
  const [users, setUsers] = useState<UserInfo[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [created, setCreated] = useState<string | null>(null);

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
      <div className="section-head">
        <h3>Benutzer</h3>
        {!adding && (
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => {
              setAdding(true);
              setCreated(null);
            }}
          >
            <PlusIcon size={14} />
            Neuer Benutzer
          </button>
        )}
      </div>
      {adding && (
        <NewUserForm
          onCancel={() => setAdding(false)}
          onCreated={(list, username) => {
            setUsers(list);
            setAdding(false);
            setCreated(`Benutzer «${username}» ist angelegt. Bitte das Passwort sicher weitergeben.`);
            onUsersChanged();
          }}
        />
      )}
      {created && (
        <div className="form-ok" role="status">
          {created}
        </div>
      )}
      {error && <div className="form-error">{error}</div>}
      {!users && !error && <span className="mut">Wird geladen …</span>}
      {users?.map((u) => (
        <UserRow key={u.id} user={u} isSelf={u.id === selfId} />
      ))}
    </div>
  );
}

const capitalize = (name: string) => name.charAt(0).toUpperCase() + name.slice(1);

function NewUserForm({ onCreated, onCancel }: { onCreated(users: UserInfo[], username: string): void; onCancel(): void }) {
  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<Role>("user");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const name = username.trim().toLowerCase();

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!USERNAME_PATTERN.test(name)) {
      return setError("Benutzername: 2 bis 32 Zeichen, nur a–z, Ziffern, Punkt, Bindestrich oder Unterstrich.");
    }
    if (password.length < MIN_PASSWORD_LENGTH) return setError(`Das Passwort braucht mindestens ${MIN_PASSWORD_LENGTH} Zeichen.`);
    setBusy(true);
    setError(null);
    try {
      const res = await api<{ users: UserInfo[] }>("POST", "/api/admin/users", {
        username: name,
        displayName: displayName.trim(),
        password,
        role,
      });
      onCreated(res.users, name);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Anlegen fehlgeschlagen.");
      setBusy(false);
    }
  };

  return (
    <form className="user-row" onSubmit={submit} aria-label="Neuen Benutzer anlegen">
      <div className="grid2">
        <div className="field">
          <label className="label" htmlFor="nu-username">
            Benutzername
          </label>
          <input
            id="nu-username"
            className="input"
            autoComplete="off"
            // Passwort-Manager sollen hier nicht den eigenen Login einfüllen (Konto für eine andere Person).
            data-1p-ignore=""
            data-lpignore="true"
            autoCapitalize="none"
            spellCheck={false}
            maxLength={32}
            placeholder="z. B. lea"
            value={username}
            autoFocus
            onChange={(e) => setUsername(e.target.value)}
            required
          />
        </div>
        <div className="field">
          <label className="label" htmlFor="nu-display">
            Anzeigename
          </label>
          <input
            id="nu-display"
            className="input"
            autoComplete="off"
            maxLength={60}
            placeholder={name ? capitalize(name) : "optional"}
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
          />
        </div>
      </div>
      <div className="grid2">
        <div className="field">
          <label className="label" htmlFor="nu-password">
            Passwort
          </label>
          <input
            id="nu-password"
            className="input"
            type="password"
            autoComplete="new-password"
            minLength={MIN_PASSWORD_LENGTH}
            maxLength={200}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
        </div>
        <div className="field">
          <label className="label" htmlFor="nu-role">
            Rolle
          </label>
          <select id="nu-role" className="input" value={role} onChange={(e) => setRole(e.target.value as Role)}>
            <option value="user">Benutzer</option>
            <option value="admin">Admin</option>
          </select>
        </div>
      </div>
      <span className="mut" style={{ fontSize: 12 }}>
        Benutzername in Kleinbuchstaben (a–z, Ziffern, . _ -). Passwort mindestens {MIN_PASSWORD_LENGTH} Zeichen; die
        Person kann es nach dem ersten Login unter «Konto» selbst ändern.
      </span>
      {error && (
        <div className="form-error" role="alert">
          {error}
        </div>
      )}
      <div className="modal-actions">
        <button type="button" className="btn" onClick={onCancel}>
          Abbrechen
        </button>
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? "Wird angelegt …" : "Benutzer anlegen"}
        </button>
      </div>
    </form>
  );
}

/** Login-Zeitpunkt, z. B. «Mi., 16.12.2026, 14:05». */
function formatLogin(iso: string) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "–";
  return date.toLocaleString("de-CH", {
    weekday: "short",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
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
          {user.displayName}
          <span className="mut" style={{ fontWeight: 400 }}>
            {" "}
            · {user.username} · {user.role === "admin" ? "Admin" : "Benutzer"}
            {isSelf ? " · du" : ""}
          </span>
        </span>
        {!isSelf && !open && (
          <button type="button" className="btn btn-sm" onClick={() => setOpen(true)}>
            Passwort zurücksetzen
          </button>
        )}
      </div>
      <span className="mut" style={{ fontSize: 12 }}>
        Letzter Login: {user.lastLoginAt ? relativeTime(user.lastLoginAt) : "noch nie"} · Passwort geändert:{" "}
        {user.passwordChangedAt ? relativeTime(user.passwordChangedAt) : "noch nie"}
      </span>
      {user.recentLogins.length > 0 && (
        <details className="logins">
          <summary>Letzte Logins ({user.recentLogins.length})</summary>
          <ol>
            {user.recentLogins.map((iso, i) => (
              <li key={`${iso}-${i}`}>
                <time dateTime={iso}>{formatLogin(iso)}</time>
              </li>
            ))}
          </ol>
        </details>
      )}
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
