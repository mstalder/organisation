import { Fragment, type ReactNode } from "react";
import { COLOR_HEX, parseBlocks, parseInline } from "@/lib/richtext";

// Zeigt Freitext gut lesbar an, so wie er geschrieben wurde:
// - Absätze und Zeilenumbrüche bleiben erhalten,
// - Zeilen mit «- », «* », «• » oder «– » werden zur Aufzählung, «1. » oder «1) » zur nummerierten Liste,
// - **fett**, *kursiv*, __unterstrichen__ und {rot:Farben} werden formatiert (Format: lib/richtext.ts),
// - Web-Adressen (https://…, www.…) werden zu Links, die in einem neuen Tab öffnen.
// Aus dem Text wird nie HTML erzeugt (kein dangerouslySetInnerHTML).

const URL = /\b(?:https?:\/\/|www\.)[^\s<>"]+/gi;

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
