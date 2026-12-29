"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ClaudeInput } from "@/lib/claudeInput";
import { CloseIcon, CopyIcon, RefreshIcon } from "./Icons";

/** Von Hand geänderter Text eines Zettels. */
export interface NoteDraft {
  text: string;
  /** Text aus den Unterknoten, von dem die Änderung ausging. Sieht er heute anders aus, ist sie veraltet. */
  source: string;
}

interface Props {
  input: ClaudeInput;
  draft: NoteDraft | undefined;
  /** undefined: Der Text ist wieder derselbe wie aus den Unterknoten. */
  onEdit(draft: NoteDraft | undefined): void;
  onReset(): void;
  /** Meldung nach dem Kopieren. */
  onMessage(text: string, tone: "ok" | "error"): void;
  onClose(): void;
}

/** Kopiert den Text. Im Portal (iframe) ist die Zwischenablage gesperrt, dort geht es nur über die Auswahl im Textfeld. */
async function copyText(text: string, field: HTMLTextAreaElement | null) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    field?.focus();
    field?.select();
    return document.execCommand("copy");
  }
}

/** Zettel unter einem Knoten: seine Unterknoten als Auftrag für Claude, zum Anpassen und Kopieren. */
export default function ClaudeNote({ input, draft, onEdit, onReset, onMessage, onClose }: Props) {
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  const sized = useRef(false);
  const [copied, setCopied] = useState(false);
  const text = draft?.text ?? input.text;
  const edited = draft !== undefined;
  const which = input.done === 0 ? "" : input.open > 0 ? "offenen " : "erledigten ";

  // So hoch wie der Text, mit einer Zeile Reserve. Beim Tippen bleibt die Höhe: Sonst fände der Zettel unter der Karte
  // plötzlich keinen Platz mehr und spränge zur Seite.
  useLayoutEffect(() => {
    const field = fieldRef.current;
    if (!field || (sized.current && edited)) return;
    sized.current = true;
    field.style.height = "auto";
    field.style.height = `${field.scrollHeight + 20}px`;
  }, [input.text, edited]);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 2200);
    return () => window.clearTimeout(timer);
  }, [copied]);

  const copy = async () => {
    const ok = await copyText(text, fieldRef.current);
    setCopied(ok);
    if (ok) onMessage("Kopiert. Du kannst den Text jetzt bei Claude einfügen.", "ok");
    else onMessage("Kopieren ist hier gesperrt. Der Text ist markiert: Bitte mit Cmd C oder Ctrl C kopieren.", "error");
  };

  return (
    <section
      className="claude-note"
      aria-label="Claude-Input"
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.stopPropagation();
        onClose();
      }}
    >
      <header>
        <h3>Claude-Input</h3>
        <span>
          aus {input.open || input.done} {which}Unterknoten
        </span>
        <button type="button" className="tb" onClick={onClose} aria-label="Claude-Input schliessen">
          <CloseIcon size={14} />
        </button>
      </header>
      <textarea
        ref={fieldRef}
        value={text}
        onChange={(e) => {
          const next = e.target.value;
          onEdit(next === input.text ? undefined : { text: next, source: draft?.source ?? input.text });
        }}
        aria-label="Text für Claude, bearbeitbar"
      />
      <footer>
        {draft && draft.source !== input.text && <p>Unterknoten seither geändert</p>}
        {edited && (
          <button type="button" className="tb" onClick={onReset} title="Eigene Änderungen verwerfen">
            <RefreshIcon size={14} />
            Zurücksetzen
          </button>
        )}
        <button type="button" className="tb primary" onClick={copy} disabled={!text.trim()}>
          <CopyIcon size={14} />
          {copied ? "Kopiert" : "Text kopieren"}
        </button>
      </footer>
    </section>
  );
}
