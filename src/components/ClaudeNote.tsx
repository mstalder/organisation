"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import type { Outline } from "@/lib/outline";
import { CloseIcon, CopyIcon, RefreshIcon } from "./Icons";
import type { ClaudeText } from "./useClaudeInput";

interface Props {
  value: ClaudeText;
  /** Stand der Unterknoten jetzt; weicht er von jenem im Text ab, ist dieser veraltet. */
  outline: Outline;
  onEdit(text: string): void;
  onRenew(): void;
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

/** Zettel unter einem Knoten: seine Unterknoten, von Claude zu einem kurzen Auftrag zusammengefasst. */
export default function ClaudeNote({ value, outline, onEdit, onRenew, onMessage, onClose }: Props) {
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  const [copied, setCopied] = useState(false);
  const { text, busy, error } = value;
  const outdated = value.outline !== outline.text;
  const count = outline.open || outline.done;
  const which = outline.done === 0 ? "" : outline.open > 0 ? "offenen " : "erledigten ";
  const lines = Math.min(14, Math.max(8, Math.ceil(count * 1.6) + 4));

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 2200);
    return () => window.clearTimeout(timer);
  }, [copied]);

  const copy = async () => {
    const ok = await copyText(text ?? "", fieldRef.current);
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
          aus {count} {which}Unterknoten
        </span>
        <button type="button" className="tb" onClick={onClose} aria-label="Claude-Input schliessen">
          <CloseIcon size={14} />
        </button>
      </header>
      <div className="note-body" style={{ "--lines": lines } as CSSProperties}>
        {busy ? (
          <div className="note-wait" role="status">
            <p>Claude fasst {count} Unterknoten zusammen …</p>
            <i />
            <i />
            <i />
            <i />
          </div>
        ) : text !== null ? (
          <textarea ref={fieldRef} value={text} onChange={(e) => onEdit(e.target.value)} aria-label="Text für Claude, bearbeitbar" />
        ) : (
          <div className="note-error" role="alert">
            <p>{error}</p>
            <button type="button" className="tb" onClick={onRenew}>
              Nochmals versuchen
            </button>
          </div>
        )}
      </div>
      <footer>
        {!busy && text !== null && (
          <>
            {error && <p role="alert">{error}</p>}
            <button
              type="button"
              className="tb"
              onClick={onRenew}
              title={outdated ? "Die Unterknoten haben sich geändert: neu zusammenfassen" : "Neu zusammenfassen"}
            >
              <RefreshIcon size={14} />
              {outdated ? "Veraltet" : <span className="sr-only">Neu zusammenfassen</span>}
            </button>
            <button type="button" className="tb primary" onClick={copy} disabled={!text.trim()}>
              <CopyIcon size={14} />
              {copied ? "Kopiert" : "Kopieren"}
            </button>
          </>
        )}
      </footer>
    </section>
  );
}
