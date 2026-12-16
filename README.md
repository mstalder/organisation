# organisation – Ideen-Board

Mindmap und Kanban in einer Ansicht, umgesetzt nach Mockup 9 «Split-View + Ebenen».
Links liegen die Mindmaps aller eingeblendeten Boards als Ebenen in einer WebGL-Szene (Three.js),
rechts das Kanban-Board. Zieht man einen Knoten in eine Spalte, entsteht ein Task im Board dieser Mindmap.

- **Frontend:** Next.js 16 (App Router), React 19, Three.js (WebGL)
- **Daten:** Postgres auf Neon (`pg` mit Connection-Pool, `attachDatabasePool` für Vercel Fluid Compute)
- **Hosting:** Vercel

## Anmeldung

Beim ersten Start werden zwei Konten angelegt:

| Benutzer | Rolle |
| -------- | ----- |
| `admin`  | Admin: kann Passwörter anderer Konten zurücksetzen |
| `nik`    | Benutzer |

Die Start-Passwörter sind als scrypt-Hash in [src/lib/migrations.ts](src/lib/migrations.ts) hinterlegt.
**Nach der ersten Anmeldung bitte ändern:** Klick auf den eigenen Namen oben rechts → «Passwort ändern».
Neue Passwörter brauchen mindestens 8 Zeichen. Beim Wechsel werden andere angemeldete Geräte abgemeldet.

Hat jemand sein Passwort vergessen, setzt der Admin es im selben Dialog unter «Benutzer» zurück.

## Deployment (Vercel + Neon)

1. Vercel-Projekt und Neon-Datenbank sind verbunden. Die Integration setzt `DATABASE_URL`.
   Auch `POSTGRES_URL` oder Varianten mit Präfix wie `STORAGE_DATABASE_URL` werden erkannt.
2. Auf GitHub pushen. Vercel baut automatisch. [vercel.json](vercel.json) legt das Framework auf Next.js fest,
   falls das Projekt noch mit dem Preset «Other» angelegt ist.
3. Beim ersten Request erstellt die App die Tabellen und legt die Konten an.
   Ist die Tabelle `boards` noch leer, kommen drei Demo-Boards dazu.
   Die Migrationen laufen im Code ([src/lib/migrations.ts](src/lib/migrations.ts)), versioniert in `schema_migrations`
   und durch einen Advisory-Lock gegen parallele Starts geschützt. Ein separater Migrationsschritt ist nicht nötig.

Tipp: Die Vercel-Functions-Region (aktuell `iad1`) sollte zur Region der Neon-Datenbank passen,
sonst kostet jede Abfrage einen Umweg über den Atlantik.

## Lokal entwickeln

```bash
npm install
vercel env pull .env.local   # holt DATABASE_URL vom verbundenen Vercel-Projekt
npm run dev                  # http://localhost:3000
```

Für die Entwicklung besser einen eigenen Neon-Branch verwenden statt der Produktionsdatenbank.
Dazu dessen Connection-String in `.env.local` als `DATABASE_URL` eintragen (siehe [.env.example](.env.example)).

Weitere Befehle: `npm run build`, `npm run lint`.

## Bedienung

- **Ansichten:** Boards (Übersicht), Board (nur Kanban), Mindmap (nur 3D), Split-View
- **Split-View:** «Nebeneinander» oder «Untereinander» wählen; die aktive Variante nochmals klicken schaltet auf das Board allein.
  Die Trennlinie zwischen Mindmap und Board lässt sich mit der Maus verschieben (auch mit den Pfeiltasten, Doppelklick stellt zurück).
  Grösse und Richtung merkt sich der Browser. Unter 1100 px Breite liegen die Bereiche fest untereinander.
- **Ebenen:** Die Chips über der Arbeitsfläche blenden Boards ein und aus.
  «Einzeln» zeigt ein Board, «Ebenen» führt alle sichtbaren Boards zusammen, «Gestapelt» zeigt eine Bahn pro Board.
- **3D:** «Flach» legt die Ebenen untereinander, «3D-Stapel» kippt sie zu einem Stapel.
  Mausrad zoomt, Ziehen auf freier Fläche verschiebt bzw. dreht die Ansicht, Doppelklick auf freie Fläche zentriert.
- **Drag & Drop:**
  - Knoten → Spalte: Task anlegen, oder den verknüpften Task verschieben
  - Knoten → anderer Knoten derselben Mindmap: umhängen
  - Karte → Spalte: Status oder Reihenfolge ändern; in «Gestapelt» auch das Board wechseln
  - Karte → Knoten: verknüpfen
  - Karte → Wurzel einer Mindmap: neuen Knoten anlegen und verknüpfen
- **Neuer Knoten:** «+» auf einer Knotenkarte legt einen Unterknoten an. Das «+» unten links oder die Taste N legen ihn
  unter dem gewählten Knoten an, ohne Auswahl direkt am Board.
  Cmd+T geht nicht, weil der Browser diesen Shortcut für neue Tabs reserviert.
- **Umbenennen:** Ist der Knoten mit einem Task verknüpft, bekommt der Task denselben Namen.
- **Checkliste:** Unterknoten eines Knotens mit Task zeigen ein Kästchen. Ein Klick darauf (oder «In Checkliste» in der
  Knotenleiste) trägt den Knoten als Checklistenpunkt in diesen Task ein. Das Kästchen wird danach lila, abgehakt grün.
- **Knoten löschen:** Hängen Tasks am Knoten oder an seinen Unterknoten, fragt die App, ob sie mitgelöscht werden sollen.
  Sonst bleiben sie ohne Verknüpfung im Board.
- **Tastatur bei gewähltem Knoten:** Enter/F2 umbenennen, Tab Unterknoten anlegen, Entf löschen, Esc Auswahl aufheben

Alle Benutzer sehen dieselben Boards. Änderungen der anderen Person erscheinen,
sobald das Fenster wieder in den Vordergrund kommt. Es gibt kein Dauer-Polling, damit Neon im Leerlauf schlafen kann.

## Aufbau

```
src/
  app/
    page.tsx                 Arbeitsbereich (nur angemeldet)
    login/                   Anmeldung mit WebGL-Hintergrund
    api/                     JSON-API: auth, account, admin, state, boards, nodes, tasks
  components/
    Workspace.tsx            Ansichten, Ebenen, Drag & Drop, Dialoge
    Kanban.tsx               Board-Spalten und Karten
    TaskDrawer.tsx           Task-Details mit Checkliste und Mindmap-Verknüpfung
    mindmap/engine.ts        Three.js-Szene (Ebenen, Karten, Kanten, Picking, Kamera)
    mindmap/layout.ts        Baum-Layout einer Mindmap
    mindmap/textures.ts      Karten und Ebenen als Canvas-Texturen
  lib/
    db.ts                    Postgres-Pool und Migrationsstart
    migrations.ts            Schema, Konten und Demo-Daten
    auth.ts, password.ts     Sitzungen (httpOnly-Cookie, in Postgres gespeichert), scrypt-Hashes
    repo.ts                  Datenzugriff
    http.ts                  Validierung, Fehlerbehandlung, Origin-Prüfung
```

## Sicherheit

- Passwörter liegen als scrypt-Hash vor. Sitzungen sind zufällige Tokens im httpOnly-Cookie, in der Datenbank steht nur ihr SHA-256.
- Nach 8 Fehlversuchen ist ein Konto 10 Minuten gesperrt.
- Schreibende Anfragen prüfen den Origin-Header und verlangen JSON.
- Es gibt keine Registrierung. Neue Konten kommen nur über eine Migration dazu.
