import { query, transaction } from "./db";
import { HttpError } from "./http";
import {
  LOGIN_HISTORY,
  type AppState,
  type Board,
  type ChecklistItem,
  type MindNode,
  type Status,
  type Task,
  type UserInfo,
} from "./types";

// Alle Leseabfragen liefern direkt JSON im Format der Client-Typen (eine Datenbank-Runde pro Abfrage).

const BOARD_JSON = `json_build_object(
  'id', b.id, 'title', b.title, 'letter', b.letter, 'color', b.color, 'position', b.position,
  'updatedAt', greatest(b.updated_at, (SELECT max(x.updated_at) FROM tasks x WHERE x.board_id = b.id)))`;

const NODE_JSON = `json_build_object(
  'id', n.id, 'boardId', n.board_id, 'parentId', n.parent_id, 'title', n.title, 'position', n.position)`;

const TASK_JSON = `json_build_object(
  'id', t.id, 'boardId', t.board_id, 'nodeId', t.node_id, 'title', t.title, 'description', t.description,
  'status', t.status, 'position', t.position, 'dueDate', t.due_date, 'checklist', t.checklist,
  'updatedAt', t.updated_at, 'updatedBy', u.display_name, 'assigneeId', t.assignee_id)`;

/** Alle registrierten Benutzer, nur ID und Anzeigename (Auswahl «Zuständig»). */
const USER_REF_JSON = `json_build_object('id', r.id, 'displayName', r.display_name)`;

export async function loadState(): Promise<AppState> {
  const { rows } = await query<{ state: AppState }>(`
    SELECT json_build_object(
      'boards', coalesce((SELECT json_agg(${BOARD_JSON} ORDER BY b.position, b.id) FROM boards b), '[]'::json),
      'nodes', coalesce((SELECT json_agg(${NODE_JSON} ORDER BY n.position, n.id) FROM nodes n), '[]'::json),
      'tasks', coalesce((SELECT json_agg(${TASK_JSON} ORDER BY t.position, t.id)
                           FROM tasks t LEFT JOIN users u ON u.id = t.updated_by), '[]'::json),
      'users', coalesce((SELECT json_agg(${USER_REF_JSON} ORDER BY lower(r.display_name), r.id) FROM users r), '[]'::json)
    ) AS state`);
  return rows[0].state;
}

// --- Boards ------------------------------------------------------------------------------

export async function createBoard(input: { title: string; letter: string; color: string }): Promise<Board> {
  const { rows } = await query<{ item: Board }>(
    `WITH b AS (
       INSERT INTO boards (title, letter, color, position)
       VALUES ($1, $2, $3, coalesce((SELECT max(position) FROM boards), 0) + 1)
       RETURNING *
     )
     SELECT ${BOARD_JSON} AS item FROM b`,
    [input.title, input.letter, input.color],
  );
  return rows[0].item;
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

export async function updateNode(
  id: number,
  patch: Partial<{ title: string; parentId: number | null; position: number }>,
  userId: number,
): Promise<void> {
  const current = await query<{ board_id: number; parent_board: number | null; cyclic: boolean }>(
    `WITH RECURSIVE sub AS (
       SELECT id FROM nodes WHERE id = $1::int
       UNION ALL
       SELECT c.id FROM nodes c JOIN sub ON c.parent_id = sub.id
     )
     SELECT n.board_id,
            (SELECT p.board_id FROM nodes p WHERE p.id = $2::int) AS parent_board,
            EXISTS (SELECT 1 FROM sub WHERE sub.id = $2::int) AS cyclic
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
    if (patch.position === undefined) {
      values.push(patch.parentId);
      sets.push(
        `position = coalesce((SELECT max(s.position) FROM nodes s WHERE s.board_id = nodes.board_id
                               AND s.parent_id IS NOT DISTINCT FROM $${values.length}::int AND s.id <> nodes.id), 0) + 1`,
      );
    }
  }
  if (patch.position !== undefined) add("position", patch.position);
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
       INSERT INTO tasks (board_id, node_id, title, description, status, position, due_date, updated_by, assignee_id)
       SELECT $1::int, $2::int, $3::text, $4::text, $5::text,
              coalesce($6::float8, (SELECT max(position) FROM tasks WHERE status = $5::text) + 1024, 1024),
              $7::date, $8::int, $9::int
        WHERE $2::int IS NULL OR EXISTS (SELECT 1 FROM nodes WHERE id = $2::int AND board_id = $1::int)
       RETURNING *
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

export async function updateTask(id: number, patch: TaskPatch, userId: number): Promise<Task> {
  const values: unknown[] = [id, userId];
  const sets: string[] = ["updated_at = now()", "updated_by = $2::int"];
  const add = (column: string, value: unknown, cast = "") => {
    values.push(value);
    sets.push(`${column} = $${values.length}${cast}`);
  };

  if (patch.title !== undefined) add("title", patch.title);
  if (patch.description !== undefined) add("description", patch.description);
  if (patch.status !== undefined) add("status", patch.status);
  if (patch.position !== undefined) add("position", patch.position, "::float8");
  if (patch.dueDate !== undefined) add("due_date", patch.dueDate, "::date");
  if (patch.checklist !== undefined) add("checklist", JSON.stringify(patch.checklist), "::jsonb");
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

  const { rows } = await query<{ item: Task }>(
    `WITH t AS (
       UPDATE tasks SET ${sets.join(", ")}
        WHERE id = $1::int ${nodeCheck}
       RETURNING *
     )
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
