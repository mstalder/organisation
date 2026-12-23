// Formatierte Beschreibungen: gespeichert wird weiterhin Text, mit wenigen lesbaren Markierungen
//
//   **fett**   *kursiv*   __unterstrichen__   {rot:farbig}
//
// - Markierungen gelten nur innerhalb einer Zeile.
// - Ein «\» vor \ * _ { } macht das Zeichen zu normalem Text; beim Speichern wird jedes dieser Zeichen so geschützt.
// - Öffnende Markierungen stehen direkt vor Text, schliessende direkt danach (wie in Markdown). Ein «*» ohne
//   Gegenstück bleibt ein Sternchen, damit ältere Beschreibungen unverändert aussehen.
// - Listen sind Zeilen mit «- » (Aufzählung) oder «1. » (nummeriert), eingerückte Folgezeilen gehören zum Punkt
//   davor. Links erkennt die Anzeige am Text.
// Dieses Modul baut kein HTML: Anzeige und Editor machen aus den Abschnitten (Runs) selbst Elemente.

export const TEXT_COLORS = [
  { key: "rot", label: "Rot", hex: "#f87171" },
  { key: "orange", label: "Orange", hex: "#fb923c" },
  { key: "gelb", label: "Gelb", hex: "#facc15" },
  { key: "gruen", label: "Grün", hex: "#34d399" },
  { key: "blau", label: "Blau", hex: "#60a5fa" },
  { key: "violett", label: "Violett", hex: "#c4b5fd" },
] as const;

export type TextColor = (typeof TEXT_COLORS)[number]["key"];

export const COLOR_HEX: Record<TextColor, string> = Object.fromEntries(TEXT_COLORS.map((c) => [c.key, c.hex])) as Record<
  TextColor,
  string
>;

export interface RunStyle {
  b: boolean;
  i: boolean;
  u: boolean;
  color: TextColor | null;
}

/** Ein Stück Text mit durchgehend gleicher Formatierung. */
export interface Run extends RunStyle {
  text: string;
}

export const PLAIN: RunStyle = { b: false, i: false, u: false, color: null };

export const BULLET = /^\s*[-*•–]\s+(.*)$/;
export const NUMBERED = /^\s*(\d{1,3})[.)]\s+(.*)$/;
const LIST_PREFIX = /^\s*(?:[-*•–]|\d{1,3}[.)])\s+/;

/** Länge eines Listenanfangs («- », «2. ») am Zeilenanfang, sonst 0. Er bleibt immer unformatiert. */
export function listPrefixLength(line: string): number {
  return LIST_PREFIX.exec(line)?.[0].length ?? 0;
}

function sameStyle(a: RunStyle, b: RunStyle) {
  return a.b === b.b && a.i === b.i && a.u === b.u && a.color === b.color;
}

// ---------- Farben ----------

function toRgb(value: string): string | null {
  const v = value.trim().toLowerCase();
  let m = /^#([0-9a-f]{3})$/.exec(v);
  if (m) return [...m[1]].map((c) => parseInt(c + c, 16)).join(",");
  m = /^#([0-9a-f]{6})$/.exec(v);
  if (m) return [0, 2, 4].map((i) => parseInt(m![1].slice(i, i + 2), 16)).join(",");
  m = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/.exec(v);
  if (m) return [m[1], m[2], m[3]].map(Number).join(",");
  return null;
}

const COLOR_BY_RGB = new Map(TEXT_COLORS.map((c) => [toRgb(c.hex), c.key]));

/** Ordnet eine CSS-Farbe (#rgb, #rrggbb, rgb()) einer Farbe der Auswahl zu; alles andere gilt als Standardfarbe. */
export function colorKeyOf(value: string | null | undefined): TextColor | null {
  if (!value) return null;
  return COLOR_BY_RGB.get(toRgb(value)) ?? null;
}

// ---------- Lesen: Zeile → Runs ----------

const ESCAPABLE = new Set(["\\", "*", "_", "{", "}"]);
const COLOR_OPEN = new RegExp(`^\\{(${TEXT_COLORS.map((c) => c.key).join("|")}):`);

type Mark = {
  kind: "mark";
  type: "b" | "i" | "u" | "c";
  raw: string;
  canOpen: boolean;
  canClose: boolean;
  color?: TextColor;
  valid?: boolean;
};
type Token = { kind: "text"; text: string } | Mark;

const isSpace = (ch: string | undefined) => ch === undefined || /\s/.test(ch);

function tokenize(line: string): Token[] {
  const tokens: Token[] = [];
  let buf = "";
  const flush = () => {
    if (buf) tokens.push({ kind: "text", text: buf });
    buf = "";
  };
  let i = 0;
  while (i < line.length) {
    const ch = line[i];
    if (ch === "\\" && ESCAPABLE.has(line[i + 1])) {
      buf += line[i + 1];
      i += 2;
    } else if (ch === "*" || ch === "_") {
      let end = i;
      while (line[end] === ch) end++;
      const n = end - i;
      const canOpen = !isSpace(line[end]);
      const canClose = !isSpace(line[i - 1]);
      flush();
      const type = ch === "*" ? "b" : "u";
      for (let k = 0; k < Math.floor(n / 2); k++) tokens.push({ kind: "mark", type, raw: ch + ch, canOpen, canClose });
      if (n % 2 === 1) {
        if (ch === "*") tokens.push({ kind: "mark", type: "i", raw: "*", canOpen, canClose });
        else buf += "_"; // ein einzelnes «_» ist nie eine Markierung
      }
      i = end;
    } else if (ch === "{" && COLOR_OPEN.test(line.slice(i))) {
      const m = COLOR_OPEN.exec(line.slice(i))!;
      flush();
      tokens.push({
        kind: "mark",
        type: "c",
        raw: m[0],
        canOpen: !isSpace(line[i + m[0].length]),
        canClose: false,
        color: m[1] as TextColor,
      });
      i += m[0].length;
    } else if (ch === "}") {
      flush();
      tokens.push({ kind: "mark", type: "c", raw: "}", canOpen: false, canClose: !isSpace(line[i - 1]) });
      i++;
    } else {
      buf += ch;
      i++;
    }
  }
  flush();
  return tokens;
}

/** Markiert die Markierungen, die ein Gegenstück haben; der Rest wird wieder normaler Text. */
function pair(tokens: Token[]) {
  const open: Partial<Record<Mark["type"], Mark>> = {};
  for (const t of tokens) {
    if (t.kind !== "mark") continue;
    const current = open[t.type];
    if (current) {
      if (t.canClose) {
        current.valid = t.valid = true;
        open[t.type] = undefined;
      }
    } else if (t.canOpen) {
      open[t.type] = t;
    }
  }
}

/** Zerlegt eine Zeile (ohne Zeilenumbruch) in formatierte Abschnitte. */
export function parseInline(line: string): Run[] {
  const tokens = tokenize(line);
  pair(tokens);
  const style: RunStyle = { ...PLAIN };
  const runs: Run[] = [];
  const push = (text: string) => {
    if (!text) return;
    const last = runs[runs.length - 1];
    if (last && sameStyle(last, style)) last.text += text;
    else runs.push({ ...style, text });
  };
  for (const t of tokens) {
    if (t.kind === "text") push(t.text);
    else if (!t.valid) push(t.raw);
    else if (t.type === "c") style.color = t.color ?? null;
    else style[t.type] = !style[t.type];
  }
  return runs;
}

// ---------- Schreiben: Runs → Zeile ----------

const escapeText = (text: string) => text.replace(/[\\*_{}]/g, "\\$&");

function closers(from: RunStyle, to: RunStyle) {
  let s = "";
  if (from.u && !to.u) s += "__";
  if (from.i && !to.i) s += "*";
  if (from.b && !to.b) s += "**";
  if (from.color && from.color !== to.color) s += "}";
  return s;
}

function openers(from: RunStyle, to: RunStyle) {
  let s = "";
  if (to.color && to.color !== from.color) s += `{${to.color}:`;
  if (to.b && !from.b) s += "**";
  if (to.i && !from.i) s += "*";
  if (to.u && !from.u) s += "__";
  return s;
}

/**
 * Schreibt eine Zeile mit Markierungen. Markierungen werden nur dort gesetzt, wo sich die Formatierung ändert,
 * und immer direkt an den Text (Leerzeichen bleiben aussen), damit parseInline genau das Gleiche zurückliest.
 */
export function serializeLine(input: Run[]): string {
  const plain = input.map((r) => r.text).join("");
  const prefix = listPrefixLength(plain);

  // Listenanfang abschneiden, reine Leerzeichen-Stücke dem Stil davor zuschlagen, gleiche Stile zusammenlegen.
  const parts: Run[] = [];
  let skip = prefix;
  for (const run of input) {
    const cut = Math.min(skip, run.text.length);
    const text = run.text.slice(cut);
    skip -= cut;
    if (!text) continue;
    const last = parts[parts.length - 1];
    const style: RunStyle = text.trim() ? run : (last ?? PLAIN);
    if (last && sameStyle(last, style)) last.text += text;
    else parts.push({ b: style.b, i: style.i, u: style.u, color: style.color, text });
  }

  let out = plain.slice(0, prefix);
  let cur: RunStyle = PLAIN;
  let pendingSpace = "";
  for (const part of parts) {
    const [, lead, core, trail] = /^(\s*)([\s\S]*?)(\s*)$/.exec(part.text)!;
    if (!core) {
      pendingSpace += part.text;
      continue;
    }
    out += closers(cur, part) + pendingSpace + lead + openers(cur, part) + escapeText(core);
    cur = part;
    pendingSpace = trail;
  }
  return out + closers(cur, PLAIN) + pendingSpace;
}

// ---------- Ganze Beschreibung: Absätze und Listen ----------

export type Block =
  | { kind: "p"; text: string }
  | { kind: "ul"; items: string[] }
  | { kind: "ol"; start: number; items: string[] };

/** Gliedert den Text für die Anzeige in Absätze und Listen (Inhalt noch mit Markierungen). */
export function parseBlocks(text: string): Block[] {
  const blocks: Block[] = [];
  let open: Block | null = null; // Block, an den die nächste Zeile anschliesst
  for (const raw of text.replace(/\r\n?/g, "\n").split("\n")) {
    const line = raw.trimEnd();
    if (!line.trim()) {
      open = null; // Leerzeile beendet Absatz bzw. Liste
      continue;
    }
    const bullet = BULLET.exec(line);
    const numbered = bullet ? null : NUMBERED.exec(line);
    if (bullet) {
      if (open?.kind === "ul") open.items.push(bullet[1]);
      else blocks.push((open = { kind: "ul", items: [bullet[1]] }));
    } else if (numbered) {
      if (open?.kind === "ol") open.items.push(numbered[2]);
      else blocks.push((open = { kind: "ol", start: Number(numbered[1]), items: [numbered[2]] }));
    } else if (open && open.kind !== "p" && /^\s/.test(raw)) {
      // Eingerückte Folgezeile gehört zum letzten Listenpunkt.
      open.items[open.items.length - 1] += `\n${line.trim()}`;
    } else if (open?.kind === "p") {
      open.text += `\n${line}`;
    } else {
      blocks.push((open = { kind: "p", text: line }));
    }
  }
  return blocks;
}

/**
 * Eine Zeile im Editor: Absatz, Listenpunkt einer Aufzählung (ul) oder nummerierten Liste (ol, mit Nummer) oder
 * Folgezeile des Listenpunkts davor (cont).
 */
export interface Line {
  kind: "p" | "ul" | "ol" | "cont";
  n?: number;
  runs: Run[];
}

/** Zerlegt den gespeicherten Text Zeile für Zeile für den Editor; Listen gruppiert er wie parseBlocks. */
export function parseLines(text: string): Line[] {
  const lines: Line[] = [];
  let list: "ul" | "ol" | null = null;
  let n = 0;
  for (const raw of text.replace(/\r\n?/g, "\n").split("\n")) {
    const line = raw.trimEnd();
    const bullet = BULLET.exec(line);
    const numbered = bullet ? null : NUMBERED.exec(line);
    if (bullet) {
      lines.push({ kind: "ul", runs: parseInline(bullet[1]) });
      list = "ul";
    } else if (numbered) {
      n = list === "ol" ? n + 1 : Number(numbered[1]);
      lines.push({ kind: "ol", n, runs: parseInline(numbered[2]) });
      list = "ol";
    } else if (list && line.trim() && /^\s/.test(raw)) {
      lines.push({ kind: "cont", runs: parseInline(line.trim()) });
    } else {
      list = null;
      const prefix = listPrefixLength(raw);
      const runs = parseInline(raw.slice(prefix));
      if (prefix) runs.unshift({ ...PLAIN, text: raw.slice(0, prefix) });
      lines.push({ kind: "p", runs });
    }
  }
  return lines;
}

/**
 * Schreibt die Zeilen des Editors als Text: Listenpunkte mit «- » bzw. fortlaufender Nummer, Folgezeilen
 * eingerückt. Leere Listenpunkte fallen weg, ebenso Leerraum am Ende.
 */
export function serializeLines(lines: Line[]): string {
  const out: string[] = [];
  let list: "ul" | "ol" | null = null; // Liste, zu der die zuletzt geschriebene Zeile gehört
  let num = 0;
  let pending: Line | null = null; // Listenpunkt, dessen erste Zeile leer ist: seine erste Folgezeile wird sein Text
  const item = (line: Line, body: string) => {
    if (line.kind === "ol") num = list === "ol" ? num + 1 : (line.n ?? 1);
    out.push(`${line.kind === "ol" ? `${num}.` : "-"} ${body}`);
    list = line.kind === "ol" ? "ol" : "ul";
  };
  for (const line of lines) {
    const body = serializeLine(line.runs);
    if (line.kind === "ul" || line.kind === "ol") {
      if (body.trim()) item(line, body.trim());
      pending = body.trim() ? null : line;
    } else if (line.kind === "cont") {
      if (!body.trim()) continue;
      if (pending) item(pending, body.trim());
      else if (list) out.push(`  ${body.trim()}`);
      else out.push(body);
      pending = null;
    } else {
      // Ein Absatz direkt nach einer Liste darf nicht eingerückt beginnen, sonst wäre er eine Folgezeile.
      out.push(list ? body.trimStart() : body);
      list = null;
      pending = null;
    }
  }
  return out.join("\n").replace(/\s+$/, "");
}
