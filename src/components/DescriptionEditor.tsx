"use client";

import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ClipboardEvent as ReactClipboardEvent,
  type FocusEvent as ReactFocusEvent,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
} from "react";
import {
  COLOR_HEX,
  PLAIN,
  TEXT_COLORS,
  colorKeyOf,
  parseLines,
  serializeLines,
  type Line,
  type Run,
  type RunStyle,
  type TextColor,
} from "@/lib/richtext";
import { DESCRIPTION_MAX } from "@/lib/types";
import { BulletListIcon, ChevronDownIcon, ClearFormatIcon, NumberedListIcon } from "./Icons";

// Beschreibung bearbeiten: ein Textfeld, das fett, kursiv, unterstrichen, Farben und Listen direkt zeigt.
// Das Feld ist contentEditable; Formatierung und Listen setzt der Browser (execCommand). Gespeichert wird nur,
// was readLines() daraus liest: Text, diese vier Formate und Listen – eingefügtes HTML kommt nie in die Beschreibung.

interface Props {
  /** Text beim Öffnen; spätere Änderungen von aussen übernimmt das Feld nicht. */
  value: string;
  labelId: string;
  placeholder: string;
  onChange(text: string): void;
  /** Bearbeiten beenden (Fokus hat das Feld verlassen, «Fertig», Esc). */
  onDone(): void;
}

/** Standard-Textfarbe der App; als Schriftfarbe gesetzt gilt sie beim Speichern als «keine Farbe». */
const DEFAULT_COLOR = "#ececf1";

const BLOCK_TAGS = new Set([
  "DIV", "P", "LI", "UL", "OL", "H1", "H2", "H3", "H4", "H5", "H6", "BLOCKQUOTE", "PRE", "SECTION", "ARTICLE", "TABLE", "TR",
]);

const clean = (text: string) => text.replace(/[​﻿]/g, "");
const isBlock = (node: Node) => node.nodeType === Node.ELEMENT_NODE && BLOCK_TAGS.has((node as Element).tagName);

function styleOf(el: HTMLElement, parent: RunStyle): RunStyle {
  const s = { ...parent };
  const tag = el.tagName;
  if (tag === "B" || tag === "STRONG") s.b = true;
  if (tag === "I" || tag === "EM") s.i = true;
  if (tag === "U" || tag === "INS") s.u = true;
  if (tag === "FONT" && el.hasAttribute("color")) s.color = colorKeyOf(el.getAttribute("color"));
  const st = el.style;
  if (st.fontWeight) s.b = st.fontWeight === "bold" || st.fontWeight === "bolder" || Number(st.fontWeight) >= 600;
  if (st.fontStyle) s.i = st.fontStyle === "italic" || st.fontStyle.startsWith("oblique");
  if ((st.textDecorationLine || st.textDecoration).includes("underline")) s.u = true;
  if (st.color) s.color = colorKeyOf(st.color);
  return s;
}

function meaningful(node: Node): boolean {
  if (node.nodeType === Node.TEXT_NODE) return clean(node.textContent ?? "").length > 0;
  if (node.nodeType !== Node.ELEMENT_NODE) return false;
  const el = node as Element;
  return el.tagName === "BR" || isBlock(el) || clean(el.textContent ?? "").length > 0 || el.querySelector("br") !== null;
}

/** Ein <br> am Ende eines Blocks erzeugt keine eigene Zeile (Browser setzen es als Platzhalter). */
function contentFollows(node: Node, root: Node): boolean {
  for (let n: Node = node; ; ) {
    for (let s = n.nextSibling; s; s = s.nextSibling) if (meaningful(s)) return true;
    const parent = n.parentNode;
    if (!parent || parent === root || isBlock(parent)) return false;
    n = parent;
  }
}

/**
 * Liest das Feld zeilenweise als formatierte Abschnitte, so wie der Browser es anzeigt: Absätze, Listenpunkte
 * (<li> in <ul> bzw. <ol>) und Folgezeilen innerhalb eines Listenpunkts.
 */
function readLines(root: HTMLElement): Line[] {
  const lines: Line[] = [{ kind: "p", runs: [] }];
  let kind: Line["kind"] = "p"; // Art neuer Zeilen an der aktuellen Stelle
  let needBreak = false; // nach einem Block beginnt der nächste Text auf einer neuen Zeile
  const current = () => lines[lines.length - 1];
  const newLine = () => {
    lines.push({ kind, runs: [] });
    needBreak = false;
  };
  const add = (text: string, style: RunStyle) => {
    if (needBreak) newLine();
    current().runs.push({ ...style, text });
  };
  const item = (li: HTMLElement, style: RunStyle) => {
    if (needBreak || current().runs.length > 0) newLine();
    const list = li.parentElement;
    const line = current();
    if (list?.tagName === "OL") {
      const start = parseInt(list.getAttribute("start") ?? "", 10);
      line.kind = "ol";
      line.n = (Number.isFinite(start) ? start : 1) + Array.from(list.children).filter((c) => c.tagName === "LI").indexOf(li);
    } else {
      line.kind = "ul";
    }
    const outer = kind;
    kind = "cont"; // weitere Zeilen im selben Punkt (Umschalt+Enter)
    walk(li, styleOf(li, style));
    kind = outer;
    needBreak = true;
  };
  const walk = (parent: Node, style: RunStyle) => {
    for (const node of Array.from(parent.childNodes)) {
      if (node.nodeType === Node.TEXT_NODE) {
        clean(node.textContent ?? "")
          .replace(/ /g, " ")
          .split("\n")
          .forEach((part, i) => {
            if (i > 0) {
              if (needBreak) newLine();
              newLine();
            }
            if (part) add(part, style);
          });
      } else if (node.nodeName === "BR") {
        if (contentFollows(node, root)) {
          if (needBreak) newLine();
          newLine();
        }
      } else if (node.nodeName === "LI") {
        item(node as HTMLElement, style);
      } else if (node.nodeType === Node.ELEMENT_NODE) {
        const block = isBlock(node);
        if (block && (needBreak || current().runs.length > 0)) newLine();
        walk(node, styleOf(node as HTMLElement, style));
        if (block) needBreak = true;
      }
    }
  };
  walk(root, PLAIN);
  return lines;
}

function appendRuns(parent: HTMLElement, runs: Run[]) {
  for (const run of runs) {
    let node: Node = document.createTextNode(run.text);
    for (const [on, tag] of [
      [run.u, "u"],
      [run.i, "i"],
      [run.b, "b"],
    ] as const) {
      if (!on) continue;
      const el = document.createElement(tag);
      el.append(node);
      node = el;
    }
    if (run.color) {
      const font = document.createElement("font");
      font.setAttribute("color", COLOR_HEX[run.color]);
      font.append(node);
      node = font;
    }
    parent.append(node);
  }
  if (!parent.hasChildNodes()) parent.append(document.createElement("br"));
}

/** Baut den gespeicherten Text als Elemente ins Feld (ohne innerHTML): eine <div> je Zeile, Listen als <ul>/<ol>. */
function fill(root: HTMLElement, text: string) {
  const nodes: HTMLElement[] = [];
  let list = null as HTMLElement | null; // offene Liste, an die der nächste Punkt anschliesst
  for (const line of text ? parseLines(text) : []) {
    if (line.kind === "p") {
      list = null;
      const div = document.createElement("div");
      appendRuns(div, line.runs);
      nodes.push(div);
    } else if (line.kind === "cont") {
      // Folgezeile: Zeilenumbruch im letzten Listenpunkt (parseLines liefert sie nur nach einem Punkt)
      const li = list?.lastElementChild;
      if (li) {
        li.append(document.createElement("br"));
        appendRuns(li as HTMLElement, line.runs);
      }
    } else {
      if (!list || list.localName !== line.kind) {
        list = document.createElement(line.kind);
        if (line.kind === "ol" && line.n !== 1) list.setAttribute("start", String(line.n));
        nodes.push(list);
      }
      const li = document.createElement("li");
      appendRuns(li, line.runs);
      list.append(li);
    }
  }
  root.replaceChildren(...nodes);
}

function caretToEnd(root: HTMLElement) {
  let last: Element = root;
  while (last.lastElementChild && isBlock(last.lastElementChild)) last = last.lastElementChild; // bis ins letzte <li>
  const range = document.createRange();
  range.selectNodeContents(last);
  range.collapse(false);
  const sel = document.getSelection();
  sel?.removeAllRanges();
  sel?.addRange(range);
}

/** «- », «* » oder «1. » am Zeilenanfang: Text davor bis zum Leerzeichen, das gerade getippt wurde. */
const LIST_START = /^(?:[-*•–]|(\d{1,3})[.)])\s$/;

/** Maus-Klicks in Leiste und Farbauswahl sollen weder Fokus noch Markierung aus dem Text nehmen. */
const keepFocus = (e: ReactMouseEvent) => e.preventDefault();

type Active = RunStyle & { ul: boolean; ol: boolean };
const NONE: Active = { ...PLAIN, ul: false, ol: false };

export default function DescriptionEditor({ value, labelId, placeholder, onChange, onDone }: Props) {
  const [initial] = useState(value);
  const rootRef = useRef<HTMLDivElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const savedRange = useRef<Range | null>(null);
  const [active, setActive] = useState<Active>(NONE);
  const [colorOpen, setColorOpen] = useState(false);
  const [empty, setEmpty] = useState(!initial.trim());
  const [length, setLength] = useState(initial.length);
  const popId = useId();

  // Beim Öffnen: Inhalt aufbauen, Fokus ins Feld, Cursor ans Ende – ohne dass die Ansicht springt.
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    fill(root, initial);
    root.focus({ preventScroll: true });
    caretToEnd(root);
  }, [initial]);

  // Zustand der Knöpfe (fett an? welche Farbe?) folgt dem Cursor.
  const refresh = useCallback(() => {
    const root = rootRef.current;
    const sel = document.getSelection();
    if (!root || !sel || sel.rangeCount === 0) return;
    const range = sel.getRangeAt(0);
    if (!root.contains(range.commonAncestorContainer)) return;
    savedRange.current = range.cloneRange();
    setActive({
      b: document.queryCommandState("bold"),
      i: document.queryCommandState("italic"),
      u: document.queryCommandState("underline"),
      color: colorKeyOf(document.queryCommandValue("foreColor")),
      ul: document.queryCommandState("insertUnorderedList"),
      ol: document.queryCommandState("insertOrderedList"),
    });
  }, []);
  useEffect(() => {
    document.addEventListener("selectionchange", refresh);
    return () => document.removeEventListener("selectionchange", refresh);
  }, [refresh]);

  // Farbauswahl schliesst bei einem Klick ausserhalb.
  useEffect(() => {
    if (!colorOpen) return;
    const onDown = (e: PointerEvent) => {
      if (!boxRef.current?.contains(e.target as Node)) setColorOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [colorOpen]);

  const emit = () => {
    const root = rootRef.current;
    if (!root) return;
    const text = serializeLines(readLines(root));
    setEmpty(!text.trim() && !root.querySelector("li"));
    setLength(text.length);
    onChange(text);
  };

  const exec = (command: string, arg?: string) => {
    const root = rootRef.current;
    if (!root) return;
    if (document.activeElement !== root) {
      // Per Tastatur in der Leiste: Fokus und Markierung zurück in den Text.
      root.focus({ preventScroll: true });
      const range = savedRange.current;
      const sel = document.getSelection();
      if (range && sel) {
        sel.removeAllRanges();
        sel.addRange(range);
      }
    }
    document.execCommand("styleWithCSS", false, "false");
    document.execCommand(command, false, arg);
    emit();
    refresh();
  };

  const pickColor = (key: TextColor | null) => {
    exec("foreColor", key ? COLOR_HEX[key] : DEFAULT_COLOR);
    setColorOpen(false);
  };

  const finish = () => {
    setColorOpen(false);
    (document.activeElement as HTMLElement | null)?.blur();
  };

  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const mod = e.metaKey || e.ctrlKey;
    // Esc bzw. Cmd/Ctrl+Enter beenden nur das Bearbeiten (bzw. schliessen die Farbauswahl), nicht die ganze Ansicht.
    if (e.key === "Escape" || (e.key === "Enter" && mod)) {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === "Escape" && colorOpen) setColorOpen(false);
      else finish();
      return;
    }
    if (e.key === "Backspace" && !mod && !e.altKey && !e.shiftKey && leaveList()) {
      e.preventDefault();
      return;
    }
    if (mod && !e.altKey && !e.shiftKey) {
      const key = e.key.toLowerCase();
      const command = key === "b" ? "bold" : key === "i" ? "italic" : key === "u" ? "underline" : null;
      if (command) {
        e.preventDefault();
        exec(command);
      }
    }
  };

  // Wie in vielen Textprogrammen: «- » oder «1. » am Anfang einer Zeile beginnt eine Liste.
  const autoList = () => {
    const root = rootRef.current;
    const sel = document.getSelection();
    if (!root || !sel || sel.rangeCount === 0 || !sel.isCollapsed) return;
    const caret = sel.getRangeAt(0);
    let block: Node | null = caret.startContainer;
    while (block && block !== root && !isBlock(block)) block = block.parentNode;
    if (!block || !root.contains(block) || (block !== root && (block as Element).closest("li"))) return;
    const typed = document.createRange();
    typed.setStart(block, 0);
    typed.setEnd(caret.startContainer, caret.startOffset);
    const m = LIST_START.exec(typed.toString());
    if (!m) return;
    sel.removeAllRanges();
    sel.addRange(typed);
    document.execCommand("delete");
    document.execCommand(m[1] ? "insertOrderedList" : "insertUnorderedList");
    // «3. » beginnt eine neue Liste bei 3.
    const start = Number(m[1] ?? 1);
    const node = document.getSelection()?.anchorNode;
    const li = (node instanceof Element ? node : node?.parentElement)?.closest("li");
    if (start !== 1 && li?.parentElement?.tagName === "OL" && li.parentElement.firstElementChild === li) {
      li.parentElement.setAttribute("start", String(start));
    }
  };

  // Rücktaste ganz am Anfang eines Listenpunkts nimmt ihm Punkt bzw. Nummer (wie in Textprogrammen üblich).
  const leaveList = () => {
    const root = rootRef.current;
    const sel = document.getSelection();
    if (!root || !sel || sel.rangeCount === 0 || !sel.isCollapsed) return false;
    const caret = sel.getRangeAt(0);
    const node = caret.startContainer;
    const li = (node instanceof Element ? node : node.parentElement)?.closest("li");
    if (!li || !root.contains(li)) return false;
    const before = document.createRange();
    before.setStart(li, 0);
    before.setEnd(caret.startContainer, caret.startOffset);
    if (clean(before.toString()) || before.cloneContents().querySelector("br, li")) return false;
    exec(li.parentElement?.tagName === "OL" ? "insertOrderedList" : "insertUnorderedList");
    return true;
  };

  const onInput = (e: FormEvent<HTMLDivElement>) => {
    const input = e.nativeEvent as InputEvent;
    if (input.inputType === "insertText" && input.data === " ") autoList();
    emit();
  };

  const onPaste = (e: ReactClipboardEvent<HTMLDivElement>) => {
    // Nur reinen Text übernehmen, keine Formatierung oder Bilder von anderswo.
    e.preventDefault();
    const text = e.clipboardData.getData("text/plain").replace(/\r\n?/g, "\n");
    if (text) document.execCommand("insertText", false, text);
  };

  const onBlur = (e: ReactFocusEvent<HTMLDivElement>) => {
    if (e.relatedTarget && boxRef.current?.contains(e.relatedTarget as Node)) return; // Fokus bleibt in Leiste/Feld
    setColorOpen(false);
    onDone();
  };

  const colorLabel = TEXT_COLORS.find((c) => c.key === active.color)?.label ?? "Standard";
  const tooLong = length > DESCRIPTION_MAX;

  return (
    <>
      <div ref={boxRef} className="desc-box" onBlur={onBlur} onKeyDown={onKeyDown}>
        <div className="desc-toolbar" role="toolbar" aria-label="Textformat" onMouseDown={keepFocus}>
          <button
            type="button"
            className="fmt-btn fmt-b"
            aria-label="Fett"
            aria-pressed={active.b}
            title="Fett (⌘/Strg+B)"
            onClick={() => exec("bold")}
          >
            B
          </button>
          <button
            type="button"
            className="fmt-btn fmt-i"
            aria-label="Kursiv"
            aria-pressed={active.i}
            title="Kursiv (⌘/Strg+I)"
            onClick={() => exec("italic")}
          >
            I
          </button>
          <button
            type="button"
            className="fmt-btn fmt-u"
            aria-label="Unterstrichen"
            aria-pressed={active.u}
            title="Unterstrichen (⌘/Strg+U)"
            onClick={() => exec("underline")}
          >
            U
          </button>
          <span className="fmt-sep" aria-hidden="true" />
          <button
            type="button"
            className="fmt-btn"
            aria-label={`Schriftfarbe: ${colorLabel}`}
            aria-expanded={colorOpen}
            aria-controls={colorOpen ? popId : undefined}
            title="Schriftfarbe"
            onClick={() => setColorOpen((open) => !open)}
          >
            <span className="fmt-color-glyph" aria-hidden="true">
              A
              <span className="fmt-color-bar" style={{ background: active.color ? COLOR_HEX[active.color] : DEFAULT_COLOR }} />
            </span>
            <ChevronDownIcon size={12} strokeWidth={2.5} style={{ transform: colorOpen ? "rotate(180deg)" : undefined }} />
          </button>
          <span className="fmt-sep" aria-hidden="true" />
          <button
            type="button"
            className="fmt-btn"
            aria-label="Aufzählung"
            aria-pressed={active.ul}
            title="Aufzählung mit Punkten («- » am Zeilenanfang)"
            onClick={() => exec("insertUnorderedList")}
          >
            <BulletListIcon size={18} />
          </button>
          <button
            type="button"
            className="fmt-btn"
            aria-label="Nummerierte Liste"
            aria-pressed={active.ol}
            title="Nummerierte Liste («1. » am Zeilenanfang)"
            onClick={() => exec("insertOrderedList")}
          >
            <NumberedListIcon size={18} />
          </button>
          <span className="fmt-sep" aria-hidden="true" />
          <button
            type="button"
            className="fmt-btn fmt-normal"
            aria-label="Normal – Formatierung entfernen"
            title="Formatierung des markierten Texts entfernen"
            onClick={() => exec("removeFormat")}
          >
            <ClearFormatIcon size={16} />
            <span className="fmt-normal-label">Normal</span>
          </button>

          {colorOpen && (
            <div id={popId} className="color-pop" role="group" aria-label="Schriftfarbe">
              <span className="label">Schriftfarbe</span>
              <div className="color-swatches">
                <button
                  type="button"
                  className="swatch"
                  aria-label="Standard"
                  aria-pressed={active.color === null}
                  title="Standard"
                  onClick={() => pickColor(null)}
                >
                  <span className="swatch-dot" style={{ background: DEFAULT_COLOR }}>
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#17171f" strokeWidth="2.5" strokeLinecap="round" aria-hidden="true">
                      <path d="M5 19L19 5" />
                    </svg>
                  </span>
                </button>
                {TEXT_COLORS.map((c) => (
                  <button
                    key={c.key}
                    type="button"
                    className="swatch"
                    aria-label={c.label}
                    aria-pressed={active.color === c.key}
                    title={c.label}
                    onClick={() => pickColor(c.key)}
                  >
                    <span className="swatch-dot" style={{ background: c.hex }} />
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
        <div
          ref={rootRef}
          id="task-desc"
          className={`desc-rich${empty ? " is-empty" : ""}`}
          contentEditable
          suppressContentEditableWarning
          role="textbox"
          aria-multiline="true"
          aria-labelledby={labelId}
          aria-invalid={tooLong || undefined}
          data-placeholder={placeholder}
          spellCheck
          onInput={onInput}
          onPaste={onPaste}
          onDrop={(e) => e.preventDefault()}
        />
      </div>
      <div className="desc-hint">
        {tooLong ? (
          <span className="desc-warn">
            Zu lang: {length.toLocaleString("de-CH")} von {DESCRIPTION_MAX.toLocaleString("de-CH")} Zeichen
          </span>
        ) : (
          <span>Wird automatisch gespeichert. Links sind anklickbar.</span>
        )}
        <button type="button" className="btn btn-sm" onMouseDown={keepFocus} onClick={finish}>
          Fertig
        </button>
      </div>
    </>
  );
}
