// Gemeinsame Typen und Konstanten für Server und Client.

export const STATUSES = ["ideen", "todo", "arbeit", "erledigt"] as const;
export type Status = (typeof STATUSES)[number];

export const STATUS_META: Record<Status, { label: string; color: string }> = {
  ideen: { label: "Ideen", color: "#FBBF24" },
  todo: { label: "Todo", color: "#60A5FA" },
  arbeit: { label: "In Arbeit", color: "#A78BFA" },
  erledigt: { label: "Erledigt", color: "#34D399" },
};

/** Höchstlänge des Board-Kürzels. */
export const BOARD_LETTER_MAX = 8;

/** Höchstlänge einer Task-Beschreibung, samt Formatierungs-Markierungen (siehe lib/richtext.ts). */
export const DESCRIPTION_MAX = 10000;

export const BOARD_COLORS = [
  "#C084FC",
  "#22D3EE",
  "#A3E635",
  "#FB923C",
  "#F472B6",
  "#FBBF24",
  "#60A5FA",
  "#34D399",
] as const;

export interface Board {
  id: number;
  title: string;
  letter: string;
  color: string;
  position: number;
  updatedAt: string;
  /** Wer das Board angelegt hat (users.id); null bei Boards aus der Zeit vor den Berechtigungen. */
  createdBy: number | null;
  /** Wer das Board sieht. Admins sehen unabhängig davon alle Boards. */
  memberIds: number[];
}

/** Stand eines Knoten-Tasks: Er lässt sich direkt in der Mindmap abhaken und steht nicht im Board. */
export type NodeTodo = "open" | "done";

/** Knoten einer Mindmap. parentId = null heisst: hängt direkt am Board (Wurzel). */
export interface MindNode {
  id: number;
  boardId: number;
  parentId: number | null;
  title: string;
  position: number;
  /** Seit wann er unter diesem Elternknoten hängt (null: eben erst, der Server hat noch nicht geantwortet). */
  addedAt: string | null;
  /** Knoten-Task (null: keiner). Hat der Knoten einen Task im Board, gilt nur dieser. */
  todo: NodeTodo | null;
  /** Seit wann der Knoten-Task abgehakt ist. Setzt der Server. */
  todoDoneAt: string | null;
}

/** Neue Stelle eines Knotens in seiner Mindmap. Ohne parentId bleibt er unter dem bisherigen Elternknoten. */
export interface NodeMove {
  id: number;
  parentId?: number | null;
  position: number;
}

/**
 * Einer von mehreren Knoten, die zusammen angelegt werden (Kopien). `under` ist die Stelle seines Elternknotens in
 * derselben Liste, null bei den obersten.
 */
export interface NewNode {
  under: number | null;
  title: string;
  position: number;
}

/**
 * Verbindung zweier Knoten: Unter `fromId` steht `toId` als Spiegelknoten. Die beiden dürfen zu verschiedenen Boards
 * gehören. Jedes Paar gibt es höchstens einmal, egal in welcher Richtung.
 */
export interface NodeLink {
  id: number;
  fromId: number;
  toId: number;
}

export interface ChecklistItem {
  id: string;
  text: string;
  done: boolean;
  /** Seit wann er abgehakt ist. Setzt der Server. */
  doneAt?: string;
}

export interface Task {
  id: number;
  boardId: number;
  nodeId: number | null;
  title: string;
  description: string;
  status: Status;
  position: number;
  dueDate: string | null;
  checklist: ChecklistItem[];
  /** Seit wann er erledigt ist. Setzt der Server (null: offen, oder er hat noch nicht geantwortet). */
  doneAt: string | null;
  updatedAt: string;
  updatedBy: string | null;
  /** Zuständige Person (users.id) oder null = nicht zugewiesen. */
  assigneeId: number | null;
}

/** Registrierter Benutzer, wie ihn alle Angemeldeten sehen (für die Zuständigkeit). */
export interface UserRef {
  id: number;
  displayName: string;
  role: Role;
}

export interface AppState {
  boards: Board[];
  nodes: MindNode[];
  links: NodeLink[];
  tasks: Task[];
  users: UserRef[];
}

export type Role = "admin" | "user";

export interface SessionUser {
  id: number;
  username: string;
  displayName: string;
  role: Role;
}

/** Benutzer in der Admin-Verwaltung. */
export interface UserInfo {
  id: number;
  username: string;
  displayName: string;
  role: Role;
  lastLoginAt: string | null;
  passwordChangedAt: string | null;
  /** Zeitpunkte der letzten Logins, neuester zuerst (höchstens LOGIN_HISTORY). */
  recentLogins: string[];
}

/** So viele Logins pro Benutzer bleiben im Verlauf (Admin-Ansicht «Letzte Logins»). */
export const LOGIN_HISTORY = 10;

/** Benutzername: 2–32 Zeichen, Kleinbuchstaben a–z, Ziffern, Punkt, Bindestrich, Unterstrich. */
export const USERNAME_PATTERN = /^[a-z0-9][a-z0-9._-]{1,31}$/;

/** Wer festlegen darf, welche Benutzer ein Board sehen: Admins und die Person, die es angelegt hat. */
export function canManageBoard(user: { id: number; role: Role }, board: Pick<Board, "createdBy">) {
  return user.role === "admin" || board.createdBy === user.id;
}

export function isStatus(value: unknown): value is Status {
  return typeof value === "string" && (STATUSES as readonly string[]).includes(value);
}
