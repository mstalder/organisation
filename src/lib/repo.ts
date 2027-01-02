import type { PoolClient } from "pg";
import { query, transaction } from "./db";
import { HttpError } from "./http";
import {
  LOGIN_HISTORY,
  type AppState,
  type Board,
  type ChecklistItem,
  type MindNode,
  type NewNode,
  type NodeLink,
  type NodeMove,
  type NodeTodo,
  type Role,
  type Status,
  type Task,
  type UserInfo,
} from "./types";

// Alle Leseabfragen liefern direkt JSON im Format der Client-Typen (eine Datenbank-Runde pro Abfrage).

const BOARD_JSON = `json_build_object(
  'id', b.id, 'title', b.title, 'letter', b.letter, 'color', b.color, 'position', b.position,
  'updatedAt', greatest(b.updated_at, (SELECT max(x.updated_at) FROM tasks x WHERE x.board_id = b.id)),
  'createdBy', b.created_by,
  'memberIds', coalesce((SELECT json_agg(mm.user_id ORDER BY mm.user_id) FROM board_members mm WHERE mm.board_id = b.id), '[]'::json))`;

const NODE_JSON = `json_build_object(
  'id', n.id, 'boardId', n.board_id, 'parentId', n.parent_id, 'title', n.title, 'position', n.position,
  'addedAt', n.added_at, 'todo', n.todo, 'todoDoneAt', n.todo_done_at)`;

const LINK_JSON = `json_build_object('id', l.id, 'fromId', l.from_id, 'toId', l.to_id)`;

const TASK_JSON = `json_build_object(
  'id', t.id, 'boardId', t.board_id, 'nodeId', t.node_id, 'title', t.title, 'description', t.description,
  'status', t.status, 'position', t.position, 'dueDate', t.due_date, 'checklist', t.checklist,
  'doneAt', t.done_at,
  'updatedAt', t.updated_at, 'updatedBy', u.display_name, 'assigneeId', t.assignee_id)`;

/** Alle registrierten Benutzer, nur ID, Anzeigename und Rolle (Auswahl «Zuständig», wer ein Board sieht). */
const USER_REF_JSON = `json_build_object('id', r.id, 'displayName', r.display_name, 'role', r.role)`;

/** Wer Daten liest oder ändert: Admins sehen alle Boards, alle anderen nur die, bei denen sie Mitglied sind. */
export interface Viewer {
  id: number;
  role: Role;
}

/** SQL-Bedingung «das Board `board` ist sichtbar»; admin und user sind Platzhalter wie `$2::boolean`, `$3::int`. */
function visible(board: string, admin: string, user: string) {
  return `(${admin} OR EXISTS (SELECT 1 FROM board_members bm WHERE bm.board_id = ${board} AND bm.user_id = ${user}))`;
}

/**
 * Alles, was der Betrachter sehen darf: seine Boards samt Knoten und Tasks, dazu die Benutzerliste. Verbindungen nur,
 * wenn er beide Knoten sieht.
 */
export async function loadState(viewer: Viewer): Promise<AppState> {
  const vis = (board: string) => visible(board, "$1::boolean", "$2::int");
  const { rows } = await query<{ state: AppState }>(
    `SELECT json_build_object(
      'boards', coalesce((SELECT json_agg(${BOARD_JSON} ORDER BY b.position, b.id) FROM boards b WHERE ${vis("b.id")}), '[]'::json),
      'nodes', coalesce((SELECT json_agg(${NODE_JSON} ORDER BY n.position, n.id) FROM nodes n WHERE ${vis("n.board_id")}), '[]'::json),
      'links', coalesce((SELECT json_agg(${LINK_JSON} ORDER BY l.id)
                           FROM node_links l JOIN nodes f ON f.id = l.from_id JOIN nodes t ON t.id = l.to_id
                          WHERE ${vis("f.board_id")} AND ${vis("t.board_id")}), '[]'::json),
      'tasks', coalesce((SELECT json_agg(${TASK_JSON} ORDER BY t.position, t.id)
                           FROM tasks t LEFT JOIN users u ON u.id = t.updated_by WHERE ${vis("t.board_id")}), '[]'::json),
      'users', coalesce((SELECT json_agg(${USER_REF_JSON} ORDER BY lower(r.display_name), r.id) FROM users r), '[]'::json)
    ) AS state`,
    [viewer.role === "admin", viewer.id],
  );
  return rows[0].state;
}

// --- Zugriff -------------------------------------------------------------------------------
// Jede Änderung prüft zuerst, ob der Betrachter das betroffene Board sieht. Fremde Boards gelten als
// «nicht gefunden», damit sich nicht erraten lässt, welche es gibt.

/** Board, das der Betrachter sieht; liefert, wer es angelegt hat (für canManageBoard). */
export async function boardAccess(viewer: Viewer, boardId: number): Promise<{ createdBy: number | null }> {
  const { rows } = await query<{ created_by: number | null }>(
    `SELECT b.created_by FROM boards b WHERE b.id = $1 AND ${visible("b.id", "$2::boolean", "$3::int")}`,
    [boardId, viewer.role === "admin", viewer.id],
  );
  if (!rows[0]) throw new HttpError(404, "Board nicht gefunden");
  return { createdBy: rows[0].created_by };
}

export async function nodeAccess(viewer: Viewer, nodeId: number): Promise<void> {
  const res = await query(`SELECT 1 FROM nodes n WHERE n.id = $1 AND ${visible("n.board_id", "$2::boolean", "$3::int")}`, [
    nodeId,
    viewer.role === "admin",
    viewer.id,
  ]);
  if (res.rowCount === 0) throw new HttpError(404, "Knoten nicht gefunden");
}

export async function taskAccess(viewer: Viewer, taskId: number): Promise<void> {
  const res = await query(`SELECT 1 FROM tasks t WHERE t.id = $1 AND ${visible("t.board_id", "$2::boolean", "$3::int")}`, [
    taskId,
    viewer.role === "admin",
    viewer.id,
  ]);
  if (res.rowCount === 0) throw new HttpError(404, "Task nicht gefunden");
}

// --- Boards ------------------------------------------------------------------------------

/** Legt fest, wer ein Board sieht (unbekannte IDs werden übergangen). */
async function writeMembers(client: PoolClient, boardId: number, userIds: number[]) {
  const ids = [...new Set(userIds)];
  await client.query("DELETE FROM board_members WHERE board_id = $1 AND NOT (user_id = ANY($2::int[]))", [boardId, ids]);
  await client.query(
    `INSERT INTO board_members (board_id, user_id)
     SELECT $1, u.id FROM users u WHERE u.id = ANY($2::int[])
     ON CONFLICT DO NOTHING`,
    [boardId, ids],
  );
}

/** Neues Board; wer es anlegt, sieht es immer. */
export async function createBoard(
  input: { title: string; letter: string; color: string },
  creatorId: number,
  memberIds: number[],
): Promise<Board> {
  return transaction(async (client) => {
    const res = await client.query<{ id: number }>(
      `INSERT INTO boards (title, letter, color, position, created_by)
       VALUES ($1, $2, $3, coalesce((SELECT max(position) FROM boards), 0) + 1, $4)
       RETURNING id`,
      [input.title, input.letter, input.color, creatorId],
    );
    const id = res.rows[0].id;
    await writeMembers(client, id, [...memberIds, creatorId]);
    const { rows } = await client.query<{ item: Board }>(`SELECT ${BOARD_JSON} AS item FROM boards b WHERE b.id = $1`, [id]);
    return rows[0].item;
  });
}

/** Wer das Board sieht. Die Person, die es angelegt hat, bleibt immer dabei. */
export async function setBoardMembers(boardId: number, memberIds: number[]): Promise<void> {
  await transaction(async (client) => {
    const { rows } = await client.query<{ created_by: number | null }>(
      "SELECT created_by FROM boards WHERE id = $1 FOR UPDATE",
      [boardId],
    );
    if (!rows[0]) throw new HttpError(404, "Board nicht gefunden");
    const creator = rows[0].created_by;
    await writeMembers(client, boardId, creator === null ? memberIds : [...memberIds, creator]);
  });
}

export async function updateBoard(
  id: number,
  patch: Partial<{ title: string; letter: string; color: string; position: number }>,
): Promise<void> {
  const sets: string[] = [];
  const values: unknown[] = [id];
  const add = (column: string, value: unknown) => {
    values.push(value);
    sets.push(`${column} = $${values.length}`);
  };
  if (patch.title !== undefined) add("title", patch.title);
  if (patch.letter !== undefined) add("letter", patch.letter);
  if (patch.color !== undefined) add("color", patch.color);
  if (patch.position !== undefined) add("position", patch.position);
  sets.push("updated_at = now()");
  const res = await query(`UPDATE boards SET ${sets.join(", ")} WHERE id = $1`, values);
  if (res.rowCount === 0) throw new HttpError(404, "Board nicht gefunden");
}

export async function deleteBoard(id: number): Promise<void> {
  const res = await query("DELETE FROM boards WHERE id = $1", [id]);
  if (res.rowCount === 0) throw new HttpError(404, "Board nicht gefunden");
}

// --- Mindmap-Knoten ----------------------------------------------------------------------

export async function createNode(input: { boardId: number; parentId: number | null; title: string }): Promise<MindNode> {
  const { rows } = await query<{ item: MindNode }>(
    `WITH n AS (
       INSERT INTO nodes (board_id, parent_id, title, position)
       SELECT $1::int, $2::int, $3::text,
              coalesce((SELECT max(position) FROM nodes WHERE board_id = $1::int AND parent_id IS NOT DISTINCT FROM $2::int), 0) + 1
        WHERE $2::int IS NULL OR EXISTS (SELECT 1 FROM nodes WHERE id = $2::int AND board_id = $1::int)
       RETURNING *
     ),
     touch AS (UPDATE boards SET updated_at = now() WHERE id = $1::int AND EXISTS (SELECT 1 FROM n))
     SELECT ${NODE_JSON} AS item FROM n`,
    [input.boardId, input.parentId, input.title],
  );
  if (!rows[0]) throw new HttpError(400, "Der übergeordnete Knoten gehört nicht zu diesem Board.");
  return rows[0].item;
}

/** Legt mehrere Knoten samt Unterknoten in einem Schritt an und liefert ihre IDs in der Reihenfolge der Liste. */
export async function createNodes(input: {
  boardId: number;
  parentId: number | null;
  nodes: NewNode[];
}): Promise<number[]> {
  // Die IDs stehen vor dem Einfügen fest, damit die Unterknoten ihren neuen Elternknoten kennen.
  const { rows } = await query<{ ids: number[] | null }>(
    `WITH entry AS (
       SELECT nextval(pg_get_serial_sequence('nodes', 'id'))::int AS id, e.*
         FROM unnest($3::int[], $4::text[], $5::float8[]) WITH ORDINALITY AS e(under, title, position, nr)
        WHERE $2::int IS NULL OR EXISTS (SELECT 1 FROM nodes WHERE id = $2::int AND board_id = $1::int)
     ),
     n AS (
       INSERT INTO nodes (id, board_id, parent_id, title, position) OVERRIDING SYSTEM VALUE
       SELECT e.id, $1::int, coalesce(parent.id, $2::int), e.title, e.position
         FROM entry e LEFT JOIN entry parent ON parent.nr = e.under + 1
       RETURNING 1
     ),
     touch AS (UPDATE boards SET updated_at = now() WHERE id = $1::int AND EXISTS (SELECT 1 FROM n))
     SELECT json_agg(id ORDER BY nr) AS ids FROM entry`,
    [
      input.boardId,
      input.parentId,
      input.nodes.map((n) => n.under),
      input.nodes.map((n) => n.title),
      input.nodes.map((n) => n.position),
    ],
  );
  if (!rows[0].ids) throw new HttpError(400, "Der übergeordnete Knoten gehört nicht zu diesem Board.");
  return rows[0].ids;
}

export async function updateNode(
  id: number,
  patch: Partial<{ title: string; parentId: number | null; position: number; todo: NodeTodo | null }>,
  userId: number,
): Promise<void> {
  const current = await query<{ board_id: number; parent_board: number | null; cyclic: boolean; has_task: boolean }>(
    `WITH RECURSIVE sub AS (
       SELECT id FROM nodes WHERE id = $1::int
       UNION ALL
       SELECT c.id FROM nodes c JOIN sub ON c.parent_id = sub.id
     )
     SELECT n.board_id,
            (SELECT p.board_id FROM nodes p WHERE p.id = $2::int) AS parent_board,
            EXISTS (SELECT 1 FROM sub WHERE sub.id = $2::int) AS cyclic,
            EXISTS (SELECT 1 FROM tasks t WHERE t.node_id = $1::int) AS has_task
       FROM nodes n WHERE n.id = $1::int`,
    [id, patch.parentId ?? null],
  );
  const node = current.rows[0];
  if (!node) throw new HttpError(404, "Knoten nicht gefunden");

  const sets: string[] = [];
  const values: unknown[] = [id];
  const add = (column: string, value: unknown) => {
    values.push(value);
    sets.push(`${column} = $${values.length}`);
  };

  if (patch.title !== undefined) add("title", patch.title);
  if (patch.parentId !== undefined) {
    if (patch.parentId !== null) {
      if (node.cyclic) throw new HttpError(400, "Ein Knoten kann nicht unter sich selbst verschoben werden.");
      if (node.parent_board !== node.board_id) {
        throw new HttpError(400, "Knoten lassen sich nur innerhalb ihres Boards verschieben.");
      }
    }
    add("parent_id", patch.parentId);
    // Unter einem anderen Knoten ist er neu: Ist dieser schon erledigt, gilt der Punkt dort als offen.
    sets.push(`added_at = CASE WHEN parent_id IS DISTINCT FROM $${values.length}::int THEN now() ELSE added_at END`);
    if (patch.position === undefined) {
      values.push(patch.parentId);
      sets.push(
        `position = coalesce((SELECT max(s.position) FROM nodes s WHERE s.board_id = nodes.board_id
                               AND s.parent_id IS NOT DISTINCT FROM $${values.length}::int AND s.id <> nodes.id), 0) + 1`,
      );
    }
  }
  if (patch.position !== undefined) add("position", patch.position);
  if (patch.todo !== undefined) {
    if (patch.todo !== null && node.has_task) throw new HttpError(400, "Der Knoten hat schon einen Task im Board.");
    add("todo", patch.todo);
    sets.push(`todo_done_at = ${patch.todo === "done" ? "CASE WHEN todo = 'done' THEN todo_done_at ELSE now() END" : "NULL"}`);
  }
  if (sets.length === 0) return;

  await transaction(async (client) => {
    await client.query(`UPDATE nodes SET ${sets.join(", ")} WHERE id = $1`, values);
    if (patch.title !== undefined) {
      // Ein verknüpfter Task trägt den Namen seines Knotens: beim Umbenennen mitziehen.
      await client.query(
        `UPDATE tasks SET title = $2::text, updated_at = now(), updated_by = $3::int
          WHERE node_id = $1::int AND title IS DISTINCT FROM $2::text`,
        [id, patch.title, userId],
      );
    }
    await client.query("UPDATE boards SET updated_at = now() WHERE id = $1", [node.board_id]);
  });
}

/** Verschiebt einen oder mehrere Knoten eines Boards in einem Schritt: entweder alle oder keinen. */
export async function moveNodes(viewer: Viewer, moves: NodeMove[]): Promise<void> {
  const ids = moves.map((m) => m.id);
  const parentIds = moves.flatMap((m) => m.parentId ?? []);
  await transaction(async (client) => {
    // Immer in derselben Reihenfolge sperren, damit sich zwei gleichzeitige Verschiebungen nicht gegenseitig blockieren.
    const { rows } = await client.query<{ id: number; board_id: number }>(
      `SELECT n.id, n.board_id FROM nodes n
        WHERE n.id = ANY($1::int[]) AND ${visible("n.board_id", "$2::boolean", "$3::int")}
        ORDER BY n.id FOR NO KEY UPDATE`,
      [[...ids, ...parentIds], viewer.role === "admin", viewer.id],
    );
    const boardOf = new Map(rows.map((r) => [r.id, r.board_id]));
    if (ids.some((id) => !boardOf.has(id))) throw new HttpError(404, "Knoten nicht gefunden");
    const boardId = boardOf.get(ids[0]);
    if ([...ids, ...parentIds].some((id) => boardOf.get(id) !== boardId)) {
      throw new HttpError(400, "Knoten lassen sich nur innerhalb ihres Boards verschieben.");
    }

    await client.query(
      `UPDATE nodes n
          SET position = m.position,
              parent_id = CASE WHEN m.reparent THEN m.parent_id ELSE n.parent_id END,
              added_at = CASE WHEN m.reparent AND n.parent_id IS DISTINCT FROM m.parent_id THEN now() ELSE n.added_at END
         FROM unnest($1::int[], $2::float8[], $3::boolean[], $4::int[]) AS m(id, position, reparent, parent_id)
        WHERE n.id = m.id`,
      [
        ids,
        moves.map((m) => m.position),
        moves.map((m) => m.parentId !== undefined),
        moves.map((m) => m.parentId ?? null),
      ],
    );
    // Erst danach auf Zyklen prüfen: Das UPDATE sperrt das Board, so sieht die Prüfung auch, was jemand gleichzeitig
    // verschoben hat (A unter B, während B unter A wandert).
    await client.query("UPDATE boards SET updated_at = now() WHERE id = $1", [boardId]);
    const cyclic = await client.query(
      `WITH RECURSIVE up AS (
         SELECT n.id AS start, n.parent_id AS id FROM nodes n WHERE n.id = ANY($1::int[])
         UNION
         SELECT up.start, p.parent_id FROM up JOIN nodes p ON p.id = up.id
       )
       SELECT 1 FROM up WHERE id = start LIMIT 1`,
      [ids],
    );
    if (cyclic.rowCount) throw new HttpError(400, "Ein Knoten kann nicht unter sich selbst verschoben werden.");
  });
}

/**
 * Löscht einen Knoten samt Unterknoten. Verknüpfte Tasks werden mit `deleteTasks` mitgelöscht,
 * sonst bleiben sie ohne Verknüpfung im Board (ON DELETE SET NULL).
 */
export async function deleteNode(id: number, deleteTasks = false): Promise<void> {
  await transaction(async (client) => {
    if (deleteTasks) {
      // UNION statt UNION ALL: endet auch dann, wenn die Baumstruktur je einen Zyklus enthielte.
      await client.query(
        `WITH RECURSIVE subtree AS (
           SELECT id FROM nodes WHERE id = $1
           UNION
           SELECT n.id FROM nodes n JOIN subtree s ON n.parent_id = s.id
         )
         DELETE FROM tasks WHERE node_id IN (SELECT id FROM subtree)`,
        [id],
      );
    }
    const res = await client.query<{ board_id: number }>("DELETE FROM nodes WHERE id = $1 RETURNING board_id", [id]);
    if (!res.rows[0]) throw new HttpError(404, "Knoten nicht gefunden");
    await client.query("UPDATE boards SET updated_at = now() WHERE id = $1", [res.rows[0].board_id]);
  });
}

// --- Verbindungen --------------------------------------------------------------------------

/** Verbindet zwei Knoten: Unter `fromId` erscheint `toId` als Spiegelknoten. Beide muss der Betrachter sehen. */
export async function createLink(viewer: Viewer, fromId: number, toId: number): Promise<NodeLink> {
  if (fromId === toId) throw new HttpError(400, "Ein Knoten kann nicht mit sich selbst verbunden werden.");
  const { rows } = await query<{ found: number; item: NodeLink | null }>(
    `WITH ends AS (
       SELECT n.id, n.board_id FROM nodes n
        WHERE n.id IN ($1::int, $2::int) AND ${visible("n.board_id", "$3::boolean", "$4::int")}
     ),
     l AS (
       INSERT INTO node_links (from_id, to_id)
       SELECT $1::int, $2::int WHERE (SELECT count(*) FROM ends) = 2
       ON CONFLICT DO NOTHING
       RETURNING *
     ),
     touch AS (UPDATE boards SET updated_at = now() WHERE id IN (SELECT board_id FROM ends) AND EXISTS (SELECT 1 FROM l))
     SELECT (SELECT count(*)::int FROM ends) AS found, (SELECT ${LINK_JSON} FROM l) AS item`,
    [fromId, toId, viewer.role === "admin", viewer.id],
  );
  if (rows[0].found < 2) throw new HttpError(404, "Knoten nicht gefunden");
  if (!rows[0].item) throw new HttpError(409, "Diese zwei Knoten sind schon verbunden.");
  return rows[0].item;
}

/** Löst eine Verbindung; die Knoten selbst bleiben. */
export async function deleteLink(viewer: Viewer, id: number): Promise<void> {
  const vis = (board: string) => visible(board, "$2::boolean", "$3::int");
  const res = await query(
    `WITH l AS (
       DELETE FROM node_links l USING nodes f, nodes t
        WHERE l.id = $1::int AND f.id = l.from_id AND t.id = l.to_id AND ${vis("f.board_id")} AND ${vis("t.board_id")}
       RETURNING f.board_id AS from_board, t.board_id AS to_board
     ),
     touch AS (UPDATE boards SET updated_at = now() WHERE id IN (SELECT from_board FROM l UNION SELECT to_board FROM l))
     SELECT 1 FROM l`,
    [id, viewer.role === "admin", viewer.id],
  );
  if (res.rowCount === 0) throw new HttpError(404, "Verbindung nicht gefunden");
}

// --- Tasks -------------------------------------------------------------------------------

export async function createTask(
  input: {
    boardId: number;
    nodeId: number | null;
    title: string;
    status: Status;
    position: number | null;
    description: string;
    dueDate: string | null;
    assigneeId: number | null;
  },
  userId: number,
): Promise<Task> {
  const { rows } = await query<{ item: Task }>(
    `WITH t AS (
       INSERT INTO tasks (board_id, node_id, title, description, status, position, due_date, updated_by, assignee_id, done_at)
       SELECT $1::int, $2::int, $3::text, $4::text, $5::text,
              coalesce($6::float8, (SELECT max(position) FROM tasks WHERE status = $5::text) + 1024, 1024),
              $7::date, $8::int, $9::int, CASE WHEN $5::text = 'erledigt' THEN now() END
        WHERE $2::int IS NULL OR EXISTS (SELECT 1 FROM nodes WHERE id = $2::int AND board_id = $1::int)
       RETURNING *
     ),
     -- Ab jetzt zählt der Task im Board, nicht mehr das Kästchen im Knoten.
     n AS (
       UPDATE nodes SET todo = NULL, todo_done_at = NULL FROM t WHERE nodes.id = t.node_id AND nodes.todo IS NOT NULL
     )
     SELECT ${TASK_JSON} AS item FROM t LEFT JOIN users u ON u.id = t.updated_by`,
    [
      input.boardId,
      input.nodeId,
      input.title,
      input.description,
      input.status,
      input.position,
      input.dueDate,
      userId,
      input.assigneeId,
    ],
  );
  if (!rows[0]) throw new HttpError(400, "Der Mindmap-Knoten gehört nicht zu diesem Board.");
  return rows[0].item;
}

export interface TaskPatch {
  title?: string;
  description?: string;
  status?: Status;
  position?: number;
  dueDate?: string | null;
  checklist?: ChecklistItem[];
  nodeId?: number | null;
  boardId?: number;
  assigneeId?: number | null;
}

/** Ergänzt, seit wann die Punkte abgehakt sind: Schon bisher abgehakte behalten ihren Zeitpunkt. */
async function withDoneAt(taskId: number, checklist: ChecklistItem[]): Promise<ChecklistItem[]> {
  const { rows } = await query<{ checklist: ChecklistItem[]; now: string }>(
    "SELECT checklist, to_json(now()) AS now FROM tasks WHERE id = $1",
    [taskId],
  );
  const before = new Map(rows[0]?.checklist.map((item) => [item.id, item]));
  return checklist.map((item) => {
    if (!item.done) return item;
    const old = before.get(item.id);
    return { ...item, doneAt: (old?.done ? old.doneAt : undefined) ?? rows[0]?.now };
  });
}

export async function updateTask(id: number, patch: TaskPatch, userId: number): Promise<Task> {
  const values: unknown[] = [id, userId];
  const sets: string[] = ["updated_at = now()", "updated_by = $2::int"];
  const add = (column: string, value: unknown, cast = "") => {
    values.push(value);
    sets.push(`${column} = $${values.length}${cast}`);
  };

  if (patch.title !== undefined) add("title", patch.title);
  if (patch.description !== undefined) add("description", patch.description);
  if (patch.status !== undefined) {
    add("status", patch.status);
    const now = patch.status === "erledigt" ? "CASE WHEN status = 'erledigt' THEN done_at ELSE now() END" : "NULL";
    sets.push(`done_at = ${now}`);
  }
  if (patch.position !== undefined) add("position", patch.position, "::float8");
  if (patch.dueDate !== undefined) add("due_date", patch.dueDate, "::date");
  if (patch.checklist !== undefined) add("checklist", JSON.stringify(await withDoneAt(id, patch.checklist)), "::jsonb");
  if (patch.assigneeId !== undefined) add("assignee_id", patch.assigneeId, "::int");

  // Nur Parameter übergeben, die im SQL vorkommen (sonst kann Postgres ihren Typ nicht bestimmen).
  let boardParam: string | null = null;
  if (patch.boardId !== undefined) {
    values.push(patch.boardId);
    boardParam = `$${values.length}::int`;
    sets.push(`board_id = ${boardParam}`);
  }

  let nodeCheck = "";
  if (patch.nodeId !== undefined) {
    add("node_id", patch.nodeId, "::int");
    if (patch.nodeId !== null) {
      nodeCheck = `AND EXISTS (SELECT 1 FROM nodes WHERE id = $${values.length}::int
                                AND board_id = ${boardParam ?? "tasks.board_id"})`;
    }
  } else if (boardParam) {
    // Board gewechselt: Verknüpfung mit einem Knoten des alten Boards lösen.
    sets.push(`node_id = CASE WHEN tasks.board_id = ${boardParam} THEN tasks.node_id ELSE NULL END`);
  }

  // Ein verknüpfter Knoten trägt den Namen seines Tasks: beim Umbenennen mitziehen (umgekehrt siehe updateNode). Und er
  // ist kein Knoten-Task mehr.
  const syncNode =
    patch.title === undefined && patch.nodeId == null
      ? ""
      : `,
     n AS (
       UPDATE nodes SET todo = NULL, todo_done_at = NULL${patch.title === undefined ? "" : ", title = t.title"} FROM t
        WHERE nodes.id = t.node_id
          AND (nodes.todo IS NOT NULL${patch.title === undefined ? "" : " OR nodes.title IS DISTINCT FROM t.title"})
       RETURNING nodes.board_id
     ),
     touch AS (UPDATE boards SET updated_at = now() WHERE id IN (SELECT board_id FROM n))`;

  const { rows } = await query<{ item: Task }>(
    `WITH t AS (
       UPDATE tasks SET ${sets.join(", ")}
        WHERE id = $1::int ${nodeCheck}
       RETURNING *
     )${syncNode}
     SELECT ${TASK_JSON} AS item FROM t LEFT JOIN users u ON u.id = t.updated_by`,
    values,
  );
  if (rows[0]) return rows[0].item;
  const exists = await query("SELECT 1 FROM tasks WHERE id = $1", [id]);
  if (exists.rowCount === 0) throw new HttpError(404, "Task nicht gefunden");
  throw new HttpError(400, "Der Mindmap-Knoten gehört nicht zum Board des Tasks.");
}

export async function deleteTask(id: number): Promise<void> {
  const res = await query("DELETE FROM tasks WHERE id = $1", [id]);
  if (res.rowCount === 0) throw new HttpError(404, "Task nicht gefunden");
}

// --- Benutzerverwaltung (Admin) ------------------------------------------------------------

export async function listUsers(): Promise<UserInfo[]> {
  const { rows } = await query<{ item: UserInfo }>(
    `SELECT json_build_object('id', u.id, 'username', u.username, 'displayName', u.display_name, 'role', u.role,
              'lastLoginAt', u.last_login_at, 'passwordChangedAt', u.password_changed_at,
              'recentLogins', coalesce((SELECT json_agg(l.created_at ORDER BY l.created_at DESC)
                                          FROM (SELECT created_at FROM logins WHERE user_id = u.id
                                                 ORDER BY created_at DESC LIMIT $1) l), '[]'::json)) AS item
       FROM users u ORDER BY u.id`,
    [LOGIN_HISTORY],
  );
  return rows.map((r) => r.item);
}
