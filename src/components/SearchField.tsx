"use client";

import { useId, useRef, useState, type KeyboardEvent } from "react";
import { CloseIcon, SearchIcon } from "./Icons";

export interface SearchResult {
  key: string;
  title: string;
  /** Zweite Zeile, z. B. der Pfad in der Mindmap. */
  detail?: string;
  color?: string;
}

interface Props {
  value: string;
  onChange(value: string): void;
  placeholder: string;
  /** Name des Felds für Screenreader. */
  label: string;
  /** Kurzer Stand rechts im Feld, z. B. «3 Treffer». */
  summary?: string | null;
  /** Trefferliste unter dem Feld (nur wenn gesucht wird). Ohne Liste filtert das Feld nur. */
  results?: SearchResult[];
  /** So viele weitere Treffer stehen nicht in der Liste. */
  moreCount?: number;
  onPick?(key: string): void;
}

export default function SearchField({ value, onChange, placeholder, label, summary, results, moreCount = 0, onPick }: Props) {
  const inputRef = useRef<HTMLInputElement>(null);
  const listId = useId();
  const [focused, setFocused] = useState(false);
  const [active, setActive] = useState(0);
  const searching = value.trim() !== "";
  const count = results?.length ?? 0;
  // Ohne Treffer bleibt die Liste zu: «Keine Treffer» steht schon im Feld.
  const open = focused && searching && count > 0;
  const current = count > 0 ? Math.min(active, count - 1) : -1;

  const pick = (key: string) => {
    onPick?.(key);
    inputRef.current?.blur();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") {
      // Erst die Suche leeren, erst beim nächsten Esc greift wieder die übrige Tastatur (z. B. Vollbild verlassen).
      if (value !== "") {
        e.preventDefault();
        e.stopPropagation();
        onChange("");
        setActive(0);
      } else {
        inputRef.current?.blur();
      }
      return;
    }
    if (!open) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const step = e.key === "ArrowDown" ? 1 : -1;
      setActive((current + step + count) % count);
    } else if (e.key === "Enter" && results && current >= 0) {
      e.preventDefault();
      pick(results[current].key);
    }
  };

  return (
    <div className={`search${searching ? " is-active" : ""}`} role="search">
      <SearchIcon size={14} className="search-icon" />
      <input
        ref={inputRef}
        type="search"
        className="search-input"
        value={value}
        placeholder={placeholder}
        aria-label={label}
        autoComplete="off"
        spellCheck={false}
        maxLength={80}
        role={results ? "combobox" : undefined}
        aria-expanded={results ? open : undefined}
        aria-controls={results ? listId : undefined}
        aria-autocomplete={results ? "list" : undefined}
        aria-activedescendant={open && current >= 0 ? `${listId}-${current}` : undefined}
        onChange={(e) => {
          onChange(e.target.value);
          setActive(0);
        }}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onKeyDown={onKeyDown}
      />
      {searching && summary && (
        <span className="search-summary" aria-live="polite">
          {summary}
        </span>
      )}
      {searching && (
        <button
          type="button"
          className="search-clear"
          aria-label="Suche leeren"
          title="Suche leeren (Esc)"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            onChange("");
            setActive(0);
            inputRef.current?.focus();
          }}
        >
          <CloseIcon size={12} />
        </button>
      )}
      {open && (
        <div className="search-results" id={listId} role="listbox" aria-label={label}>
          {results!.map((r, i) => (
            <div
              key={r.key}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === current}
              className={`search-result${i === current ? " is-current" : ""}`}
              onMouseDown={(e) => e.preventDefault()}
              onMouseEnter={() => setActive(i)}
              onClick={() => pick(r.key)}
            >
              <span className="search-dot" style={{ background: r.color ?? "var(--faint)" }} />
              <span className="search-text">
                <span className="search-title">{r.title}</span>
                {r.detail && <span className="search-detail">{r.detail}</span>}
              </span>
            </div>
          ))}
          {moreCount > 0 && (
            <div className="search-more">
              … und {moreCount} weitere. Suche genauer eingrenzen.
            </div>
          )}
        </div>
      )}
    </div>
  );
}
