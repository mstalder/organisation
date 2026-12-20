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
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
} from "react";
import {
  COLOR_HEX,
  PLAIN,
  TEXT_COLORS,
  colorKeyOf,
  listPrefixLength,
  parseInline,
  serializeLines,
  type Run,
  type RunStyle,
  type TextColor,
} from "@/lib/richtext";
import { DESCRIPTION_MAX } from "@/lib/types";
import { ChevronDownIcon, ClearFormatIcon } from "./Icons";

// Beschreibung bearbeiten: ein Textfeld, das fett, kursiv, unterstrichen und Farben direkt zeigt.
// Das Feld ist contentEditable; die Formatierung setzt der Browser (execCommand). Gespeichert wird nur,
// was readLines() daraus liest: Text und diese vier Formate – eingefügtes HTML kommt nie in die Beschreibung.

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

/** Liest das Feld zeilenweise als formatierte Abschnitte, so wie der Browser es anzeigt. */
function readLines(root: HTMLElement): Run[][] {
  const lines: Run[][] = [[]];
  let needBreak = false; // nach einem Block beginnt der nächste Text auf einer neuen Zeile
  const newLine = () => {
    lines.push([]);
    needBreak = false;
  };
  const add = (text: string, style: RunStyle) => {
    if (needBreak) newLine();
    lines[lines.length - 1].push({ ...style, text });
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
      } else if (node.nodeType === Node.ELEMENT_NODE) {
        const block = isBlock(node);
        if (block && (needBreak || lines[lines.length - 1].length > 0)) newLine();
        walk(node, styleOf(node as HTMLElement, style));
        if (block) needBreak = true;
      }
    }
  };
  walk(root, PLAIN);
  return lines;
}

/** Baut den gespeicherten Text als Elemente ins Feld (ohne innerHTML): eine <div> je Zeile. */
function fill(root: HTMLElement, text: string) {
  const lines = text ? text.replace(/\r\n?/g, "\n").split("\n") : [];
  root.replaceChildren(
    ...lines.map((line) => {
      const div = document.createElement("div");
      const prefix = listPrefixLength(line);
      if (prefix) div.append(line.slice(0, prefix));
      for (const run of parseInline(line.slice(prefix))) {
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
        div.append(node);
      }
      if (!div.hasChildNodes()) div.append(document.createElement("br"));
      return div;
    }),
  );
}

function caretToEnd(root: HTMLElement) {
  const range = document.createRange();
  range.selectNodeContents(root.lastElementChild ?? root);
  range.collapse(false);
  const sel = document.getSelection();
  sel?.removeAllRanges();
  sel?.addRange(range);
}

/** Maus-Klicks in Leiste und Farbauswahl sollen weder Fokus noch Markierung aus dem Text nehmen. */
const keepFocus = (e: ReactMouseEvent) => e.preventDefault();

export default function DescriptionEditor({ value, labelId, placeholder, onChange, onDone }: Props) {
  const [initial] = useState(value);
  const rootRef = useRef<HTMLDivElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const savedRange = useRef<Range | null>(null);
  const [active, setActive] = useState<RunStyle>(PLAIN);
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
    setEmpty(!text.trim());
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
    if (mod && !e.altKey && !e.shiftKey) {
      const key = e.key.toLowerCase();
      const command = key === "b" ? "bold" : key === "i" ? "italic" : key === "u" ? "underline" : null;
      if (command) {
        e.preventDefault();
        exec(command);
      }
    }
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
          onInput={emit}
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
          <span>Wird automatisch gespeichert. «- » am Zeilenanfang ergibt eine Liste, Links sind anklickbar.</span>
        )}
        <button type="button" className="btn btn-sm" onMouseDown={keepFocus} onClick={finish}>
          Fertig
        </button>
      </div>
    </>
  );
}
