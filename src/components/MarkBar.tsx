"use client";

import { ArrowDownIcon, ArrowUpIcon, CloseIcon, MarkIcon } from "./Icons";

interface Props {
  /** So viele Knoten sind markiert. */
  count: number;
  canMoveUp: boolean;
  canMoveDown: boolean;
  /** Alle unter ihren Geschwistern eins nach oben (-1) bzw. nach unten (1) schieben. */
  onMove(dir: -1 | 1): void;
  onClose(): void;
}

/** Leiste unten in der Mindmap, solange mehrere Knoten markiert werden. */
export default function MarkBar({ count, canMoveUp, canMoveDown, onMove, onClose }: Props) {
  return (
    <div className="mark-bar" role="toolbar" aria-label="Markierte Knoten">
      <MarkIcon size={16} className="mark-icon" />
      <span role="status">{count === 0 ? "Knoten wählen oder Rahmen ziehen" : `${count} Knoten markiert`}</span>
      {count > 0 && (
        <>
          <span className="mark-hint">zum Verschieben einen davon ziehen</span>
          <span className="tb-sep" />
          <button
            type="button"
            className="tb"
            onClick={() => onMove(-1)}
            disabled={!canMoveUp}
            aria-label="Markierte nach oben"
            title="Nach oben (Alt+↑)"
          >
            <ArrowUpIcon size={14} />
          </button>
          <button
            type="button"
            className="tb"
            onClick={() => onMove(1)}
            disabled={!canMoveDown}
            aria-label="Markierte nach unten"
            title="Nach unten (Alt+↓)"
          >
            <ArrowDownIcon size={14} />
          </button>
        </>
      )}
      <button type="button" className="tb" onClick={onClose} aria-label="Markieren beenden" title="Markieren beenden (Esc)">
        <CloseIcon size={14} />
      </button>
    </div>
  );
}
