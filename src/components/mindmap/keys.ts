// Leichtgewichtige Helfer ohne three.js-Import (für das Haupt-Bundle).

export type MindSelection =
  | { kind: "node"; nodeId: number; boardId: number }
  | { kind: "root"; boardId: number }
  | MirrorSelection;

/**
 * Spiegelknoten: Er steht im Board boardId unter einem verbundenen Knoten und zeigt dort den Knoten nodeId, der auch zu
 * einem anderen Board gehören kann. key: mirrorKey(linkId), bei den gespiegelten Unterknoten darunter um deren IDs länger.
 */
export interface MirrorSelection {
  kind: "mirror";
  key: string;
  linkId: number;
  nodeId: number;
  boardId: number;
}

/**
 * Zeichen auf einer Knotenkarte: «+» legt einen Unterknoten an, «check» trägt den Knoten in die Checkliste ein,
 * «fold» klappt die Unterknoten zu bzw. wieder auf, «mirrors» springt zu den Spiegeln des Knotens und «origin» von einem
 * Spiegel zum Original. «todo» ist das Kästchen eines Knoten-Tasks vor dem Titel.
 */
export type CardAction = "add" | "check" | "fold" | "mirrors" | "origin" | "todo";

/** Ablegen auf einer Knotenkarte: darunter einhängen oder als Geschwister davor bzw. danach einreihen. */
export type DropZone = "into" | "before" | "after";

export const rootKey = (boardId: number) => `r${boardId}`;
export const nodeKey = (nodeId: number) => `n${nodeId}`;
/** Der Spiegelknoten einer Verbindung. */
export const mirrorKey = (linkId: number) => `m${linkId}`;
/** Steht bei der Suche für alle Spiegel dieses Knotens: Sie bleiben hell, wenn er passt. */
export const originKey = (nodeId: number) => `o${nodeId}`;

export function selectionKey(sel: MindSelection | null): string | null {
  if (!sel) return null;
  return sel.kind === "root" ? rootKey(sel.boardId) : sel.kind === "node" ? nodeKey(sel.nodeId) : sel.key;
}
