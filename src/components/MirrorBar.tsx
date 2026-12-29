"use client";

import { ChevronLeftIcon, ChevronRightIcon, CloseIcon, OriginIcon, UnlinkIcon } from "./Icons";

interface Props {
  title: string;
  /** Wo das Original steht: «Board › Zweig». */
  path: string;
  /** Zeigt der Spiegel auch die Unterknoten des Originals? null: Es hat keine. */
  open: boolean | null;
  onShowOriginal(): void;
  onToggle(): void;
  /** Löst die Verbindung (null bei den Unterknoten eines Spiegels: Sie haben keine eigene). */
  onUnlink: (() => void) | null;
  onClose(): void;
}

/** Leiste über einem gewählten Spiegelknoten. Bearbeiten lässt sich nur das Original. */
export default function MirrorBar({ title, path, open, onShowOriginal, onToggle, onUnlink, onClose }: Props) {
  return (
    <div className="node-toolbar-inner" role="toolbar" aria-label={`Spiegel von «${title}»`}>
      <button type="button" className="tb" onClick={onShowOriginal} title={`Original in ${path} (Enter)`}>
        <OriginIcon size={14} />
        Zum Original
      </button>
      {open !== null && (
        <button
          type="button"
          className="tb"
          onClick={onToggle}
          title={open ? "Unterknoten des Originals hier ausblenden" : "Unterknoten des Originals auch hier zeigen"}
        >
          {open ? <ChevronLeftIcon size={14} /> : <ChevronRightIcon size={14} />}
          {open ? "Hier zuklappen" : "Hier aufklappen"}
        </button>
      )}
      <div className="tb-end">
        {onUnlink && (
          <button type="button" className="tb danger" onClick={onUnlink} title="Beide Knoten bleiben, nur der Spiegel geht weg (Entf)">
            <UnlinkIcon size={14} />
            Verbindung lösen
          </button>
        )}
        <span className="tb-sep" />
        <button type="button" className="tb" onClick={onClose} aria-label="Auswahl aufheben">
          <CloseIcon size={14} />
        </button>
      </div>
    </div>
  );
}
