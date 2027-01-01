import { clip } from "../client";
import type { Branch } from "./tree";

// Macht aus einer kopierten Liste (Text aus einem Chat, aus Notizen, Word usw.) neue Mindmap-Knoten.

/** So lang darf der Titel eines Knotens sein (wie in der API). */
export const TITLE_MAX = 160;

const BULLET = /^(?:[-–—*+]\s+|[•◦‣▪▫●○■□∙·]\s*|[o§]\t\s*)/;
const NUMBER = /^(\d{1,3})[.)]\s+/;
const CHECKBOX = /^(?:\[[ xX]?\]\s+|[☐☑☒]\s*)/;
/** Leere Punkte und Trennlinien. */
const NO_TEXT = /^[-–—*+_=•◦‣▪▫●○■□∙·\s]*$/;

interface Line {
  indent: number;
  /** Mit Aufzählungszeichen oder Nummer. */
  marked: boolean;
  title: string;
}

function readLines(text: string): Line[] {
  const raw = text
    .replace(/\u200b/g, "")
    .split(/\r\n?|\n/)
    .filter((line) => !NO_TEXT.test(line));
  // «1. August» allein ist keine Nummerierung: Dafür braucht es mindestens 1 und 2.
  const numbers = new Set(raw.map((line) => Number(NUMBER.exec(line.trim())?.[1])));
  const numbered = numbers.has(1) && numbers.has(2);
  return raw.flatMap((line) => {
    const start = line.trimStart();
    const indent = line.slice(0, line.length - start.length).replace(/\t/g, "    ").length;
    const body = start.replace(BULLET, "");
    const item = body === start && numbered ? start.replace(NUMBER, "") : body;
    const title = item.replace(CHECKBOX, "").replace(/\s+/g, " ").trim();
    return title ? [{ indent, marked: item !== start, title }] : [];
  });
}

/**
 * Jede Zeile wird ein Knoten, ohne Aufzählungszeichen, Nummer oder Kästchen. Eingerückte Zeilen hängen unter der Zeile
 * darüber, Punkte unter ihrer Überschrift. Zu lange Titel werden gekürzt.
 */
export function listToBranches(text: string): { branches: Branch[]; shortened: number } {
  const lines = readLines(text);
  // Beim Markieren fehlt oft das Zeichen des ersten Punkts. Er ist dann keine Überschrift, sondern ein Punkt wie die anderen.
  const [first, second] = lines;
  if (second && !first.marked && !first.title.endsWith(":") && lines.slice(1).every((line) => line.marked)) {
    first.marked = true;
    first.indent = second.indent;
  }
  const above: { line: Line; index: number }[] = [];
  const branches = lines.map((line, index): Branch => {
    while (above.length > 0) {
      const last = above[above.length - 1].line;
      if (last.indent < line.indent || (last.indent === line.indent && !last.marked && line.marked)) break;
      above.pop();
    }
    const under = above.at(-1)?.index ?? null;
    above.push({ line, index });
    return { under, title: clip(line.title, TITLE_MAX) };
  });
  return { branches, shortened: lines.filter((line) => line.title.length > TITLE_MAX).length };
}
