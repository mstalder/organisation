import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import type { Status } from "./types";

// Schema-Migrationen als Code. Sie laufen beim ersten Datenbankzugriff jeder Instanz:
// ein schneller Versionscheck, und nur falls nötig unter einem Advisory-Lock in einer
// Transaktion (sicher, wenn mehrere Funktionen gleichzeitig kalt starten).

interface Migration {
  version: number;
  name: string;
  up: (client: PoolClient) => Promise<void>;
}

const LOCK_KEY = 742_100_917;

const SCHEMA_V1 = `
CREATE TABLE IF NOT EXISTS users (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  username text NOT NULL UNIQUE,
  display_name text NOT NULL,
  role text NOT NULL DEFAULT 'user' CHECK (role IN ('admin', 'user')),
  password_hash text NOT NULL,
  password_changed_at timestamptz,
  failed_logins integer NOT NULL DEFAULT 0,
  locked_until timestamptz,
  last_login_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS sessions (
  id text PRIMARY KEY,
  user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_user_idx ON sessions (user_id);

CREATE TABLE IF NOT EXISTS boards (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  title text NOT NULL,
  letter text NOT NULL,
  color text NOT NULL,
  position double precision NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS nodes (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  board_id integer NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
  parent_id integer REFERENCES nodes(id) ON DELETE CASCADE,
  title text NOT NULL,
  position double precision NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS nodes_board_idx ON nodes (board_id);
CREATE INDEX IF NOT EXISTS nodes_parent_idx ON nodes (parent_id);

CREATE TABLE IF NOT EXISTS tasks (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  board_id integer NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
  node_id integer UNIQUE REFERENCES nodes(id) ON DELETE SET NULL,
  title text NOT NULL,
  description text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'ideen' CHECK (status IN ('ideen', 'todo', 'arbeit', 'erledigt')),
  position double precision NOT NULL DEFAULT 0,
  due_date date,
  checklist jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by integer REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS tasks_board_idx ON tasks (board_id);
`;

// Verlauf der erfolgreichen Logins (pro Benutzer bleiben die letzten LOGIN_HISTORY, siehe auth.ts).
// Der bisher letzte Login jedes Benutzers wird als erster Eintrag übernommen.
const SCHEMA_V3 = `
CREATE TABLE IF NOT EXISTS logins (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS logins_user_idx ON logins (user_id, created_at DESC);
INSERT INTO logins (user_id, created_at)
  SELECT u.id, u.last_login_at FROM users u
   WHERE u.last_login_at IS NOT NULL AND NOT EXISTS (SELECT 1 FROM logins l WHERE l.user_id = u.id);
`;

// Zuständige Person eines Tasks. Bestehende Tasks bleiben ohne Zuständigen.
const SCHEMA_V4 = `
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS assignee_id integer REFERENCES users(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS tasks_assignee_idx ON tasks (assignee_id);
`;

// Sichtbarkeit pro Board: Nur Mitglieder (und alle Admins) sehen ein Board. Bisher sahen alle alles,
// deshalb bleiben bestehende Boards für alle bisherigen Benutzer sichtbar.
const SCHEMA_V5 = `
ALTER TABLE boards ADD COLUMN IF NOT EXISTS created_by integer REFERENCES users(id) ON DELETE SET NULL;
CREATE TABLE IF NOT EXISTS board_members (
  board_id integer NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
  user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (board_id, user_id)
);
CREATE INDEX IF NOT EXISTS board_members_user_idx ON board_members (user_id);
INSERT INTO board_members (board_id, user_id)
  SELECT b.id, u.id FROM boards b CROSS JOIN users u
  ON CONFLICT DO NOTHING;
`;

// Verbindungen zwischen zwei Knoten, auch über Boards hinweg: Unter from_id erscheint to_id als Spiegelknoten.
// Jedes Paar gibt es nur einmal, egal in welcher Richtung.
const SCHEMA_V6 = `
CREATE TABLE IF NOT EXISTS node_links (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  from_id integer NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
  to_id integer NOT NULL REFERENCES nodes(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (from_id <> to_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS node_links_pair_idx ON node_links (least(from_id, to_id), greatest(from_id, to_id));
CREATE INDEX IF NOT EXISTS node_links_from_idx ON node_links (from_id);
CREATE INDEX IF NOT EXISTS node_links_to_idx ON node_links (to_id);
`;

// Seit wann ein Task erledigt, ein Checklistenpunkt abgehakt ist und ein Knoten an seiner Stelle hängt: Daran erkennt die
// Mindmap Punkte, die erst nach dem Erledigen dazukamen. Für Bisheriges gilt die letzte Änderung am Task.
const SCHEMA_V7 = `
ALTER TABLE nodes ADD COLUMN IF NOT EXISTS added_at timestamptz NOT NULL DEFAULT now();
UPDATE nodes SET added_at = created_at;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS done_at timestamptz;
UPDATE tasks SET done_at = updated_at WHERE status = 'erledigt';
UPDATE tasks t
   SET checklist = (SELECT jsonb_agg(CASE WHEN (c.item->>'done')::boolean
                                          THEN c.item || jsonb_build_object('doneAt', t.updated_at) ELSE c.item END
                                     ORDER BY c.nr)
                      FROM jsonb_array_elements(t.checklist) WITH ORDINALITY AS c(item, nr))
 WHERE t.checklist @> '[{"done": true}]'::jsonb;
`;

// Knoten-Tasks: Knoten, die sich in der Mindmap abhaken lassen, ohne dass ein Task im Board steht.
const SCHEMA_V8 = `
ALTER TABLE nodes ADD COLUMN IF NOT EXISTS todo text CHECK (todo IN ('open', 'done'));
ALTER TABLE nodes ADD COLUMN IF NOT EXISTS todo_done_at timestamptz;
`;

// Start-Logins. Gespeichert werden nur scrypt-Hashes, keine Klartext-Passwörter.
// Nach dem ersten Login das Passwort unter "Konto" ändern.
const SEED_USERS = [
  {
    username: "admin",
    displayName: "Admin",
    role: "admin",
    hash: "scrypt$32768$8$1$NNk1aOm7HTc6RB1fGEuAnw$2fybLYNd023UAY01XXw3ZRRNvSBUIGGcHd5dclHsT3eR193gy4K4GtwtZj0OjGFf7PkYG2X8DCXR3wDnDmcTiw",
  },
  {
    username: "nik",
    displayName: "Nik",
    role: "user",
    hash: "scrypt$32768$8$1$4aNZVIypkp7ZlscRMXmM3A$lTEcaZ4ceqN-_vfxUcYSIury-tKkKhGCcAg-B9Rlueykd1nwiFtJWtDSIErxbZgmXL-aTpFy6EqK9sHj2ji4CQ",
  },
] as const;

// Beispielinhalte aus dem Mockup "Split-View + Ebenen", damit die App beim ersten Start nicht leer ist.
interface SeedNode {
  title: string;
  key?: string;
  children?: SeedNode[];
}

interface SeedBoard {
  key: string;
  title: string;
  letter: string;
  color: string;
  nodes: SeedNode[];
}

interface SeedTask {
  board: string;
  title: string;
  status: Status;
  node?: string;
  due?: string;
  description?: string;
  checklist?: [string, boolean][];
}

const SEED_BOARDS: SeedBoard[] = [
  {
    key: "S",
    title: "Sommer-Event 2027",
    letter: "S",
    color: "#C084FC",
    nodes: [
      {
        title: "Location",
        children: [
          { title: "Angebote einholen", key: "s-angebote" },
          { title: "Datum fixieren", key: "s-datum" },
        ],
      },
      { title: "Line-up", children: [{ title: "Line-up finalisieren", key: "s-lineup" }] },
      {
        title: "Marketing",
        children: [
          { title: "Plakat", key: "s-plakat" },
          { title: "Instagram-Reels", key: "s-reels" },
        ],
      },
      { title: "Tickets", children: [{ title: "Preise festlegen", key: "s-preise" }] },
    ],
  },
  {
    key: "W",
    title: "Website-Relaunch",
    letter: "W",
    color: "#22D3EE",
    nodes: [
      {
        title: "Startseite",
        children: [
          { title: "Startseite skizzieren", key: "w-skizze" },
          { title: "Bildauswahl", key: "w-bild" },
          { title: "Farbpalette", key: "w-farbe" },
        ],
      },
      { title: "Technik", children: [{ title: "Hosting vergleichen", key: "w-hosting" }] },
      { title: "SEO", children: [{ title: "SEO-Check", key: "w-seo" }] },
      { title: "Kontakt", children: [{ title: "Kontaktformular" }] },
    ],
  },
  { key: "P", title: "Privat", letter: "P", color: "#A3E635", nodes: [] },
];

// Reihenfolge innerhalb einer Spalte = Reihenfolge in dieser Liste.
const SEED_TASKS: SeedTask[] = [
  { board: "S", title: "Instagram-Reel-Serie", status: "ideen", node: "s-reels" },
  { board: "W", title: "Neue Startseite skizzieren", status: "ideen", node: "w-skizze" },
  { board: "S", title: "Plakat gestalten", status: "ideen", node: "s-plakat" },
  { board: "S", title: "Merch-Kollektion", status: "ideen" },
  { board: "W", title: "Newsletter-Anmeldung", status: "ideen" },
  { board: "P", title: "Velotour planen", status: "ideen" },
  { board: "P", title: "Fotobuch 2026", status: "ideen" },
  { board: "P", title: "Kochkurs buchen", status: "ideen" },

  { board: "S", title: "Location-Angebote einholen", status: "todo", node: "s-angebote", due: "2027-01-08" },
  { board: "W", title: "Hosting vergleichen", status: "todo", node: "w-hosting", due: "2027-01-12" },
  { board: "S", title: "Ticket-Preise festlegen", status: "todo", node: "s-preise" },
  { board: "W", title: "SEO-Check", status: "todo", node: "w-seo" },
  { board: "S", title: "Catering anfragen", status: "todo" },
  { board: "W", title: "Impressum aktualisieren", status: "todo" },
  { board: "P", title: "Steuererklärung", status: "todo", due: "2027-03-31" },

  { board: "W", title: "Farbpalette festlegen", status: "arbeit", node: "w-farbe", due: "2027-01-09" },
  {
    board: "S",
    title: "Line-up finalisieren",
    status: "arbeit",
    node: "s-lineup",
    due: "2027-01-10",
    description: "Finale Reihenfolge der Acts festlegen und Zeiten mit allen bestätigen.",
    checklist: [
      ["Headliner bestätigt", true],
      ["Support-Acts angefragt", true],
      ["Timetable verschicken", false],
    ],
  },
  { board: "W", title: "Bildauswahl Startseite", status: "arbeit", node: "w-bild" },
  { board: "S", title: "Sponsoren anfragen", status: "arbeit" },
  { board: "P", title: "Wohnung streichen", status: "arbeit" },

  { board: "W", title: "Inhalte sammeln", status: "erledigt" },
  { board: "S", title: "Datum fixieren", status: "erledigt", node: "s-datum" },
  { board: "S", title: "Domain registrieren", status: "erledigt" },
  { board: "P", title: "Geschenke besorgen", status: "erledigt" },
];

async function seed(client: PoolClient) {
  for (const user of SEED_USERS) {
    await client.query(
      `INSERT INTO users (username, display_name, role, password_hash)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (username) DO NOTHING`,
      [user.username, user.displayName, user.role, user.hash],
    );
  }

  const { rows } = await client.query<{ count: string }>("SELECT count(*)::text AS count FROM boards");
  if (Number(rows[0].count) > 0) return; // nur in eine leere Datenbank Beispielinhalte schreiben

  const boardIds = new Map<string, number>();
  const nodeIds = new Map<string, number>();

  async function insertNodes(boardId: number, parentId: number | null, list: SeedNode[]) {
    for (const [index, node] of list.entries()) {
      const res = await client.query<{ id: number }>(
        "INSERT INTO nodes (board_id, parent_id, title, position) VALUES ($1, $2, $3, $4) RETURNING id",
        [boardId, parentId, node.title, index + 1],
      );
      const id = res.rows[0].id;
      if (node.key) nodeIds.set(node.key, id);
      if (node.children) await insertNodes(boardId, id, node.children);
    }
  }

  for (const [index, board] of SEED_BOARDS.entries()) {
    const res = await client.query<{ id: number }>(
      "INSERT INTO boards (title, letter, color, position) VALUES ($1, $2, $3, $4) RETURNING id",
      [board.title, board.letter, board.color, index + 1],
    );
    boardIds.set(board.key, res.rows[0].id);
    await insertNodes(res.rows[0].id, null, board.nodes);
  }

  const perStatus = new Map<Status, number>();
  for (const task of SEED_TASKS) {
    const order = (perStatus.get(task.status) ?? 0) + 1;
    perStatus.set(task.status, order);
    const checklist = (task.checklist ?? []).map(([text, done]) => ({ id: randomUUID(), text, done }));
    await client.query(
      `INSERT INTO tasks (board_id, node_id, title, description, status, position, due_date, checklist)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)`,
      [
        boardIds.get(task.board),
        task.node ? (nodeIds.get(task.node) ?? null) : null,
        task.title,
        task.description ?? "",
        task.status,
        order * 1024,
        task.due ?? null,
        JSON.stringify(checklist),
      ],
    );
  }
}

const MIGRATIONS: Migration[] = [
  { version: 1, name: "schema", up: async (client) => void (await client.query(SCHEMA_V1)) },
  { version: 2, name: "seed-users-and-demo", up: seed },
  { version: 3, name: "login-history", up: async (client) => void (await client.query(SCHEMA_V3)) },
  { version: 4, name: "task-assignee", up: async (client) => void (await client.query(SCHEMA_V4)) },
  { version: 5, name: "board-members", up: async (client) => void (await client.query(SCHEMA_V5)) },
  { version: 6, name: "node-links", up: async (client) => void (await client.query(SCHEMA_V6)) },
  { version: 7, name: "done-since", up: async (client) => void (await client.query(SCHEMA_V7)) },
  { version: 8, name: "node-todo", up: async (client) => void (await client.query(SCHEMA_V8)) },
];

const LATEST = Math.max(...MIGRATIONS.map((m) => m.version));

async function currentVersion(pool: Pool): Promise<number> {
  try {
    const { rows } = await pool.query<{ version: number | null }>("SELECT max(version) AS version FROM schema_migrations");
    return rows[0]?.version ?? 0;
  } catch (err) {
    if ((err as { code?: string }).code === "42P01") return 0; // Tabelle existiert noch nicht
    throw err;
  }
}

export async function migrate(pool: Pool): Promise<void> {
  if ((await currentVersion(pool)) >= LATEST) return;

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock($1)", [LOCK_KEY]);
    await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      version integer PRIMARY KEY,
      name text NOT NULL,
      applied_at timestamptz NOT NULL DEFAULT now()
    )`);
    const { rows } = await client.query<{ version: number }>("SELECT version FROM schema_migrations");
    const applied = new Set(rows.map((r) => r.version));
    for (const migration of MIGRATIONS) {
      if (applied.has(migration.version)) continue;
      await migration.up(client);
      await client.query("INSERT INTO schema_migrations (version, name) VALUES ($1, $2)", [migration.version, migration.name]);
      console.info(`[db] Migration ${migration.version} (${migration.name}) angewendet`);
    }
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}
