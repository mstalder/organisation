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
| `admin`  | Admin: legt Benutzer an und setzt Passwörter zurück |
| `nik`    | Benutzer |

Die Start-Passwörter sind als scrypt-Hash in [src/lib/migrations.ts](src/lib/migrations.ts) hinterlegt.
**Nach der ersten Anmeldung bitte ändern:** Klick auf den eigenen Namen oben rechts → «Passwort ändern».
Für Passwörter gibt es keine Mindestlänge (nur leer geht nicht). Beim Wechsel werden andere angemeldete Geräte abgemeldet.

Admins verwalten die Konten im selben Dialog unter «Benutzer»:

- **Neuer Benutzer:** Benutzername (2 bis 32 Zeichen: a–z, Ziffern, Punkt, Bindestrich, Unterstrich; wird klein geschrieben),
  Anzeigename (optional), Start-Passwort und Rolle. Das Passwort gibt der Admin selbst weiter,
  die App verschickt nichts. Die Person kann es nach dem ersten Login selbst ändern.
  Neue Benutzer sehen zuerst kein Board: freigeben im Board-Dialog unter «Wer sieht das Board?».
- **Passwort zurücksetzen,** wenn jemand sein Passwort vergessen hat.
- **Letzte Logins:** Jede Zeile zeigt den letzten Login. «Letzte Logins» klappt die letzten 10 Anmeldungen
  mit Datum und Uhrzeit auf.

## Deployment (Vercel + Neon)

1. Vercel-Projekt und Neon-Datenbank sind verbunden. Die Integration setzt `DATABASE_URL`.
   Auch `POSTGRES_URL` oder Varianten mit Präfix wie `STORAGE_DATABASE_URL` werden erkannt.
2. Auf GitHub pushen. Vercel baut automatisch. [vercel.json](vercel.json) legt das Framework auf Next.js fest,
   falls das Projekt noch mit dem Preset «Other» angelegt ist.
3. Beim ersten Request erstellt die App die Tabellen und legt die Konten an.
   Ist die Tabelle `boards` noch leer, kommen drei Demo-Boards dazu.
   Die Migrationen laufen im Code ([src/lib/migrations.ts](src/lib/migrations.ts)), versioniert in `schema_migrations`
   und durch einen Advisory-Lock gegen parallele Starts geschützt. Ein separater Migrationsschritt ist nicht nötig.

Tipp: Die Region der Vercel Functions sollte zur Region der Neon-Datenbank passen, sonst kostet jede Abfrage
einen Umweg. Zurzeit laufen beide in Frankfurt (`fra1` bzw. AWS eu-central-1).
Neue Migrationen laufen nach dem Deploy beim ersten Datenbankzugriff automatisch.

## Einbettung im Portal

Das Ideen-Board darf im [Portal](https://github.com/mstalder/portal) per iframe angezeigt werden, sonst nirgends.
Die erlaubten Adressen stehen in [next.config.ts](next.config.ts) (`frame-ancestors`); weitere lassen sich
mit Leerzeichen getrennt in der Umgebungsvariable `FRAME_ANCESTORS` ergänzen.

Damit die Anmeldung auch im iframe funktioniert, ist das Session-Cookie `ib_sid` in Produktion
`SameSite=None; Secure; Partitioned`. Im Portal meldet man sich deshalb einmal separat an.
CSRF-Schutz übernimmt die Herkunftsprüfung in [src/lib/http.ts](src/lib/http.ts).

Im Vollbild meldet das Ideen-Board dem Portal per `postMessage` (`{ type: "portal:fullscreen", active }`),
dass es die Tab-Leiste aus- bzw. wieder einblenden soll ([src/components/usePaneFullscreen.ts](src/components/usePaneFullscreen.ts)).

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

- **Ansichten:** Boards (Übersicht), Board (nur Kanban), Mindmap (nur Mindmap), Split-View
- **Split-View:** «Nebeneinander» oder «Untereinander» wählen; die aktive Variante nochmals klicken schaltet auf das Board allein.
  Die Trennlinie zwischen Mindmap und Board lässt sich mit der Maus verschieben (auch mit den Pfeiltasten, Doppelklick stellt zurück).
  Grösse und Richtung merkt sich der Browser. Unter 1100 px Breite liegen die Bereiche fest untereinander.
- **Vollbild:** «Vollbild» oben im Mindmap- oder im Board-Bereich legt diesen Bereich über den ganzen Bildschirm
  (gedacht fürs Handy). Wo der Browser es erlaubt (Desktop, Android, iPad), schaltet zusätzlich das echte
  Browser-Vollbild ein; auf dem iPhone bleibt die Adressleiste. Im Portal blendet dieses dabei seine Tab-Leiste aus.
  Beenden mit «Vollbild beenden» oder Esc.
- **Boards:** Das Kürzel eines Boards hat bis 8 Zeichen (z. B. «WEB-2027») und wird in Grossbuchstaben gespeichert.
- **Wer sieht ein Board:** Beim Anlegen und Bearbeiten wählt man unter «Wer sieht das Board?» die Benutzer aus
  (vorausgewählt sind alle). Wer das Board anlegt, sieht es immer; Admins sehen alle Boards.
  Ändern können das Admins und die Person, die das Board angelegt hat; die übrigen sehen die Auswahl nur.
  Boards aus der Zeit vor dieser Funktion sehen alle bisherigen Benutzer, ändern können das dort nur Admins.
  Die Übersicht «Boards» zeigt auf jeder Kachel, wer das Board sieht.
- **Ebenen:** Die Chips über der Arbeitsfläche blenden Boards ein und aus.
  «Einzeln» zeigt ein Board, «Ebenen» führt alle sichtbaren Boards zusammen, «Gestapelt» zeigt eine Bahn pro Board.
- **Mindmap:** Die Ebenen liegen flach untereinander. Mausrad bzw. zwei Finger zoomen,
  Ziehen auf freier Fläche verschiebt die Ansicht (drehen lässt sie sich nicht), Doppelklick auf freie Fläche zentriert.
  Lange Titel brechen auf den Karten um (auch lange Wörter wie Links), es bleibt immer der ganze Text sichtbar.
- **Suche:** Beide Bereiche haben oben ein Suchfeld. Gross-/Kleinschreibung und Akzente spielen keine Rolle
  («kase» findet «Käserei»), bei mehreren Wörtern muss jedes vorkommen.
  - Mindmap: sucht in den Knotentiteln der sichtbaren Ebenen, auch in Spiegelknoten. Nicht passende Knoten werden
    abgedunkelt, die Liste unter dem Feld zeigt die Treffer mit ihrem Pfad. Ein Klick (oder ↑/↓ und Enter) springt zum
    Knoten und klappt seinen Zweig auf. Liegt ein Treffer in einem zugeklappten Zweig, bleibt dessen sichtbarer Knoten hell.
  - Board: filtert die Karten nach Titel, Beschreibung, Checkliste und zuständiger Person; das Feld zeigt
    «x von y». Ziehen und Sortieren geht auch gefiltert. Neue oder verschobene Tasks bleiben sichtbar, bis man die
    Suche ändert.
  - Esc leert das Feld, ein zweites Esc wirkt wie sonst (z. B. Vollbild beenden). Die Suche wird nicht gespeichert.
- **Updates:** Nach einem neuen Deployment lädt sich ein offener Tab selbst neu, sobald man in die App zurückkehrt
  (nicht während einer Eingabe). Wichtig fürs Handy, wo Tabs lange offen bleiben.
- **Drag & Drop:**
  - Knoten → Spalte: Task anlegen, oder den verknüpften Task verschieben
  - Knoten → anderer Knoten derselben Mindmap: umhängen (auf die Mitte der Karte ziehen)
  - Knoten → oberer bzw. unterer Rand eines anderen Knotens: davor bzw. danach einreihen, auch in einem anderen Zweig
    (ein Strich zeigt, wo der Knoten landet)
  - Karte → Spalte: Status oder Reihenfolge ändern; in «Gestapelt» auch das Board wechseln
  - Karte → Knoten: verknüpfen
  - Karte → Wurzel einer Mindmap: neuen Knoten anlegen und verknüpfen
- **Mehrere Knoten markieren:** Shift+Klick (auch Cmd oder Ctrl) nimmt einen Knoten in die Markierung auf oder wieder
  heraus; Shift+Ziehen spannt einen Rahmen auf und markiert alle Knoten, die er berührt. Auf dem Handy schaltet der Knopf
  neben dem «+» das Markieren ein: antippen oder mit einem Finger einen Rahmen ziehen, zwei Finger bewegen und zoomen
  die Ansicht.
  - Zieht man einen der markierten Knoten, wandern alle mit: unter einen anderen Knoten, davor bzw. danach oder in eine
    Spalte (dort bekommt jeder Knoten einen Task, vorhandene Tasks werden verschoben). Die Reihenfolge bleibt erhalten,
    Unterknoten bleiben bei ihrem Knoten.
  - «↑»/«↓» in der Leiste unten oder Alt+↑/↓ schieben alle markierten Knoten unter ihren Geschwistern um einen Platz.
  - Markieren lassen sich immer nur Knoten derselben Mindmap. Ein Klick ohne Taste, «✕» in der Leiste oder Esc hebt die
    Markierung auf. Der Sprung aus der Suche behält sie, so lassen sich auch gesuchte Knoten dazunehmen.
- **Neuer Knoten:** «+» auf einer Knotenkarte legt einen Unterknoten an. Das «+» unten links oder die Taste N legen ihn
  unter dem gewählten Knoten an, ohne Auswahl direkt am Board.
  Cmd+T geht nicht, weil der Browser diesen Shortcut für neue Tabs reserviert.
- **Knoten kopieren:** «Kopieren» in der Knotenleiste oder Cmd/Strg+C kopiert den gewählten Knoten mit allen
  Unterknoten. Danach das Ziel anklicken, auch auf einem anderen Board, und «Einfügen» oder Cmd/Strg+V.
  - Die Kopie kommt zuunterst unter das Ziel. Ist noch das Original gewählt, kommt sie gleich danach: So verdoppelt
    Cmd/Strg+C, Cmd/Strg+V einen Knoten. Ohne Auswahl hängt sie direkt am Board.
  - Danach ist die Kopie gewählt: Enter benennt sie um, nochmals einfügen legt die nächste daneben.
    «Rückgängig» in der Meldung nimmt sie wieder weg.
  - Mehrere markierte Knoten lassen sich zusammen kopieren, mit «Kopieren» in der Leiste unten oder Cmd/Strg+C.
  - Tasks und Verbindungen bleiben beim Original.
  - Kopiert bleibt etwas bis zum nächsten Kopieren oder bis die Seite neu lädt, auch wenn das Original inzwischen
    gelöscht ist. In anderen Programmen fügt Cmd/Strg+V den Zweig als Text ein.
- **Liste einfügen:** Eine Liste irgendwo kopieren (Chat, Notizen, Word …), den Knoten anklicken, Cmd/Strg+V: Jede Zeile
  wird ein eigener Unterknoten, ohne «-», «•», Nummer oder Kästchen davor. Dasselbe geht im Feld für einen neuen Knoten.
  - Eingerückte Punkte hängen unter dem Punkt darüber, Punkte nach einer Überschrift unter dieser.
  - Der Knoten bleibt gewählt, eine weitere Liste kommt zuunterst dazu. «Rückgängig» nimmt die neuen Knoten wieder weg.
  - Höchstens 200 Zeilen auf einmal, Titel über 160 Zeichen werden gekürzt (die Meldung weist darauf hin).
  - Cmd/Strg+V nimmt immer, was zuletzt kopiert wurde: einen Knoten aus der Mindmap oder Text von anderswo. «Einfügen»
    in der Knotenleiste fügt nur kopierte Knoten ein.
- **Umbenennen:** Ist der Knoten mit einem Task verknüpft, bekommt der Task denselben Namen. Umgekehrt genauso:
  Wer den Task in den Details umbenennt (Titel anklicken oder Stift daneben), benennt auch den Knoten um.
- **Reihenfolge:** Knoten unter demselben Elternknoten lassen sich umsortieren: an den Rand eines anderen Knotens
  ziehen, «↑»/«↓» in der Knotenleiste oder Alt+↑/↓.
- **Checkliste:** Unterknoten eines Knotens mit Task zeigen ein Kästchen. Ein Klick darauf (oder «In Checkliste» in der
  Knotenleiste) trägt den Knoten als Checklistenpunkt in diesen Task ein. Das Kästchen wird danach lila, abgehakt grün.
- **Knoten-Task:** «Knoten-Task» in der Knotenleiste gibt dem Knoten ein Kästchen zum Abhaken, ohne dass ein Task im Board
  entsteht. Ein Klick auf das Kästchen erledigt ihn, ein zweiter öffnet ihn wieder. Nochmals «Knoten-Task» entfernt es.
  - «Als Task» oder Ziehen in eine Spalte macht daraus einen Task im Board; das Kästchen verschwindet dann.
  - Beim Kopieren des Knotens bleibt das Kästchen beim Original. Auf Spiegelknoten steht nur, was erledigt ist.
- **Erledigt in der Mindmap:** Ein Knoten mit erledigtem Task (oder abgehakt als Knoten-Task bzw. in der Checkliste des
  übergeordneten Tasks) wird grün, bekommt einen Haken und ist durchgestrichen. Was dann schon darunter hängt und keinen
  eigenen Task hat, gilt als miterledigt.
  - Kommt danach ein Punkt dazu (neu erfasst, eingefügt oder von einem anderen Knoten hierher verschoben), ist er offen.
    Alle Knoten darüber zeigen dann einen halb gefüllten Kreis: teilweise erledigt. Mit der Maus darauf steht, wie viele
    Punkte noch offen sind.
  - Ein Knoten ohne eigenen Task ist erledigt, sobald alles darunter erledigt ist, und teilweise erledigt, sobald ein Teil
    davon erledigt ist.
  - Den neuen Punkt erledigen: «Knoten-Task», «Als Task» oder «In Checkliste» und dort abhaken. Oder den oberen Knoten
    wieder öffnen und nochmals erledigen, dann gilt wieder alles ohne eigenen Task darunter als erledigt.
  - Der Task im Board bleibt, wo er ist. Spiegelknoten zeigen den Stand des Originals, zählen aber nicht als Unterpunkt.
- **Knoten verbinden:** «Verbinden» in der Knotenleiste, dann das Ziel anklicken. Es steht danach als gestrichelter
  Spiegelknoten unter dem ersten Knoten. Pfeile quer durch die Mindmap gibt es nicht.
  - Während der Wahl lässt sich die Ansicht weiter bewegen, durchsuchen und auf- oder zuklappen. Esc, «Abbrechen» oder
    ein Klick auf die freie Fläche bricht ab.
  - «↗» auf dem Spiegel (oder Doppelklick) springt zum Original. Dieses zeigt eine Kette mit der Anzahl seiner Spiegel,
    ein Klick darauf springt der Reihe nach zu ihnen.
  - Hat das Original Unterknoten, steht ihre Anzahl auf dem Spiegel. Ein Klick darauf zeigt sie auch dort.
  - «Verbindung lösen» entfernt nur den Spiegel, beide Knoten bleiben. Bearbeiten, verschieben und in eine Spalte ziehen
    lässt sich nur das Original. Wird es gelöscht, verschwinden auch seine Spiegel.
  - Verbinden geht auch über Boards hinweg. Die Verbindung sieht nur, wer beide Boards sieht. Zwei Knoten lassen sich
    nur einmal verbinden, egal in welcher Richtung.
- **Claude-Input:** Hat ein Knoten Unterknoten, macht die App daraus einen Auftrag für eine Korrektur mit Claude.
  «Claude-Input» in der Knotenleiste zeigt den Text auf einem Zettel unter dem Knoten: bei Bedarf anpassen,
  «Text kopieren» und in Claude einfügen. Die App selbst schickt nichts an Claude.
  - Jeder Unterknoten ist ein Punkt, mit Beschreibung und offenen Checklistenpunkten seines Tasks. Erledigte (Task
    erledigt oder in der Checkliste abgehakt) fehlen, ausser alle sind erledigt. Spiegelknoten fehlen immer.
  - Ändern sich die Unterknoten, ändert sich der Text mit. Einen von Hand angepassten lässt die App stehen und weist
    darauf hin; «Zurücksetzen» verwirft die Anpassung.
  - Angepasste Texte bleiben, bis die Seite neu lädt. Gespeichert werden sie nicht.
- **Knoten löschen:** Hängen Tasks am Knoten oder an seinen Unterknoten, fragt die App, ob sie mitgelöscht werden sollen.
  Sonst bleiben sie ohne Verknüpfung im Board.
- **Zu- und Aufklappen:** Knoten mit Unterknoten zeigen rechts ein «‹». Ein Klick blendet den ganzen Zweig aus,
  der Knoten zeigt dann in Lila, wie viele Knoten verborgen sind. Ein Klick darauf klappt wieder auf.
  Dasselbe geht mit «Zuklappen»/«Aufklappen» in der Knotenleiste. Der Zustand gilt pro Browser.
  Ein neuer Unterknoten oder der Sprung aus dem Board zu einem verborgenen Knoten klappt den Zweig automatisch auf.
- **Task-Details:** Ein Klick auf eine Karte öffnet die Details mit vollständigem Titel und Beschreibung.
  Zeilen mit «- » werden zu Aufzählungen, «1. » zu nummerierten Listen, Links sind anklickbar.
  Ein Klick auf den Text oder «Bearbeiten» öffnet den Editor. Er wächst mit dem Text und speichert beim Verlassen,
  Esc oder Cmd+Enter beenden das Bearbeiten. Karten mit Beschreibung zeigen ein Notiz-Symbol.
  Die Leiste über dem Text formatiert die Markierung fett, kursiv, unterstrichen oder in einer von sechs Farben,
  «Normal» entfernt die Formatierung (Kürzel: Cmd/Strg+B, I, U). Eingefügter Text kommt ohne fremde Formatierung an.
  Zwei Knöpfe machen aus den markierten Zeilen eine Aufzählung oder eine nummerierte Liste (nochmals klicken hebt sie
  auf). «- » oder «1. » am Zeilenanfang beginnt ebenfalls eine Liste, Enter auf einem leeren Punkt beendet sie,
  die Rücktaste am Anfang eines Punkts entfernt Punkt bzw. Nummer. Gespeichert werden Listen als «- » und «1. ».
- **Zuständig:** Tasks aus der Mindmap («Als Task» oder Knoten ins Board ziehen) gehören der angemeldeten Person.
  In den Details lässt sich das unter «Zuständig» ändern, zur Auswahl steht, wer das Board sieht.
  Tasks aus «+ Task» im Board starten ohne Zuständigkeit. Auf der Karte stehen die Initialen der zuständigen Person.
- **Tastatur bei gewähltem Knoten:** Enter/F2 umbenennen, Tab Unterknoten anlegen, Cmd/Strg+C kopieren,
  Cmd/Strg+V Knoten oder Liste einfügen, Alt+↑/↓ verschieben, Entf löschen, Esc Auswahl aufheben. Bei mehreren markierten Knoten:
  Cmd/Strg+C, Alt+↑/↓ und Esc. Bei einem Spiegelknoten: Enter/F2 zum Original, Tab Unterknoten des Originals anlegen,
  Cmd/Strg+C und V wie beim Original, Entf Verbindung lösen

Änderungen der anderen erscheinen,
sobald das Fenster wieder in den Vordergrund kommt. Es gibt kein Dauer-Polling, damit Neon im Leerlauf schlafen kann.

## Aufbau

```
src/
  app/
    page.tsx                 Arbeitsbereich (nur angemeldet)
    login/                   Anmeldung mit WebGL-Hintergrund
    api/                     JSON-API: auth, account, admin, state, boards, nodes, links, tasks
  components/
    Workspace.tsx            Ansichten, Ebenen, Drag & Drop, Dialoge
    Kanban.tsx               Board-Spalten und Karten
    TaskDrawer.tsx           Task-Details: Beschreibung, Zuständig, Checkliste, Mindmap-Verknüpfung
    SearchField.tsx          Suchfeld der Bereiche, mit Trefferliste für die Mindmap
    NodeToolbar.tsx          Leiste über dem gewählten Knoten
    MirrorBar.tsx            Leiste über einem gewählten Spiegelknoten
    MarkBar.tsx              Leiste für mehrere markierte Knoten
    ClaudeNote.tsx           Zettel «Claude-Input»
    RichText.tsx             Beschreibung als Absätze, Listen, Links und Formatierung (nie als HTML)
    DescriptionEditor.tsx    Beschreibung bearbeiten: Feld mit Leiste für fett, kursiv, unterstrichen, Farbe, Listen
    AccountDialog.tsx        Passwort ändern; für Admins Benutzer anlegen und letzte Logins
    mindmap/engine.ts        Three.js-Szene (Ebenen, Karten, Kanten, Picking, Kamera)
    mindmap/layout.ts        Baum-Layout einer Mindmap
    mindmap/tree.ts          Zweige, Reihenfolge, Verschieben und Kopieren von einem oder mehreren Knoten
    mindmap/band.ts          Gummiband beim Verbinden
    mindmap/textures.ts      Karten und Ebenen als Canvas-Texturen
  lib/
    db.ts                    Postgres-Pool und Migrationsstart
    migrations.ts            Schema, Konten und Demo-Daten
    auth.ts, password.ts     Sitzungen (httpOnly-Cookie, in Postgres gespeichert), scrypt-Hashes
    repo.ts                  Datenzugriff
    richtext.ts              Textformat der Beschreibung: **fett**, *kursiv*, __unterstrichen__, {rot:Farbe}, Listen
    search.ts                Suche: Vergleichsform (ohne Akzente), Wortabgleich, Suchtext eines Tasks
    checklist.ts             Knoten als Punkt in der Checkliste des übergeordneten Tasks
    claudeInput.ts           Unterknoten eines Knotens als Text für Claude
    http.ts                  Validierung, Fehlerbehandlung, Origin-Prüfung
```

## Sicherheit

- Passwörter liegen als scrypt-Hash vor. Sitzungen sind zufällige Tokens im httpOnly-Cookie, in der Datenbank steht nur ihr SHA-256.
- Nach 8 Fehlversuchen ist ein Konto 10 Minuten gesperrt.
- Schreibende Anfragen prüfen den Origin-Header und verlangen JSON.
- Es gibt keine offene Registrierung. Neue Konten legen nur Admins an.
- Boards, die man nicht sieht, liefert der Server gar nicht erst aus; Änderungen daran beantwortet er mit
  «nicht gefunden» (Prüfung in jeder API-Route, siehe `boardAccess`, `nodeAccess`, `taskAccess` und `moveNodes`
  in src/lib/repo.ts).
- Pro Konto speichert die App die Zeitpunkte der letzten 10 Logins, keine IP-Adressen oder Geräte.
- Beschreibungen werden als Text gespeichert und dargestellt, nie als HTML. Formatierungen stehen als Markierungen
  im Text; der Editor speichert nur Text und diese Formate, eingefügtes HTML geht verloren. Links öffnen in einem
  neuen Tab mit `noopener`.
