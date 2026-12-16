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
}

/** Knoten einer Mindmap. parentId = null heisst: hängt direkt am Board (Wurzel). */
export interface MindNode {
  id: number;
  boardId: number;
  parentId: number | null;
  title: string;
  position: number;
}

export interface ChecklistItem {
  id: string;
  text: string;
  done: boolean;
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
  updatedAt: string;
  updatedBy: string | null;
  /** Zuständige Person (users.id) oder null = nicht zugewiesen. */
  assigneeId: number | null;
}

/** Registrierter Benutzer, wie ihn alle Angemeldeten sehen (für die Zuständigkeit). */
export interface UserRef {
  id: number;
  displayName: string;
}

export interface AppState {
  boards: Board[];
  nodes: MindNode[];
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

export const MIN_PASSWORD_LENGTH = 8;

/** So viele Logins pro Benutzer bleiben im Verlauf (Admin-Ansicht «Letzte Logins»). */
export const LOGIN_HISTORY = 10;

/** Benutzername: 2–32 Zeichen, Kleinbuchstaben a–z, Ziffern, Punkt, Bindestrich, Unterstrich. */
export const USERNAME_PATTERN = /^[a-z0-9][a-z0-9._-]{1,31}$/;

export function isStatus(value: unknown): value is Status {
  return typeof value === "string" && (STATUSES as readonly string[]).includes(value);
}
