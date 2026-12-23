import { listPrefixLength, parseInline } from "./richtext";
import type { Task } from "./types";

/** Vergleichsform eines Texts: klein, ohne Akzente und Umlaut-Punkte, ß als ss, Leerraum zusammengefasst. */
export function searchKey(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLocaleLowerCase("de-CH")
    .replace(/ß/g, "ss")
    .replace(/\s+/g, " ")
    .trim();
}

/** Die Wörter einer Suche in Vergleichsform. Leere Suche = keine Wörter. */
export function queryWords(query: string): string[] {
  return searchKey(query).split(" ").filter(Boolean);
}

/** Trifft zu, wenn jedes Wort irgendwo im Text vorkommt (Reihenfolge egal). */
export function matchesWords(key: string, words: readonly string[]): boolean {
  return words.every((w) => key.includes(w));
}

/** Beschreibung ohne Formatierungszeichen und Listenanfänge. */
export function plainDescription(text: string): string {
  return text
    .split("\n")
    .map((line) => {
      const body = line.slice(listPrefixLength(line));
      return parseInline(body)
        .map((r) => r.text)
        .join("");
    })
    .join(" ");
}

/** Alles, worin die Task-Suche sucht: Titel, Beschreibung, Checkliste und zuständige Person. */
export function taskSearchKey(task: Task, assignee?: string | null): string {
  return searchKey(
    [task.title, plainDescription(task.description), ...task.checklist.map((c) => c.text), assignee ?? ""].join(" "),
  );
}
