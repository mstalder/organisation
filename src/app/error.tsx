"use client";

import { useEffect } from "react";

export default function ErrorPage({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <div className="login">
      <div className="login-card">
        <h1>Da ging etwas schief</h1>
        <p>
          Die Seite konnte nicht geladen werden. Meist ist die Datenbank kurz nicht erreichbar (z.&nbsp;B. beim
          Aufwachen der Neon-Instanz). Bitte erneut versuchen.
        </p>
        <button type="button" className="btn btn-primary login-submit" onClick={() => retry()}>
          Erneut versuchen
        </button>
      </div>
    </div>
  );
}
