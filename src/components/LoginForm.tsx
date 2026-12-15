"use client";

import dynamic from "next/dynamic";
import { useState, type FormEvent } from "react";
import { api } from "./client";
import { LockIcon, LogoIcon } from "./Icons";

const LoginBackdrop = dynamic(() => import("./LoginBackdrop"), { ssr: false });

export default function LoginForm() {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [remember, setRemember] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [help, setHelp] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await api("POST", "/api/auth/login", { username, password, remember });
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- volle Navigation: ein Sitzungswechsel soll den ganzen Client-Zustand verwerfen
      window.location.assign("/");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Anmeldung fehlgeschlagen.");
      setBusy(false);
    }
  }

  return (
    <div className="login">
      <LoginBackdrop />
      <main className="login-card">
        <div className="brand">
          <div className="brand-logo big">
            <LogoIcon size={22} />
          </div>
          <span className="brand-name" style={{ fontSize: 18 }}>
            Ideen-Board
          </span>
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <h1>Willkommen zurück</h1>
          <p>Melde dich an, um zu deinen Boards und Mindmaps zu gelangen.</p>
        </div>
        <form onSubmit={submit} style={{ display: "flex", flexDirection: "column", gap: 16, margin: 0 }}>
          <div className="field">
            <label className="lbl" htmlFor="username">
              Benutzername
            </label>
            <input
              className="in"
              id="username"
              name="username"
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              placeholder="z. B. nik"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              required
              autoFocus
            />
          </div>
          <div className="field">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <label className="lbl" htmlFor="password">
                Passwort
              </label>
              <button type="button" className="linklike" onClick={() => setHelp((v) => !v)} aria-expanded={help}>
                Passwort vergessen?
              </button>
            </div>
            <input
              className="in"
              id="password"
              name="password"
              type="password"
              autoComplete="current-password"
              placeholder="••••••••"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
            {help && (
              <span className="mut" style={{ fontSize: 13 }}>
                Der Admin kann dein Passwort unter «Konto → Benutzer» zurücksetzen. Danach kannst du es selbst ändern.
              </span>
            )}
          </div>
          <label className="check-row" style={{ fontSize: 14 }}>
            <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
            Angemeldet bleiben
          </label>
          {error && (
            <div className="form-error" role="alert">
              {error}
            </div>
          )}
          <button type="submit" className="btn btn-primary login-submit" disabled={busy}>
            {busy ? "Anmelden …" : "Anmelden"}
          </button>
        </form>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 8,
            paddingTop: 16,
            borderTop: "1px solid var(--line-2)",
            fontSize: 13,
            color: "var(--muted)",
          }}
        >
          <LockIcon size={16} />
          Privater Zugang – keine Registrierung
        </div>
      </main>
    </div>
  );
}
