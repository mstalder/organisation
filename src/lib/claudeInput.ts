import { findChecklistItem } from "./checklist";
import { parseLines } from "./richtext";
import type { AppState, ChecklistItem, MindNode, Task } from "./types";

// «Claude-Input»: die Unterknoten eines Knotens als Auftrag für Claude, zum Kopieren. Den Text setzt der Browser
// zusammen; die App schickt nichts an Claude.

export interface ClaudeInput {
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

/** Beschreibung ohne Farbe und Auszeichnung. Listen bleiben Listen, Leerzeilen fallen weg. */
function descriptionLines(text: string): string[] {
  return parseLines(text).flatMap(({ kind, n, runs }) => {
    const body = runs.map((run) => run.text).join("").trimEnd();
    return body.trim() ? [{ p: "", ul: "- ", ol: `${n}. `, cont: "  " }[kind] + body] : [];
  });
}

const count = (items: Item[], done: boolean): number =>
  items.reduce((sum, item) => sum + (item.done === done ? 1 : 0) + count(item.children, done), 0);

/** null: Es gibt keine Unterknoten. */
export function claudeInputOf({ nodes, tasks }: Pick<AppState, "nodes" | "tasks">, nodeId: number): ClaudeInput | null {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const taskByNode = new Map(tasks.map((t) => [t.nodeId, t]));
  const children = new Map<number | null, MindNode[]>();
  for (const n of [...nodes].sort((a, b) => a.position - b.position || a.id - b.id)) {
    children.set(n.parentId, [...(children.get(n.parentId) ?? []), n]);
  }

  // Task des Knotens oder des nächsten darüber: In dessen Checkliste können die Unterknoten stehen.
  const top = byId.get(nodeId);
  const seen = new Set<number>();
  let topTask: Task | null = null;
  for (let n = top; n && !topTask && !seen.has(n.id); n = byId.get(n.parentId ?? 0)) {
    seen.add(n.id);
    topTask = taskByNode.get(n.id) ?? null;
  }

  /** Checklistenpunkte, die auch als Knoten dastehen. Sie kommen kein zweites Mal. */
  const listed = new Set<ChecklistItem>();
  const collect = (parentId: number, parentTask: Task | null, parentDone: boolean): Item[] =>
    (children.get(parentId) ?? []).flatMap((node) => {
      if (seen.has(node.id)) return [];
      seen.add(node.id);
      const task = taskByNode.get(node.id) ?? null;
      const check = parentTask ? findChecklistItem(parentTask, node.title) : undefined;
      if (check) listed.add(check);
      // Erledigt ist ein Knoten mit seinem Task oder mit dem Häkchen in der Checkliste des übergeordneten Tasks. Hat er
      // beides nicht, gilt für ihn, was für den Knoten darüber gilt.
      const done = task?.status === "erledigt" || (check ? check.done : !task && parentDone);
      return { title: node.title, task, done, children: collect(node.id, task ?? parentTask, done) };
    });
  const items = collect(nodeId, topTask, false);
  if (!top || items.length === 0) return null;

  const open = count(items, false);
  const wanted = (item: Item): boolean => open === 0 || !item.done || item.children.some(wanted);
  const details = (task: Task) => [
    ...descriptionLines(task.description),
    ...task.checklist.filter((c) => !c.done && c.text.trim() && !listed.has(c)).map((c) => `- ${c.text.trim()}`),
  ];
  const write = (list: Item[], numbered: boolean): string[] =>
    list.filter(wanted).flatMap((item, i) => {
      const mark = numbered ? `${i + 1}. ` : "- ";
      const onlyHeading = item.done && open > 0;
      return [
        `${mark}${item.title}${onlyHeading ? " (erledigt), noch offen:" : ""}`,
        ...[...(item.task && !onlyHeading ? details(item.task) : []), ...write(item.children, false)].map(
          (line) => " ".repeat(mark.length) + line,
        ),
      ];
    });

  return {
    text: [
      `Bitte korrigiere bei «${top.title}» ${items.filter(wanted).length === 1 ? "diesen Punkt" : "diese Punkte"}:`,
      ...write(items, true),
      "",
      "Ändere sonst nichts und sag am Schluss kurz, was du angepasst hast.",
    ].join("\n"),
    open,
    done: count(items, true),
  };
}
