import { checklistState, findChecklistItem } from "./checklist";
import { plainDescription } from "./search";
import type { AppState, MindNode, Task } from "./types";

// Unterknoten eines Knotens als Text: Der Server gibt ihn Claude zum Zusammenfassen, der Browser merkt daran, dass ein
// früherer Text veraltet ist. Beide bauen ihn hier aus demselben Zustand.

export interface Outline {
  text: string;
  /** Anzahl Unterknoten, die noch offen bzw. schon erledigt sind. Erledigte fehlen im Text, ausser alle sind erledigt. */
  open: number;
  done: number;
}

interface Item {
  title: string;
  task: Task | null;
  done: boolean;
  children: Item[];
}

/** So viel einer Beschreibung reicht für einen Satz Zusammenfassung. */
const DESCRIPTION_LENGTH = 2000;

function description(task: Task | null) {
  const text = task ? plainDescription(task.description).replace(/\s+/g, " ").trim() : "";
  if (!text) return [];
  return [`Beschreibung: ${text.length > DESCRIPTION_LENGTH ? `${text.slice(0, DESCRIPTION_LENGTH)} …` : text}`];
}

/** Offene Checklistenpunkte, die nicht ohnehin als Unterknoten dastehen. */
function checklist({ task, children }: Item) {
  if (!task) return [];
  const nodes = new Set(children.map((child) => findChecklistItem(task, child.title)));
  const open = task.checklist.filter((item) => !item.done && item.text.trim() && !nodes.has(item));
  return open.length > 0 ? [`Checkliste, noch offen: ${open.map((item) => item.text.trim()).join("; ")}`] : [];
}

/**
 * Erledigt ist ein Knoten mit seinem Task oder mit dem Häkchen in der Checkliste des übergeordneten Tasks. Hat er beides
 * nicht, gilt für ihn, was für den Knoten darüber gilt.
 */
function isDone(title: string, task: Task | null, parentTask: Task | null, parentDone: boolean) {
  const check = parentTask ? checklistState(parentTask, title) : "add";
  if (task?.status === "erledigt" || check === "done") return true;
  return task || check === "open" ? false : parentDone;
}

const count = (items: Item[], done: boolean): number =>
  items.reduce((sum, item) => sum + (item.done === done ? 1 : 0) + count(item.children, done), 0);

export function outlineOf(state: Pick<AppState, "boards" | "nodes" | "tasks">, nodeId: number): Outline | null {
  const byId = new Map(state.nodes.map((n) => [n.id, n]));
  const top = byId.get(nodeId);
  if (!top) return null;
  const taskByNode = new Map(state.tasks.map((t) => [t.nodeId, t]));
  const taskOf = (node: MindNode) => taskByNode.get(node.id) ?? null;

  const path: MindNode[] = [];
  for (let n = byId.get(top.parentId ?? 0); n && n !== top && !path.includes(n); n = byId.get(n.parentId ?? 0)) path.unshift(n);
  const board = state.boards.find((b) => b.id === top.boardId);

  const children = new Map<number | null, MindNode[]>();
  for (const n of [...state.nodes].sort((a, b) => a.position - b.position || a.id - b.id)) {
    children.set(n.parentId, [...(children.get(n.parentId) ?? []), n]);
  }
  const seen = new Set([top.id]);
  const collect = (parentId: number, parentTask: Task | null, parentDone: boolean): Item[] =>
    (children.get(parentId) ?? []).flatMap((node) => {
      if (seen.has(node.id)) return [];
      seen.add(node.id);
      const task = taskOf(node);
      const done = isDone(node.title, task, parentTask, parentDone);
      return { title: node.title, task, done, children: collect(node.id, task ?? parentTask, done) };
    });
  const items = collect(top.id, [...path, top].map(taskOf).findLast(Boolean) ?? null, false);

  const open = count(items, false);
  const wanted = (item: Item): boolean => open === 0 || !item.done || item.children.some(wanted);
  const write = (list: Item[], indent = ""): string[] =>
    list.filter(wanted).flatMap((item) => {
      const heading = item.done && open > 0;
      return [
        `${indent}- ${item.title}${heading ? " (erledigt)" : ""}`,
        ...(heading ? [] : [...description(item.task), ...checklist(item)]).map((line) => `${indent}  ${line}`),
        ...write(item.children, `${indent}  `),
      ];
    });

  return {
    text: [
      `Knoten: ${top.title}`,
      `Liegt unter: ${[board?.title ?? "", ...path.map((n) => n.title)].join(" › ")}`,
      ...description(taskOf(top)),
      "",
      "Unterknoten:",
      ...write(items),
    ].join("\n"),
    open,
    done: count(items, true),
  };
}
