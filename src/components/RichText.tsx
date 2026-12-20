import { Fragment, type ReactNode } from "react";
import { BULLET, COLOR_HEX, NUMBERED, parseInline } from "@/lib/richtext";

// Zeigt Freitext gut lesbar an, so wie er geschrieben wurde:
// - Absätze und Zeilenumbrüche bleiben erhalten,
// - Zeilen mit «- », «* », «• » oder «– » werden zur Aufzählung, «1. » oder «1) » zur nummerierten Liste,
// - **fett**, *kursiv*, __unterstrichen__ und {rot:Farben} werden formatiert (Format: lib/richtext.ts),
// - Web-Adressen (https://…, www.…) werden zu Links, die in einem neuen Tab öffnen.
// Aus dem Text wird nie HTML erzeugt (kein dangerouslySetInnerHTML).

type Block =
  | { kind: "p"; text: string }
  | { kind: "ul"; items: string[] }
  | { kind: "ol"; start: number; items: string[] };

const URL = /\b(?:https?:\/\/|www\.)[^\s<>"]+/gi;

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

function count(text: string, char: string) {
  return text.split(char).length - 1;
}

/** Macht Web-Adressen klickbar; Satzzeichen am Ende gehören zum Satz, nicht zur Adresse. */
function linkify(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  for (const match of text.matchAll(URL)) {
    let url = match[0];
    while (/[.,;:!?'»«)\]]$/.test(url)) {
      if (url.endsWith(")") && count(url, "(") >= count(url, ")")) break; // z. B. …/Seite_(Begriff)
      url = url.slice(0, -1);
    }
    const start = match.index ?? 0;
    if (start > last) out.push(text.slice(last, start));
    out.push(
      <a key={start} href={/^www\./i.test(url) ? `https://${url}` : url} target="_blank" rel="noopener noreferrer">
        {url}
      </a>,
    );
    last = start + url.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

/** Formatiert einen Absatz oder Listenpunkt; Markierungen gelten je Zeile. */
function formatted(text: string): ReactNode[] {
  return text.split("\n").map((line, i) => (
    <Fragment key={i}>
      {i > 0 && "\n"}
      {parseInline(line).map((run, j) => {
        let node: ReactNode = linkify(run.text);
        if (run.u) node = <u>{node}</u>;
        if (run.i) node = <em>{node}</em>;
        if (run.b) node = <strong>{node}</strong>;
        if (run.color) node = <span style={{ color: COLOR_HEX[run.color] }}>{node}</span>;
        return <Fragment key={j}>{node}</Fragment>;
      })}
    </Fragment>
  ));
}

export default function RichText({ text }: { text: string }) {
  return (
    <div className="rich-text">
      {parseBlocks(text).map((block, i) => {
        if (block.kind === "p") return <p key={i}>{formatted(block.text)}</p>;
        const items = block.items.map((item, j) => <li key={j}>{formatted(item)}</li>);
        return block.kind === "ul" ? (
          <ul key={i}>{items}</ul>
        ) : (
          <ol key={i} start={block.start}>
            {items}
          </ol>
        );
      })}
    </div>
  );
}
