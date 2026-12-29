import type { ChecklistItem, Task } from "./types";

// Ein Mindmap-Knoten kann als Punkt in der Checkliste des übergeordneten Tasks stehen. Zusammen gehören sie über den Text.

/** Steht der Knoten schon in der Checkliste des übergeordneten Tasks – und ist er abgehakt? */
export type ChecklistState = "add" | "open" | "done";

const normalize = (text: string) => text.trim().replace(/\s+/g, " ").toLocaleLowerCase("de-CH");

/** Checklistenpunkt mit diesem Text (Gross-/Kleinschreibung und Leerzeichen egal). */
export function findChecklistItem(task: Task, text: string): ChecklistItem | undefined {
  const wanted = normalize(text);
  return task.checklist.find((item) => normalize(item.text) === wanted);
}

export function checklistState(task: Task, text: string): ChecklistState {
  const item = findChecklistItem(task, text);
  return !item ? "add" : item.done ? "done" : "open";
}
