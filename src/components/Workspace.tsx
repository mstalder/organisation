"use client";

import dynamic from "next/dynamic";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from "react";
import {
  STATUS_META,
  type AppState,
  type Board,
  type MindNode,
  type NodeLink,
  type NodeMove,
  type NodeTodo,
  type SessionUser,
  type Status,
  type Task,
} from "@/lib/types";
import { checklistState, findChecklistItem } from "@/lib/checklist";
import { claudeInputOf } from "@/lib/claudeInput";
import { matchesWords, queryWords, searchKey, taskSearchKey } from "@/lib/search";
import AccountDialog from "./AccountDialog";
import BoardDialog, { type BoardValues } from "./BoardDialog";
import BoardsView from "./BoardsView";
import ClaudeNote, { type NoteDraft } from "./ClaudeNote";
import { api, clip, initials, newId, useStored } from "./client";
import {
  columnEffect,
  dragName,
  positionAt,
  sameTarget,
  type DragState,
  type DropSelection,
  type DropTarget,
  type NodeDrag,
  type TaskDrag,
} from "./dnd";
import {
  ChevronDownIcon,
  ExpandIcon,
  EyeIcon,
  EyeOffIcon,
  LayersIcon,
  LogoIcon,
  MarkIcon,
  PlusIcon,
  ShrinkIcon,
  SplitIcon,
  SplitRowsIcon,
  TargetIcon,
} from "./Icons";
import Kanban, { sortTasks, type BoardMode } from "./Kanban";
import MarkBar from "./MarkBar";
import type { MindmapHandle } from "./mindmap/MindmapCanvas";
import {
  mirrorKey,
  nodeKey,
  originKey,
  rootKey,
  selectionKey,
  type CardAction,
  type MindSelection,
  type MirrorSelection,
} from "./mindmap/keys";
import { listToBranches, TITLE_MAX } from "./mindmap/list";
import {
  copiesAsText,
  copyBranches,
  descendantIds,
  moveBeside,
  moveByOne,
  moveInto,
  placeBranches,
  visibleInOrder,
  withMoves,
  type Branch,
  type NodeCopy,
} from "./mindmap/tree";
import MirrorBar from "./MirrorBar";
import NodeToolbar, { type ToolbarMode } from "./NodeToolbar";
import SearchField, { type SearchResult } from "./SearchField";
import SplitHandle, { SPLIT_DEFAULT, type SplitDir } from "./SplitHandle";
import TaskDrawer, { type TaskPatchBody } from "./TaskDrawer";
import { useAppData, type MutationResult, type ToastAction } from "./useAppData";
import { usePaneFullscreen } from "./usePaneFullscreen";

// three.js nur im Browser laden – das hält das erste Bundle klein.
const MindmapCanvas = dynamic(() => import("./mindmap/MindmapCanvas"), {
  ssr: false,
  loading: () => <div className="stage-loading">Mindmap wird geladen …</div>,
});

type View = "split" | "mindmap" | "board" | "boards";

const VIEWS: { id: View; label: string }[] = [
  { id: "boards", label: "Boards" },
  { id: "board", label: "Board" },
  { id: "mindmap", label: "Mindmap" },
  { id: "split", label: "Split-View" },
];

const SPLIT_DIRS: { id: SplitDir; label: string; title: string; Icon: typeof SplitIcon }[] = [
  { id: "row", label: "Nebeneinander", title: "Mindmap und Board nebeneinander", Icon: SplitIcon },
  { id: "column", label: "Untereinander", title: "Mindmap oben, Board darunter", Icon: SplitRowsIcon },
];

const MODES: { id: BoardMode; label: string }[] = [
  { id: "einzeln", label: "Einzeln" },
  { id: "ebenen", label: "Ebenen" },
  { id: "gestapelt", label: "Gestapelt" },
];

const DRAG_THRESHOLD = 6;

/** Stabile Funktion, die immer die neueste Version von fn aufruft (für Props und Listener). */
function useStableCallback<A extends unknown[], R>(fn: (...args: A) => R): (...args: A) => R {
  const ref = useRef(fn);
  useLayoutEffect(() => {
    ref.current = fn;
  });
  return useCallback((...args: A) => ref.current(...args), []);
}

/** Anteil der Kartenhöhe oben bzw. unten, in dem ein gezogener Knoten davor bzw. danach eingereiht wird. */
const EDGE_ZONE = 0.3;

function nextSiblingPosition(nodes: MindNode[], boardId: number, parentId: number | null) {
  let max = 0;
  for (const n of nodes) {
    if (n.boardId === boardId && n.parentId === parentId) max = Math.max(max, n.position);
  }
  return max + 1;
}

/** Knoten, der nach der Änderung mit dem Task verknüpft ist, mit dem neuen Titel des Tasks. */
function renameLinkedNode(s: AppState, taskId: number, patch: TaskPatchBody): MindNode[] {
  const task = s.tasks.find((t) => t.id === taskId);
  if (!task || patch.title === undefined) return s.nodes;
  let nodeId = patch.nodeId !== undefined ? patch.nodeId : task.nodeId;
  // Board gewechselt ohne neue Verknüpfung: der Server löst die alte.
  if (patch.nodeId === undefined && patch.boardId !== undefined && patch.boardId !== task.boardId) nodeId = null;
  const title = patch.title;
  return nodeId === null ? s.nodes : s.nodes.map((n) => (n.id === nodeId ? { ...n, title } : n));
}

// Temporäre (negative) IDs nach dem Anlegen lokal durch die echten ersetzen.
type NewIds = ReadonlyMap<number, number>;

function remapIds(ids: readonly number[], newIds: NewIds): readonly number[] {
  return ids.some((id) => newIds.has(id)) ? ids.map((id) => newIds.get(id) ?? id) : ids;
}

function remapTask(s: AppState, from: number, to: number): AppState {
  if (!s.tasks.some((t) => t.id === from)) return s;
  return { ...s, tasks: s.tasks.map((t) => (t.id === from ? { ...t, id: to } : t)) };
}

function remapNodes(s: AppState, newIds: NewIds): AppState {
  if (!s.nodes.some((n) => newIds.has(n.id))) return s;
  const now = (id: number) => newIds.get(id) ?? id;
  return {
    ...s,
    nodes: s.nodes.map((n) =>
      newIds.has(n.id) || (n.parentId !== null && newIds.has(n.parentId))
        ? { ...n, id: now(n.id), parentId: n.parentId === null ? null : now(n.parentId) }
        : n,
    ),
    links: s.links.map((l) =>
      newIds.has(l.fromId) || newIds.has(l.toId) ? { ...l, fromId: now(l.fromId), toId: now(l.toId) } : l,
    ),
    tasks: s.tasks.map((t) => (t.nodeId !== null && newIds.has(t.nodeId) ? { ...t, nodeId: now(t.nodeId) } : t)),
  };
}

function remapLink(s: AppState, from: number, to: number): AppState {
  if (!s.links.some((l) => l.id === from)) return s;
  return { ...s, links: s.links.map((l) => (l.id === from ? { ...l, id: to } : l)) };
}

function remapBoard(s: AppState, from: number, to: number): AppState {
  if (!s.boards.some((b) => b.id === from)) return s;
  return {
    ...s,
    boards: s.boards.map((b) => (b.id === from ? { ...b, id: to } : b)),
    nodes: s.nodes.map((n) => (n.boardId === from ? { ...n, boardId: to } : n)),
    tasks: s.tasks.map((t) => (t.boardId === from ? { ...t, boardId: to } : t)),
  };
}

function ghostTransform(d: DragState, x: number, y: number) {
  return d.kind === "task"
    ? `translate3d(${Math.round(x - d.offsetX)}px, ${Math.round(y - d.offsetY)}px, 0)`
    : `translate3d(${Math.round(x + 14)}px, ${Math.round(y + 12)}px, 0)`;
}

function FullscreenButton({ on, onEnter, onExit }: { on: boolean; onEnter: () => void; onExit: () => void }) {
  return (
    <button
      type="button"
      className={`btn btn-sm${on ? " btn-full-exit" : ""}`}
      onClick={on ? onExit : onEnter}
      title={on ? "Vollbild beenden (Esc)" : "Diesen Bereich im Vollbild zeigen"}
    >
      {on ? <ShrinkIcon size={14} /> : <ExpandIcon size={14} />}
      {on ? "Vollbild beenden" : "Vollbild"}
    </button>
  );
}

/** So viele Treffer zeigt die Mindmap-Suche in ihrer Liste. */
const MAX_RESULTS = 8;

function plural(n: number, one: string, many: string) {
  return `${n} ${n === 1 ? one : many}`;
}

/** Meldung, nachdem mehrere Knoten in einer Spalte abgelegt wurden. */
function droppedTasksMessage(created: number, moved: number, column: string) {
  if (moved === 0) return `${plural(created, "Task", "Tasks")} in ${column} angelegt`;
  if (created === 0) return `${plural(moved, "Task", "Tasks")} → ${column}`;
  return `${plural(created, "Task", "Tasks")} in ${column} angelegt, ${plural(moved, "Task", "Tasks")} dorthin verschoben`;
}

/** Kopierte Knoten samt Unterknoten. Sie hängen nicht mehr am Original: Auch wenn es gelöscht ist, lassen sie sich einfügen. */
interface CopiedNodes {
  copies: NodeCopy[];
  /** Die Originale und ihre schon eingefügten Kopien. Ist einer davon gewählt, kommt die nächste Kopie daneben statt darunter. */
  twins: readonly number[];
  /** So stehen sie als Text in der Zwischenablage (null: Der Browser hat das nicht erlaubt). */
  text: string | null;
}

/** So viele Punkte lassen sich auf einmal einfügen: Schutz vor einem versehentlich kopierten ganzen Dokument. */
const MAX_LIST = 200;

/** Schreibt in die Zwischenablage. Im Portal (iframe) ist der direkte Weg gesperrt, dort geht es über das copy-Ereignis. */
async function writeClipboard(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    let written = false;
    const onCopy = (e: ClipboardEvent) => {
      e.clipboardData?.setData("text/plain", text);
      e.preventDefault();
      written = true;
    };
    document.addEventListener("copy", onCopy);
    document.execCommand("copy");
    document.removeEventListener("copy", onCopy);
    return written;
  }
}

/** Was kopiert ist: «Titel» bzw. «3 Knoten». */
function copiedName(copies: readonly NodeCopy[]) {
  const tops = copies.filter((c) => c.under === null);
  return tops.length === 1 ? `«${clip(tops[0].title)}»` : `${tops.length} Knoten`;
}

function deletedNodeMessage(title: string, linked: Task[], withTasks: boolean) {
  const node = `Knoten «${title}»`;
  if (linked.length === 0) return `${node} gelöscht`;
  if (withTasks) {
    return linked.length === 1
      ? `${node} und Task «${linked[0].title}» gelöscht`
      : `${node} und ${plural(linked.length, "Task", "Tasks")} gelöscht`;
  }
  return linked.length === 1
    ? `${node} gelöscht – der Task bleibt im Board.`
    : `${node} gelöscht – die ${plural(linked.length, "Task", "Tasks")} bleiben im Board.`;
}

export default function Workspace({ user, initialState }: { user: SessionUser; initialState: AppState }) {
  const { state, mutate, refresh, setLocal, toast, toasts, dismissToast } = useAppData(initialState);

  // Ansicht und Ebenen merkt sich der Browser.
  const [storedView, setView] = useStored<View>("ib:view", '"split"');
  const [storedMode, setMode] = useStored<BoardMode>("ib:mode", '"ebenen"');
  const [storedHidden, setHiddenIds] = useStored<number[]>("ib:hidden", "[]");
  const [singleId, setSingleId] = useStored<number | null>("ib:single", "null");
  const [storedSplitDir, setSplitDir] = useStored<SplitDir>("ib:splitDir", '"row"');
  const [storedSplitSizes, setSplitSizes] = useStored<Partial<Record<SplitDir, number>>>("ib:splitSize", "{}");
  const view: View = VIEWS.some((v) => v.id === storedView) ? storedView : "split";
  const splitDir: SplitDir = storedSplitDir === "column" ? "column" : "row";
  const splitSizes = storedSplitSizes && typeof storedSplitSizes === "object" ? storedSplitSizes : {};
  const storedSplitSize = splitSizes[splitDir];
  const splitSize =
    typeof storedSplitSize === "number" && storedSplitSize >= 0.1 && storedSplitSize <= 0.9
      ? storedSplitSize
      : SPLIT_DEFAULT[splitDir];
  const mode: BoardMode = MODES.some((m) => m.id === storedMode) ? storedMode : "ebenen";

  // --- abgeleitete Daten -----------------------------------------------------------------

  const boards = useMemo(
    () => [...state.boards].sort((a, b) => a.position - b.position || a.id - b.id),
    [state.boards],
  );
  const boardById = useMemo(() => new Map(boards.map((b) => [b.id, b])), [boards]);
  const hidden = useMemo(
    () => new Set(Array.isArray(storedHidden) ? storedHidden.filter((id) => typeof id === "number") : []),
    [storedHidden],
  );
  const singleBoard = boards.find((b) => b.id === singleId) ?? boards.find((b) => !hidden.has(b.id)) ?? boards[0] ?? null;
  const visibleBoards = useMemo(
    () => (mode === "einzeln" ? (singleBoard ? [singleBoard] : []) : boards.filter((b) => !hidden.has(b.id))),
    [mode, singleBoard, boards, hidden],
  );
  const visibleIds = useMemo(() => new Set(visibleBoards.map((b) => b.id)), [visibleBoards]);
  const mindNodes = useMemo(() => state.nodes.filter((n) => visibleIds.has(n.boardId)), [state.nodes, visibleIds]);
  const mindTasks = useMemo(() => state.tasks.filter((t) => visibleIds.has(t.boardId)), [state.tasks, visibleIds]);
  const nodeById = useMemo(() => new Map(state.nodes.map((n) => [n.id, n])), [state.nodes]);
  const nodeTitles = useMemo(() => new Map(state.nodes.map((n) => [n.id, n.title])), [state.nodes]);
  const linkById = useMemo(() => new Map(state.links.map((l) => [l.id, l])), [state.links]);
  const taskById = useMemo(() => new Map(state.tasks.map((t) => [t.id, t])), [state.tasks]);
  const userNames = useMemo(() => new Map(state.users.map((u) => [u.id, u.displayName])), [state.users]);

  // Zugeklappte Mindmap-Knoten (pro Browser gespeichert, wie die übrigen Ansichts-Einstellungen).
  const [collapsedIds, setCollapsedIds] = useStored<number[]>("ib:collapsed", "[]");
  const collapsed = useMemo(() => new Set(collapsedIds), [collapsedIds]);
  /** Aufgeklappte Spiegelknoten, solange die Seite offen ist. */
  const [openMirrors, setOpenMirrors] = useState<ReadonlySet<string>>(new Set());
  /** Vorfahren eines Knotens, der nächste zuerst. */
  const ancestorsOf = (nodeId: number) => {
    const list: number[] = [];
    let cur = nodeById.get(nodeId);
    while (cur && cur.parentId !== null && !list.includes(cur.parentId)) {
      list.push(cur.parentId);
      cur = nodeById.get(cur.parentId);
    }
    return list;
  };
  /** Wo ein Knoten steht: «Board › Zweig». */
  const pathOf = (node: MindNode) => {
    const titles = ancestorsOf(node.id).map((id) => nodeById.get(id)?.title ?? "");
    return [...titles, boardById.get(node.boardId)?.title ?? ""].reverse().join(" › ");
  };
  /** Sichtbarer Stellvertreter: der oberste zugeklappte Vorfahre, sonst der Knoten selbst. */
  const visibleNodeId = (nodeId: number) => ancestorsOf(nodeId).findLast((id) => collapsed.has(id)) ?? nodeId;
  const taskByNode = useMemo(() => {
    const map = new Map<number, Task>();
    for (const t of state.tasks) if (t.nodeId !== null) map.set(t.nodeId, t);
    return map;
  }, [state.tasks]);

  // --- Suche -----------------------------------------------------------------------------

  const [mindQuery, setMindQuery] = useState("");
  const [taskQuery, setTaskQueryState] = useState("");
  /** Während der Suche angelegte oder verschobene Tasks bleiben sichtbar, auch wenn sie nicht passen. */
  const [pinnedTaskIds, setPinnedTaskIds] = useState<readonly number[]>([]);
  const setTaskQuery = (query: string) => {
    setTaskQueryState(query);
    setPinnedTaskIds([]);
  };

  const mindWords = useMemo(() => queryWords(mindQuery), [mindQuery]);
  const mindIndex = useMemo(() => state.nodes.map((node) => ({ node, key: searchKey(node.title) })), [state.nodes]);
  /** Knoten, die in einem sichtbaren Board als Spiegel stehen: Die Suche findet sie, auch wenn ihr Board ausgeblendet ist. */
  const mirroredIds = useMemo(() => {
    const ids = new Set<number>();
    const add = (key: string, nodeId: number) => {
      ids.add(nodeId);
      if (!openMirrors.has(key)) return;
      for (const n of state.nodes) if (n.parentId === nodeId) add(`${key}/${n.id}`, n.id);
    };
    for (const link of state.links) {
      const from = nodeById.get(link.fromId);
      if (from && visibleIds.has(from.boardId)) add(mirrorKey(link.id), link.toId);
    }
    return ids;
  }, [state.links, state.nodes, nodeById, visibleIds, openMirrors]);
  /** Treffer der Mindmap-Suche: Titel, die mit dem ersten Wort beginnen, zuerst, dann nach Board-Reihenfolge. */
  const mindMatches = useMemo(() => {
    if (mindWords.length === 0) return null;
    const rank = new Map(boards.map((b, i) => [b.id, i]));
    const first = mindWords[0];
    return mindIndex
      .filter((e) => (visibleIds.has(e.node.boardId) || mirroredIds.has(e.node.id)) && matchesWords(e.key, mindWords))
      .sort(
        (a, b) =>
          Number(!a.key.startsWith(first)) - Number(!b.key.startsWith(first)) ||
          (rank.get(a.node.boardId) ?? 0) - (rank.get(b.node.boardId) ?? 0) ||
          a.node.title.localeCompare(b.node.title, "de-CH"),
      )
      .map((e) => e.node);
  }, [mindIndex, mindWords, boards, visibleIds, mirroredIds]);
  /** Karten, die in der Mindmap hell bleiben. Liegt ein Treffer in einem zugeklappten Ast, ist es dessen sichtbarer Knoten. */
  const mindSearchKeys = useMemo(() => {
    if (!mindMatches) return null;
    const keys = new Set<string>();
    for (const n of mindMatches) {
      let shown = n.id;
      const seen = new Set<number>();
      let cur = nodeById.get(n.id);
      while (cur && cur.parentId !== null && !seen.has(cur.parentId)) {
        seen.add(cur.parentId);
        if (collapsed.has(cur.parentId)) shown = cur.parentId;
        cur = nodeById.get(cur.parentId);
      }
      keys.add(nodeKey(shown));
      keys.add(originKey(n.id));
    }
    return keys;
  }, [mindMatches, nodeById, collapsed]);

  const taskWords = useMemo(() => queryWords(taskQuery), [taskQuery]);
  /** Tasks, die das Board während der Suche zeigt (null = es wird nicht gesucht). */
  const shownTaskIds = useMemo(() => {
    if (taskWords.length === 0) return null;
    const pinned = new Set(pinnedTaskIds);
    const ids = new Set<number>();
    for (const t of state.tasks) {
      const assignee = t.assigneeId !== null ? userNames.get(t.assigneeId) : null;
      if (pinned.has(t.id) || matchesWords(taskSearchKey(t, assignee), taskWords)) ids.add(t.id);
    }
    return ids;
  }, [state.tasks, taskWords, pinnedTaskIds, userNames]);
  const boardTasks = useMemo(
    () => (shownTaskIds ? state.tasks.filter((t) => shownTaskIds.has(t.id)) : state.tasks),
    [state.tasks, shownTaskIds],
  );

  // --- UI-Zustand ------------------------------------------------------------------------

  const [selected, setSelected] = useState<MindSelection | null>(null);
  const [toolbar, setToolbar] = useState<{ mode: ToolbarMode; key: number }>({ mode: "menu", key: 0 });
  /** Markierte Knoten einer Mindmap, die sich zusammen verschieben lassen. Daneben ist nie ein Knoten gewählt. */
  const [markedIds, setMarkedIds] = useState<readonly number[]>([]);
  /** Markier-Modus: Klicken markiert auch ohne Shift (z. B. auf dem Handy). */
  const [markMode, setMarkMode] = useState(false);
  /** Verbinden: Von diesem Knoten geht die Verbindung aus, der nächste Klick auf einen Knoten wählt das Ziel. */
  const [linkFrom, setLinkFrom] = useState<number | null>(null);
  /** Der Zettel «Claude-Input» gehört zu diesem Knoten. Zu sehen ist er, solange der Knoten gewählt ist. */
  const [noteNodeId, setNoteNodeId] = useState<number | null>(null);
  /** Von Hand geänderte Texte der Zettel, je Knoten. Sie bleiben, solange die Seite offen ist. */
  const [noteDrafts, setNoteDrafts] = useState<ReadonlyMap<number, NoteDraft | undefined>>(new Map());
  /** Zum Einfügen bereit, bis etwas anderes kopiert wird oder die Seite neu lädt. */
  const [copied, setCopied] = useState<CopiedNodes | null>(null);
  /** Karten zum zuletzt Eingefügten: Die Ansicht rückt nach, falls sie ausserhalb liegen. */
  const [pastedKeys, setPastedKeys] = useState<readonly string[]>([]);
  const [hoverMind, setHoverMind] = useState<MindSelection | null>(null);
  const [hoverTaskId, setHoverTaskId] = useState<number | null>(null);
  const [flashTaskIds, setFlashTaskIds] = useState<readonly number[]>([]);
  const [drawer, setDrawer] = useState<{ taskId: number; key: number } | null>(null);
  const [boardDialog, setBoardDialog] = useState<{ boardId: number | null } | null>(null);
  const [accountOpen, setAccountOpen] = useState(false);
  const [drag, setDragState] = useState<DragState | null>(null);
  const full = usePaneFullscreen();

  const mindRef = useRef<MindmapHandle | null>(null);
  const splitRef = useRef<HTMLDivElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  const noteRef = useRef<HTMLDivElement>(null);
  const ghostRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<DragState | null>(null);
  const dragCleanup = useRef<(() => void) | null>(null);
  const idMap = useRef(new Map<number, number>());
  const tempSeq = useRef(0);
  const flashTimer = useRef<number | undefined>(undefined);
  /** Verbindung, zu deren Spiegel zuletzt gesprungen wurde. */
  const lastMirror = useRef<number | null>(null);

  const activeSelection = useMemo<MindSelection | null>(() => {
    if (!selected || !visibleIds.has(selected.boardId)) return null;
    if (selected.kind === "root") return selected;
    if (selected.kind === "mirror" && !linkById.has(selected.linkId)) return null;
    return nodeById.has(selected.nodeId) ? selected : null;
  }, [selected, visibleIds, nodeById, linkById]);
  const linkSource = linkFrom !== null ? nodeById.get(linkFrom) : undefined;

  /** Markierte Knoten von oben nach unten. Ausgeblendete und zugeklappte zählen nicht. */
  const marked = useMemo(() => {
    const ids = new Set(markedIds);
    const boardId = state.nodes.find((n) => ids.has(n.id) && visibleIds.has(n.boardId))?.boardId;
    return boardId === undefined ? [] : visibleInOrder(state.nodes, boardId, ids, collapsed);
  }, [state.nodes, markedIds, visibleIds, collapsed]);
  const markedKeys = useMemo(() => new Set(marked.map((n) => nodeKey(n.id))), [marked]);
  const marking = markMode || marked.length > 0;
  /** Knoten, die Alt+↑/↓ und die Pfeile der Leisten verschieben: alle markierten oder der gewählte. */
  const stepIds =
    marked.length > 0 ? marked.map((n) => n.id) : activeSelection?.kind === "node" ? [activeSelection.nodeId] : [];
  /** Knoten, die sich kopieren lassen: dieselben, bei einem Spiegel das Original. */
  const copyIds = activeSelection?.kind === "mirror" ? [activeSelection.nodeId] : stepIds;

  // Verknüpfung sichtbar machen: Karte ↔ Knoten.
  const hoverTask = hoverTaskId !== null ? taskById.get(hoverTaskId) : undefined;
  const highlightKey = hoverTask && hoverTask.nodeId !== null ? nodeKey(visibleNodeId(hoverTask.nodeId)) : null;
  const focusCard = hoverMind && hoverMind.kind !== "root" ? hoverMind : activeSelection;
  const focusNodeId = focusCard && focusCard.kind !== "root" ? focusCard.nodeId : null;
  const highlightTaskId = focusNodeId !== null ? (taskByNode.get(focusNodeId)?.id ?? null) : null;

  const noteNode =
    noteNodeId !== null && activeSelection?.kind === "node" && activeSelection.nodeId === noteNodeId
      ? nodeById.get(noteNodeId)
      : undefined;
  const noteInput = useMemo(() => (noteNode ? claudeInputOf(state, noteNode.id) : null), [state, noteNode]);

  const drawerTask = drawer ? taskById.get(drawer.taskId) : undefined;
  const dialogBoard = boardDialog?.boardId != null ? (boardById.get(boardDialog.boardId) ?? null) : null;

  useEffect(() => () => window.clearTimeout(flashTimer.current), []);

  useEffect(() => {
    if (pastedKeys.length > 0) mindRef.current?.panTo(pastedKeys);
  }, [pastedKeys]);

  const dragging = drag !== null;
  useEffect(() => {
    document.body.classList.toggle("is-dragging", dragging);
    return () => document.body.classList.remove("is-dragging");
  }, [dragging]);

  // --- kleine Helfer ---------------------------------------------------------------------

  const nextTempId = () => {
    tempSeq.current -= 1;
    return tempSeq.current;
  };
  /** Echte ID zu einer temporären – erst beim Senden auflösen, die Anfragen laufen nacheinander. */
  const real = (id: number) => idMap.current.get(id) ?? id;
  const stamp = () => ({ updatedAt: new Date().toISOString(), updatedBy: user.displayName });

  const flash = (...taskIds: number[]) => {
    if (taskWords.length > 0) setPinnedTaskIds((ids) => [...new Set([...ids, ...taskIds])]);
    window.clearTimeout(flashTimer.current);
    setFlashTaskIds(taskIds);
    flashTimer.current = window.setTimeout(() => setFlashTaskIds([]), 1700);
  };

  const openToolbar = (nextMode: ToolbarMode) => setToolbar((t) => ({ mode: nextMode, key: t.key + 1 }));

  /** Wählt eine Karte (null: nichts) mit frischer Leiste, beendet Markieren und Verbinden und schliesst den Zettel. */
  const select = (sel: MindSelection | null) => {
    setSelected(sel);
    openToolbar("menu");
    setMarkedIds((ids) => (ids.length > 0 ? [] : ids));
    setMarkMode(false);
    setLinkFrom(null);
    setNoteNodeId(null);
  };

  const setDrag = (next: DragState | null) => {
    dragRef.current = next;
    setDragState(next);
  };

  /** Liste einer Spalte so, wie das Kanban sie zeigt (ohne den gezogenen Task). */
  const columnList = (status: Status, lane: number | null, excludeId?: number) =>
    sortTasks(
      state.tasks.filter(
        (t) =>
          t.status === status && t.id !== excludeId && (lane !== null ? t.boardId === lane : visibleIds.has(t.boardId)),
      ),
    );

  /** Sorgt dafür, dass ein Board sichtbar ist (Ebene einblenden bzw. im Einzelmodus wählen). */
  const reveal = (boardId: number, need: "mindmap" | "board") => {
    if (mode === "einzeln") {
      if (singleBoard?.id !== boardId) setSingleId(boardId);
    } else if (hidden.has(boardId)) {
      setHiddenIds([...hidden].filter((id) => id !== boardId));
    }
    if (view === "boards" || (need === "mindmap" && view === "board") || (need === "board" && view === "mindmap")) {
      setView("split");
    }
  };

  const adoptTask = useStableCallback((from: number, to: number) => {
    const newIds: NewIds = new Map([[from, to]]);
    setLocal((s) => remapTask(s, from, to));
    setDrawer((d) => (d && d.taskId === from ? { ...d, taskId: to } : d));
    setFlashTaskIds((ids) => remapIds(ids, newIds));
    setPinnedTaskIds((ids) => remapIds(ids, newIds));
  });

  const adoptNodes = useStableCallback((newIds: NewIds) => {
    const now = (id: number) => newIds.get(id) ?? id;
    setLocal((s) => remapNodes(s, newIds));
    if (collapsedIds.some((id) => newIds.has(id))) setCollapsedIds(collapsedIds.map(now));
    setSelected((sel) => (sel && sel.kind !== "root" && newIds.has(sel.nodeId) ? { ...sel, nodeId: now(sel.nodeId) } : sel));
    setMarkedIds((ids) => remapIds(ids, newIds));
    setLinkFrom((id) => (id === null ? null : now(id)));
    setNoteNodeId((id) => (id === null ? null : now(id)));
    setNoteDrafts((drafts) => new Map([...drafts].map(([id, draft]) => [now(id), draft])));
    setCopied((c) => c && { ...c, twins: remapIds(c.twins, newIds) });
    const d = dragRef.current;
    if (d?.kind === "node" && d.nodeIds.some((id) => newIds.has(id))) setDrag({ ...d, nodeIds: remapIds(d.nodeIds, newIds) });
  });

  const adoptLink = useStableCallback((from: number, to: number) => {
    const temp = mirrorKey(from);
    const realKey = (key: string) =>
      key === temp || key.startsWith(`${temp}/`) ? mirrorKey(to) + key.slice(temp.length) : key;
    setLocal((s) => remapLink(s, from, to));
    setOpenMirrors((keys) => new Set([...keys].map(realKey)));
    setSelected((sel) => (sel?.kind === "mirror" && sel.linkId === from ? { ...sel, linkId: to, key: realKey(sel.key) } : sel));
  });

  const adoptBoard = useStableCallback((from: number, to: number) => {
    setLocal((s) => remapBoard(s, from, to));
    if (singleId === from) setSingleId(to);
    setSelected((sel) => (sel && sel.boardId === from ? { ...sel, boardId: to } : sel));
  });

  // --- Änderungen (optimistisch, Server-Antwort gleicht ab) -----------------------------

  /** assigneeId: Tasks aus der Mindmap gehören der angemeldeten Person (im Task änderbar). */
  const createTask = (input: {
    boardId: number;
    nodeId: number | null;
    title: string;
    status: Status;
    position: number;
    assigneeId: number | null;
  }) => {
    const temp = nextTempId();
    const optimistic: Task = { id: temp, description: "", dueDate: null, checklist: [], doneAt: null, ...input, ...stamp() };
    void mutate<Task>(
      (s) => ({ ...s, tasks: [...s.tasks, optimistic] }),
      async () => {
        const res = await api<MutationResult<Task>>("POST", "/api/tasks", {
          ...input,
          boardId: real(input.boardId),
          nodeId: input.nodeId === null ? null : real(input.nodeId),
        });
        if (res.item) idMap.current.set(temp, res.item.id);
        return res;
      },
    ).then((item) => {
      if (item) adoptTask(temp, item.id);
    });
    return temp;
  };

  /** Ändert einen Task; ein neuer Titel gilt auch für den verknüpften Knoten der Mindmap (wie auf dem Server). */
  const patchTask = (id: number, patch: TaskPatchBody) => {
    void mutate<Task>(
      (s) => ({
        ...s,
        nodes: patch.title === undefined ? s.nodes : renameLinkedNode(s, id, patch),
        tasks: s.tasks.map((t) => {
          if (t.id !== id) return t;
          const next: Task = { ...t, ...patch, ...stamp() };
          if (next.status !== t.status) next.doneAt = null;
          // Board gewechselt: die Verknüpfung zur alten Mindmap löst der Server ebenfalls.
          if (patch.boardId !== undefined && patch.boardId !== t.boardId && patch.nodeId === undefined) next.nodeId = null;
          return next;
        }),
      }),
      () =>
        api<MutationResult<Task>>("PATCH", `/api/tasks/${real(id)}`, {
          ...patch,
          ...(patch.nodeId != null ? { nodeId: real(patch.nodeId) } : {}),
          ...(patch.boardId !== undefined ? { boardId: real(patch.boardId) } : {}),
        }),
    );
  };

  const deleteTask = (id: number) => {
    const title = taskById.get(id)?.title;
    setDrawer((d) => (d?.taskId === id ? null : d));
    void mutate(
      (s) => ({ ...s, tasks: s.tasks.filter((t) => t.id !== id) }),
      () => api<MutationResult<never>>("DELETE", `/api/tasks/${real(id)}`),
    );
    toast(`Task «${title ?? ""}» gelöscht`);
  };

  // --- Zu- und Aufklappen ------------------------------------------------------------------

  const storeCollapsed = (ids: number[]) => setCollapsedIds([...new Set(ids)].filter((id) => nodeById.has(id)));

  /** Klappt die Vorfahren auf (mit self auch den Knoten selbst), damit der Knoten bzw. seine Unterknoten sichtbar sind. */
  const expandTo = (nodeId: number, self = false) => {
    const open = new Set(ancestorsOf(nodeId));
    if (self) open.add(nodeId);
    if (collapsedIds.some((id) => open.has(id))) storeCollapsed(collapsedIds.filter((id) => !open.has(id)));
  };

  const toggleFold = (nodeId: number) => {
    if (collapsed.has(nodeId)) {
      storeCollapsed(collapsedIds.filter((id) => id !== nodeId));
      return;
    }
    if (!state.nodes.some((n) => n.parentId === nodeId) && !state.links.some((l) => l.fromId === nodeId)) return;
    storeCollapsed([...collapsedIds, nodeId]);
    // Eine Auswahl im zugeklappten Ast geht auf den zugeklappten Knoten über.
    const sel = activeSelection;
    if (!sel || sel.kind === "root") return;
    const from = sel.kind === "mirror" ? linkById.get(sel.linkId)?.fromId : nodeById.get(sel.nodeId)?.parentId;
    if (from == null || (from !== nodeId && !ancestorsOf(from).includes(nodeId))) return;
    setSelected({ kind: "node", nodeId, boardId: sel.boardId });
    openToolbar("menu");
  };

  /** Zeigt unter einem Spiegel auch die Unterknoten des Originals oder blendet sie wieder aus. */
  const toggleMirror = (sel: MirrorSelection) => {
    const next = new Set(openMirrors);
    if (!next.delete(sel.key)) next.add(sel.key);
    else setSelected((cur) => (cur?.kind === "mirror" && cur.key.startsWith(`${sel.key}/`) ? sel : cur));
    setOpenMirrors(next);
  };

  /** Knoten anlegen; optional gleich einen Task damit verknüpfen. */
  const createNode = (boardId: number, parentId: number | null, title: string, linkTaskId?: number) => {
    if (parentId !== null) expandTo(parentId, true);
    const temp = nextTempId();
    const position = nextSiblingPosition(state.nodes, boardId, parentId);
    const node: MindNode = { id: temp, boardId, parentId, title, position, addedAt: null, todo: null, todoDoneAt: null };
    void mutate<MindNode>(
      (s) => ({
        ...s,
        nodes: [...s.nodes, node],
        tasks:
          linkTaskId === undefined
            ? s.tasks
            : s.tasks.map((t) => (t.id === linkTaskId ? { ...t, nodeId: temp, boardId, ...stamp() } : t)),
      }),
      async () => {
        const res = await api<MutationResult<MindNode>>("POST", "/api/nodes", {
          boardId: real(boardId),
          parentId: parentId === null ? null : real(parentId),
          title,
        });
        if (!res.item) return res;
        idMap.current.set(temp, res.item.id);
        if (linkTaskId === undefined) return res;
        const linked = await api<MutationResult<Task>>("PATCH", `/api/tasks/${real(linkTaskId)}`, {
          nodeId: res.item.id,
          boardId: real(boardId),
        });
        return { state: linked.state, item: res.item };
      },
    ).then((item) => {
      if (item) adoptNodes(new Map([[temp, item.id]]));
    });
  };

  /** Benennt einen Knoten um; ein verknüpfter Task bekommt denselben Namen (auch auf dem Server). */
  const renameNode = (id: number, title: string) => {
    void mutate(
      (s) => ({
        ...s,
        nodes: s.nodes.map((n) => (n.id === id ? { ...n, title } : n)),
        tasks: s.tasks.map((t) => (t.nodeId === id && t.title !== title ? { ...t, title, ...stamp() } : t)),
      }),
      () => api<MutationResult<never>>("PATCH", `/api/nodes/${real(id)}`, { title }),
    );
  };

  /** Setzt Knoten an ihre neuen Stellen, alle in einem Schritt. */
  const applyMoves = (moves: NodeMove[]) => {
    if (moves.length === 0) return;
    void mutate(
      (s) => ({ ...s, nodes: withMoves(s.nodes, moves) }),
      () =>
        api<MutationResult<never>>("PATCH", "/api/nodes", {
          moves: moves.map((m) => ({
            ...m,
            id: real(m.id),
            ...(m.parentId != null ? { parentId: real(m.parentId) } : {}),
          })),
        }),
    );
  };

  /** Lassen sich die gewählten bzw. markierten Knoten unter ihren Geschwistern nach oben (-1) bzw. unten (1) schieben? */
  const canStep = (dir: -1 | 1) => moveByOne(state.nodes, stepIds, dir).length > 0;
  const step = (dir: -1 | 1) => applyMoves(moveByOne(state.nodes, stepIds, dir));

  /** Löscht einen Knoten samt Unterknoten; verknüpfte Tasks werden mitgelöscht oder bleiben unverknüpft im Board. */
  const removeNode = (id: number, withTasks: boolean) => {
    void mutate(
      (s) => {
        const gone = descendantIds(s.nodes, id).add(id);
        const linkedToGone = (t: Task) => t.nodeId !== null && gone.has(t.nodeId);
        return {
          ...s,
          nodes: s.nodes.filter((n) => !gone.has(n.id)),
          links: s.links.filter((l) => !gone.has(l.fromId) && !gone.has(l.toId)),
          tasks: withTasks
            ? s.tasks.filter((t) => !linkedToGone(t))
            : s.tasks.map((t) => (linkedToGone(t) ? { ...t, nodeId: null } : t)),
        };
      },
      () => api<MutationResult<never>>("DELETE", `/api/nodes/${real(id)}${withTasks ? "?tasks=delete" : ""}`),
    );
  };

  const deleteNode = (id: number, withTasks: boolean) => {
    const title = nodeById.get(id)?.title ?? "";
    const subtree = descendantIds(state.nodes, id).add(id);
    const linked = state.tasks.filter((t) => t.nodeId !== null && subtree.has(t.nodeId));
    select(null);
    if (withTasks) {
      const ids = new Set(linked.map((t) => t.id));
      setDrawer((d) => (d && ids.has(d.taskId) ? null : d));
    }
    removeNode(id, withTasks);
    toast(deletedNodeMessage(title, linked, withTasks));
  };

  // --- Kopieren und Einfügen -----------------------------------------------------------------

  /** Kopiert die gewählten bzw. markierten Knoten mit ihren Unterknoten. Tasks und Verbindungen bleiben beim Original. */
  const copyNodes = () => {
    const copies = copyBranches(state.nodes, copyIds);
    const twins = copies.filter((c) => c.under === null).map((c) => c.id);
    if (twins.length === 0) return;
    const text = copiesAsText(copies);
    setCopied({ copies, twins, text });
    // Der nächste Klick wählt das Ziel, statt es zu markieren.
    setMarkMode(false);
    // Damit lässt sich der Zweig auch ausserhalb der Mindmap einfügen, als Text. Und beim Einfügen zeigt der Text, ob
    // seither etwas anderes kopiert wurde.
    void writeClipboard(text).then((written) => {
      if (!written) setCopied((c) => (c?.copies === copies ? { ...c, text: null } : c));
    });
    const below = copies.length - twins.length;
    toast(
      `${copiedName(copies)}${below > 0 ? ` mit ${below} Unterknoten` : ""} kopiert. Ziel anklicken, dann «Einfügen».`,
      "ok",
    );
  };

  /** Knoten, unter den Eingefügtes kommt: der gewählte bzw. markierte, bei einem Spiegel das Original. */
  const pasteTarget = () => {
    const selectedId = activeSelection && activeSelection.kind !== "root" ? activeSelection.nodeId : undefined;
    return marked.at(-1) ?? (selectedId === undefined ? undefined : nodeById.get(selectedId));
  };

  /**
   * Legt mehrere Knoten samt Unterknoten in einem Schritt an und liefert ihre vorläufigen IDs. Der Zweig, in den sie
   * kommen, geht auf. folded: Stellen der Knoten, die zugeklappt beginnen.
   */
  const insertBranches = (
    branches: readonly Branch[],
    place: { boardId: number; parentId: number | null; afterId?: number },
    folded: readonly number[] = [],
  ) => {
    const { boardId, parentId } = place;
    const ids = branches.map(() => nextTempId());
    const nodes = placeBranches(state.nodes, branches, ids, place);
    const open = parentId === null ? [] : [parentId, ...ancestorsOf(parentId)];
    setCollapsedIds([
      ...collapsedIds.filter((id) => nodeById.has(id) && !open.includes(id)),
      ...folded.map((i) => ids[i]),
    ]);

    void mutate<number[]>(
      (s) => ({ ...s, nodes: [...s.nodes, ...nodes] }),
      async () => {
        const res = await api<MutationResult<number[]>>("POST", "/api/nodes", {
          boardId: real(boardId),
          parentId: parentId === null ? null : real(parentId),
          nodes: nodes.map(({ title, position }, i) => ({ under: branches[i].under, title, position })),
        });
        res.item?.forEach((id, i) => idMap.current.set(ids[i], id));
        return res;
      },
    ).then((item) => {
      if (item) adoptNodes(new Map(item.map((id, i) => [ids[i], id])));
    });
    return ids;
  };

  /**
   * Fügt die kopierten Knoten unter dem gewählten Knoten ein (bei einem Spiegel unter dem Original), ohne Auswahl direkt
   * am Board. Neben dem Original oder einer früheren Kopie kommen sie gleich danach.
   */
  const pasteNodes = () => {
    if (!copied) return;
    const { copies, twins } = copied;
    if (marked.length > 1 && marked.some((n) => !twins.includes(n.id))) {
      toast("Zum Einfügen bitte nur einen Knoten wählen.");
      return;
    }
    const target = pasteTarget();
    const boardId = target?.boardId ?? activeSelection?.boardId ?? hoverMind?.boardId ?? visibleBoards[0]?.id;
    if (boardId === undefined) return;
    const beside = target !== undefined && twins.includes(target.id);
    const parentId = beside ? target.parentId : (target?.id ?? null);
    // Was im Original zugeklappt ist, ist es auch in der Kopie.
    const folded = copies.flatMap((c, i) => (collapsed.has(c.id) && copies.some((d) => d.under === i) ? [i] : []));
    const ids = insertBranches(copies, { boardId, parentId, afterId: beside ? target.id : undefined }, folded);
    const tops = ids.filter((_, i) => copies[i].under === null);

    reveal(boardId, "mindmap");
    select(tops.length === 1 ? { kind: "node", nodeId: tops[0], boardId } : null);
    if (tops.length > 1) setMarkedIds(tops);
    setCopied({ ...copied, twins: [...twins, ...tops] });
    setPastedKeys([nodeKey(tops[0])]);
    const what = tops.length === 1 ? `Kopie von ${copiedName(copies)}` : `${tops.length} Kopien`;
    const verb = `${beside ? "steh" : "häng"}${tops.length === 1 ? "t" : "en"}`;
    const where = beside ? "gleich danach" : `unter «${clip(target?.title ?? boardById.get(boardId)?.title ?? "")}»`;
    toast(`${what} ${verb} jetzt ${where}`, "ok", { label: "Rückgängig", run: () => undoPaste(ids) });
  };

  /**
   * Fügt kopierten Text unter dem gewählten Knoten bzw. der gewählten Wurzel ein, jeden Punkt als eigenen Knoten. Das Ziel
   * bleibt gewählt, so kommt eine weitere Liste an dieselbe Stelle.
   */
  const pasteList = (text: string) => {
    const { branches, shortened } = listToBranches(text);
    if (branches.length === 0) return;
    const target = pasteTarget();
    const boardId = target?.boardId ?? activeSelection?.boardId;
    if (boardId === undefined || marked.length > 1) {
      toast("Zum Einfügen bitte zuerst einen einzelnen Knoten anklicken.");
      return;
    }
    if (branches.length > MAX_LIST) {
      toast(`Der kopierte Text hat ${branches.length} Zeilen. Einfügen lassen sich höchstens ${MAX_LIST} auf einmal.`, "error");
      return;
    }
    const ids = insertBranches(branches, { boardId, parentId: target?.id ?? null });
    select(target ? { kind: "node", nodeId: target.id, boardId } : { kind: "root", boardId });
    setPastedKeys([target ? nodeKey(target.id) : rootKey(boardId), ...ids.map(nodeKey)]);
    const what = ids.length === 1 ? `«${clip(branches[0].title)}» hängt` : `${ids.length} neue Knoten hängen`;
    const cut = shortened > 0 ? `. ${plural(shortened, "Titel war", "Titel waren")} zu lang: auf ${TITLE_MAX} Zeichen gekürzt` : "";
    toast(`${what} jetzt unter «${clip(target?.title ?? boardById.get(boardId)?.title ?? "")}»${cut}`, "ok", {
      label: "Rückgängig",
      run: () => undoPaste(ids),
    });
  };

  /** Nimmt eingefügte Knoten wieder weg, solange darunter nichts anderes hängt. */
  const undoPaste = useStableCallback((ids: readonly number[]) => {
    const own = new Set(ids.map((id) => (nodeById.has(id) ? id : real(id))));
    const isOwn = (id: number | null) => id !== null && own.has(id);
    if (state.nodes.some((n) => isOwn(n.parentId) && !isOwn(n.id))) {
      toast("Das geht nicht mehr: Unter dem Eingefügten hängen inzwischen weitere Knoten.", "error");
      return;
    }
    for (const n of state.nodes) if (isOwn(n.id) && !isOwn(n.parentId)) removeNode(n.id, false);
    toast("Rückgängig gemacht");
  });

  // --- Verbindungen ------------------------------------------------------------------------

  const addLink = (fromId: number, toId: number) => {
    const temp = nextTempId();
    void mutate<NodeLink>(
      (s) => ({ ...s, links: [...s.links, { id: temp, fromId: real(fromId), toId: real(toId) }] }),
      async () => {
        const res = await api<MutationResult<NodeLink>>("POST", "/api/links", { fromId: real(fromId), toId: real(toId) });
        if (res.item) idMap.current.set(temp, res.item.id);
        return res;
      },
    ).then((item) => {
      if (item) adoptLink(temp, item.id);
    });
    return temp;
  };

  const removeLink = (id: number) => {
    void mutate(
      (s) => ({ ...s, links: s.links.filter((l) => l.id !== id && l.id !== real(id)) }),
      () => api<MutationResult<never>>("DELETE", `/api/links/${real(id)}`),
    );
  };

  const undo = (run: () => void): ToastAction => ({
    label: "Rückgängig",
    run: () => {
      run();
      toast("Rückgängig gemacht");
    },
  });

  /** «Verbinden» in der Knotenleiste: Der nächste Klick auf einen Knoten wählt das Ziel. */
  const startLinking = (nodeId: number) => {
    setLinkFrom(nodeId);
    setNoteNodeId(null);
    openToolbar("menu");
  };

  /** Ziel gewählt: Es steht jetzt als Spiegel unter dem Knoten, von dem die Verbindung ausgeht. */
  const connect = (from: MindNode, toId: number) => {
    setLinkFrom(null);
    const ends = [from.id, toId];
    if (state.links.some((l) => ends.includes(l.fromId) && ends.includes(l.toId))) {
      toast("Diese zwei Knoten sind schon verbunden.");
      return;
    }
    expandTo(from.id, true);
    const id = addLink(from.id, toId);
    const target = nodeById.get(toId)?.title ?? "";
    toast(`Verbunden: ${clip(from.title)} → ${clip(target)}`, "ok", undo(() => removeLink(id)));
  };

  const unlink = (linkId: number) => {
    const link = linkById.get(linkId);
    const from = link && nodeById.get(link.fromId);
    if (!from) return;
    removeLink(linkId);
    select({ kind: "node", nodeId: from.id, boardId: from.boardId });
    toast("Verbindung gelöst", "info", undo(() => addLink(link.fromId, link.toId)));
  };

  // --- Claude-Input ------------------------------------------------------------------------

  const editNote = (nodeId: number, draft: NoteDraft | undefined) =>
    setNoteDrafts((map) => new Map(map).set(nodeId, draft));

  const resetNote = (nodeId: number) => {
    const before = noteDrafts.get(nodeId);
    editNote(nodeId, undefined);
    toast("Text zurückgesetzt", "info", undo(() => editNote(nodeId, before)));
  };

  // --- Checkliste, Tasks und Boards ----------------------------------------------------------

  /** Task des nächsten darüberliegenden Knotens mit Task – wie beim Checklisten-Zeichen der Mindmap. */
  const parentTaskOf = (node: MindNode): Task | null => {
    const seen = new Set([node.id]);
    let id = node.parentId;
    while (id !== null && !seen.has(id)) {
      seen.add(id);
      const task = taskByNode.get(id);
      if (task) return task;
      id = nodeById.get(id)?.parentId ?? null;
    }
    return null;
  };

  /** Trägt einen Unterknoten als Checklistenpunkt in den übergeordneten Task ein (nur einmal). */
  const addToParentChecklist = (nodeId: number) => {
    const node = nodeById.get(nodeId);
    const parent = node ? parentTaskOf(node) : null;
    if (!node || !parent) return;
    flash(parent.id);
    const existing = findChecklistItem(parent, node.title);
    if (existing) {
      toast(`«${node.title}» steht schon in der Checkliste von «${parent.title}»${existing.done ? " und ist abgehakt" : ""}.`);
      return;
    }
    patchTask(parent.id, { checklist: [...parent.checklist, { id: newId(), text: node.title, done: false }] });
    toast(`«${node.title}» ist jetzt ein Checklistenpunkt von «${parent.title}»`, "ok");
  };

  /** Kennzeichnet einen Knoten als Knoten-Task, hakt ihn ab oder nimmt das Kästchen weg. Ins Board kommt nichts. */
  const setTodo = (nodeId: number, todo: NodeTodo | null) => {
    void mutate(
      (s) => ({ ...s, nodes: s.nodes.map((n) => (n.id === nodeId ? { ...n, todo, todoDoneAt: null } : n)) }),
      () => api<MutationResult<never>>("PATCH", `/api/nodes/${real(nodeId)}`, { todo }),
    );
  };

  /** Ins Board stellen. Ein abgehakter Knoten-Task ist auch dort erledigt. */
  const makeTask = (node: MindNode) => {
    const status: Status = node.todo === "done" ? "erledigt" : "ideen";
    const list = columnList(status, mode === "gestapelt" ? node.boardId : null);
    const id = createTask({
      boardId: node.boardId,
      nodeId: node.id,
      title: node.title,
      status,
      position: positionAt(list, list.length),
      assigneeId: user.id,
    });
    flash(id);
    toast(`Task «${node.title}» in ${STATUS_META[status].label} angelegt`, "ok");
  };

  const saveBoard = (boardId: number | null, values: BoardValues) => {
    setBoardDialog(null);
    if (boardId !== null) {
      void mutate(
        (s) => ({ ...s, boards: s.boards.map((b) => (b.id === boardId ? { ...b, ...values } : b)) }),
        () => api<MutationResult<never>>("PATCH", `/api/boards/${real(boardId)}`, values),
      );
      return;
    }
    const temp = nextTempId();
    const board: Board = {
      id: temp,
      title: values.title,
      letter: values.letter,
      color: values.color,
      position: Math.max(0, ...state.boards.map((b) => b.position)) + 1,
      updatedAt: new Date().toISOString(),
      createdBy: user.id,
      memberIds: [...new Set([...(values.memberIds ?? []), user.id])],
    };
    if (mode === "einzeln") setSingleId(temp);
    void mutate<Board>(
      (s) => ({ ...s, boards: [...s.boards, board] }),
      async () => {
        const res = await api<MutationResult<Board>>("POST", "/api/boards", values);
        if (res.item) idMap.current.set(temp, res.item.id);
        return res;
      },
    ).then((item) => {
      if (item) adoptBoard(temp, item.id);
    });
    toast(`Board «${values.title}» angelegt`, "ok");
  };

  const deleteBoard = (boardId: number) => {
    const title = boardById.get(boardId)?.title;
    setBoardDialog(null);
    void mutate(
      (s) => {
        const gone = new Set(s.nodes.filter((n) => n.boardId === boardId).map((n) => n.id));
        return {
          ...s,
          boards: s.boards.filter((b) => b.id !== boardId),
          nodes: s.nodes.filter((n) => !gone.has(n.id)),
          links: s.links.filter((l) => !gone.has(l.fromId) && !gone.has(l.toId)),
          tasks: s.tasks.filter((t) => t.boardId !== boardId),
        };
      },
      () => api<MutationResult<never>>("DELETE", `/api/boards/${real(boardId)}`),
    );
    toast(`Board «${title ?? ""}» gelöscht`);
  };

  // --- Navigation zwischen Mindmap und Board --------------------------------------------

  const openTask = useStableCallback((id: number) => {
    setDrawer((d) => ({ taskId: id, key: (d?.key ?? 0) + 1 }));
  });

  const showNode = useStableCallback((nodeId: number) => {
    const node = nodeById.get(nodeId);
    if (!node) return;
    expandTo(nodeId);
    reveal(node.boardId, "mindmap");
    full.switchTo("mindmap");
    // Beim Markieren und Verbinden nur hinspringen: So lassen sich auch gesuchte Knoten dazunehmen bzw. als Ziel wählen.
    if (!marking && !linkSource) select({ kind: "node", nodeId, boardId: node.boardId });
    window.setTimeout(() => mindRef.current?.focusNode(nodeId), 90);
  });

  /** Kette auf einer Karte: der Reihe nach zu den Spiegeln des Knotens. */
  const showNextMirror = (nodeId: number) => {
    const links = state.links.filter((l) => l.toId === nodeId);
    const index = (links.findIndex((l) => l.id === lastMirror.current) + 1) % links.length;
    const link = links[index];
    const from = link && nodeById.get(link.fromId);
    if (!from) return;
    lastMirror.current = link.id;
    expandTo(from.id, true);
    reveal(from.boardId, "mindmap");
    select({ kind: "mirror", key: mirrorKey(link.id), linkId: link.id, nodeId, boardId: from.boardId });
    window.setTimeout(() => mindRef.current?.focusMirror(link.id), 90);
    if (links.length > 1) toast(`Spiegel ${index + 1} von ${links.length}`);
  };

  const showTask = useStableCallback((taskId: number) => {
    const task = taskById.get(taskId);
    if (!task) return;
    reveal(task.boardId, "board");
    full.switchTo("board");
    flash(taskId);
    window.setTimeout(() => {
      document
        .querySelector(`[data-task-id="${taskId}"]`)
        ?.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "smooth" });
    }, 90);
  });

  const showBoardMindmap = useStableCallback((boardId: number) => {
    reveal(boardId, "mindmap");
    if (view !== "split") setView("mindmap");
    const empty = !state.nodes.some((n) => n.boardId === boardId);
    select({ kind: "root", boardId });
    openToolbar(empty ? "add" : "menu");
    window.setTimeout(() => mindRef.current?.focusBoard(boardId), 120);
  });

  const toggleHidden = useStableCallback((id: number) => {
    const next = new Set(hidden);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setHiddenIds([...next].filter((x) => boardById.has(x)));
  });

  const onChip = (boardId: number) => {
    if (mode === "einzeln") setSingleId(boardId);
    else toggleHidden(boardId);
  };

  const onQuickAdd = useStableCallback((boardId: number, status: Status, title: string) => {
    const list = columnList(status, mode === "gestapelt" ? boardId : null);
    const id = createTask({ boardId, nodeId: null, title, status, position: positionAt(list, list.length), assigneeId: null });
    flash(id);
  });

  const logout = useStableCallback(async () => {
    try {
      await api("POST", "/api/auth/logout");
    } catch {
      // Abmelden lokal trotzdem abschliessen.
    }
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- volle Navigation: ein Sitzungswechsel soll den ganzen Client-Zustand verwerfen
    window.location.assign("/login");
  });

  // --- Drag & Drop zwischen Mindmap und Board -------------------------------------------

  /** Neue Stellen der gezogenen Knoten, wenn man sie hier ablegt (leer: geht nicht oder ändert nichts). */
  const movesFor = (d: NodeDrag, sel: DropSelection, zone?: "before" | "after"): NodeMove[] => {
    // Knoten lassen sich nur innerhalb ihres Boards verschieben.
    if (sel.boardId !== d.boardId) return [];
    if (sel.kind === "root") return moveInto(state.nodes, d.nodeIds, null);
    return zone ? moveBeside(state.nodes, d.nodeIds, sel.nodeId, zone) : moveInto(state.nodes, d.nodeIds, sel.nodeId);
  };

  const computeTarget = (d: DragState, x: number, y: number): DropTarget | null => {
    const el = document.elementFromPoint(x, y);
    if (!el) return null;
    if (el.closest("[data-stage]")) {
      const hit = mindRef.current?.pickAt(x, y) ?? null;
      if (!hit || hit.sel.kind === "mirror") return null;
      const { sel, fy } = hit;
      if (d.kind === "task") {
        const linkedTo = taskById.get(d.taskId)?.nodeId;
        return sel.kind === "node" && sel.nodeId === linkedTo ? null : { kind: "mind", sel };
      }
      // Gezogene Knoten am oberen bzw. unteren Rand einer Karte: davor bzw. danach einreihen.
      const edge = fy < EDGE_ZONE ? "before" : fy > 1 - EDGE_ZONE ? "after" : undefined;
      const zone = sel.kind === "node" ? edge : undefined;
      return movesFor(d, sel, zone).length > 0 ? { kind: "mind", sel, zone } : null;
    }
    const col = el.closest<HTMLElement>("[data-col]");
    if (!col) return null;
    const status = col.dataset.col as Status;
    const lane = col.dataset.lane ? Number(col.dataset.lane) : null;
    if (d.kind === "node") {
      // Der Task landet immer im Board der Mindmap – fremde Bahnen sind kein Ziel.
      if (lane !== null && lane !== d.boardId) return null;
      return { kind: "column", status, lane, index: -1 };
    }
    let index = 0;
    for (const card of col.querySelectorAll<HTMLElement>("[data-task-id]")) {
      if (Number(card.dataset.taskId) === d.taskId) continue;
      const r = card.getBoundingClientRect();
      if (y > r.top + r.height / 2) index += 1;
      else break;
    }
    return { kind: "column", status, lane, index };
  };

  const finishDrag = () => {
    dragCleanup.current?.();
    dragCleanup.current = null;
    setDrag(null);
    mindRef.current?.setDropTarget(null);
  };

  const dropNode = (d: NodeDrag, target: DropTarget) => {
    const single = d.nodeIds.length === 1;
    if (target.kind === "mind") {
      const { sel, zone } = target;
      const title = sel.kind === "node" ? nodeById.get(sel.nodeId)?.title : boardById.get(sel.boardId)?.title;
      const moves = movesFor(d, sel, zone);
      if (sel.kind === "node" && !zone) expandTo(sel.nodeId, true);
      applyMoves(moves);
      const verb = zone ? (single ? "steht" : "stehen") : single ? "hängt" : "hängen";
      const place = zone === "before" ? "vor" : zone === "after" ? "nach" : "unter";
      toast(`${dragName(d)} ${verb} jetzt ${place} «${title ?? ""}»`, "ok");
      return;
    }

    // Spalte: verknüpfte Tasks verschieben, für die übrigen Knoten einen anlegen, in der Reihenfolge der Mindmap.
    const nodes = d.nodeIds.flatMap((id) => nodeById.get(id) ?? []);
    const label = STATUS_META[target.status].label;
    const list = columnList(target.status, target.lane);
    let position = positionAt(list, list.length);
    let created = 0;
    let moved = 0;
    const taskIds = nodes.map((node) => {
      const existing = taskByNode.get(node.id);
      if (existing?.status === target.status) return existing.id;
      const slot = { status: target.status, position };
      position += 1024;
      if (existing) {
        moved += 1;
        patchTask(existing.id, slot);
        return existing.id;
      }
      created += 1;
      return createTask({ boardId: node.boardId, nodeId: node.id, title: node.title, assigneeId: user.id, ...slot });
    });
    flash(...taskIds);
    if (created + moved === 0) return;
    if (!single) toast(droppedTasksMessage(created, moved, label), "ok");
    else if (created > 0) toast(`Task «${nodes[0].title}» in ${label} angelegt`, "ok");
    else toast(`«${taskByNode.get(nodes[0].id)?.title ?? ""}» → ${label}`, "ok");
  };

  const dropTask = (d: TaskDrag, target: DropTarget) => {
    const task = taskById.get(d.taskId);
    if (!task) return;
    if (target.kind === "column") {
      const boardId = target.lane ?? task.boardId;
      const list = columnList(target.status, target.lane, task.id);
      // Bei einer Suche zählt target.index nur die gezeigten Karten: in die ganze Spalte umrechnen.
      const shown = shownTaskIds ? list.filter((t) => shownTaskIds.has(t.id)) : list;
      const before = shown.filter((t) => t.position < task.position || (t.position === task.position && t.id < task.id)).length;
      if (target.status === task.status && boardId === task.boardId && before === target.index) return;
      const index =
        target.index < shown.length
          ? list.indexOf(shown[target.index])
          : shown.length > 0
            ? list.indexOf(shown[shown.length - 1]) + 1
            : list.length;
      const patch: TaskPatchBody = { status: target.status, position: positionAt(list, index) };
      if (boardId !== task.boardId) patch.boardId = boardId;
      patchTask(task.id, patch);
      flash(task.id);
      if (patch.boardId !== undefined && task.nodeId !== null) {
        toast(`«${task.title}» liegt jetzt in «${boardById.get(boardId)?.title ?? ""}» – die Mindmap-Verknüpfung wurde gelöst.`);
      }
      return;
    }
    const sel = target.sel;
    if (sel.kind === "root") {
      createNode(sel.boardId, null, task.title, task.id);
      flash(task.id);
      toast(`Knoten «${task.title}» in «${boardById.get(sel.boardId)?.title ?? ""}» angelegt und verknüpft`, "ok");
      return;
    }
    const node = nodeById.get(sel.nodeId);
    if (!node) return;
    const other = taskByNode.get(node.id);
    if (other && other.id !== task.id) {
      toast(`«${node.title}» ist bereits mit «${other.title}» verknüpft.`, "error");
      return;
    }
    patchTask(task.id, task.boardId === node.boardId ? { nodeId: node.id } : { nodeId: node.id, boardId: node.boardId });
    flash(task.id);
    toast(`«${task.title}» ist jetzt mit «${node.title}» verknüpft`, "ok");
  };

  const dragMove = useStableCallback((x: number, y: number) => {
    const d = dragRef.current;
    if (!d) return;
    if (ghostRef.current) ghostRef.current.style.transform = ghostTransform(d, x, y);
    const target = computeTarget(d, x, y);
    if (sameTarget(target, d.target)) return;
    setDrag({ ...d, target });
    mindRef.current?.setDropTarget(
      target?.kind === "mind" ? selectionKey(target.sel) : null,
      target?.kind === "mind" ? (target.zone ?? "into") : "into",
    );
  });

  const dragEnd = useStableCallback((x: number, y: number) => {
    const d = dragRef.current;
    if (!d) return;
    const target = computeTarget(d, x, y);
    finishDrag();
    if (!target) return;
    if (d.kind === "node") dropNode(d, target);
    else dropTask(d, target);
  });

  const dragCancel = useStableCallback(() => {
    if (dragRef.current) finishDrag();
  });

  // Knoten aus der Mindmap-Szene ziehen (die Szene meldet Start, Bewegung und Ende).
  const onNodeDragStart = useStableCallback((nodeId: number, x: number, y: number) => {
    const node = nodeById.get(nodeId);
    const board = node ? boardById.get(node.boardId) : undefined;
    if (!node || !board) return;
    // Ein markierter Knoten nimmt alle anderen markierten mit.
    const group = marked.some((n) => n.id === nodeId) ? marked : [node];
    setHoverMind(null);
    window.getSelection()?.removeAllRanges();
    setDrag({
      kind: "node",
      nodeIds: group.map((n) => n.id),
      boardId: board.id,
      boardTitle: board.title,
      color: board.color,
      title: group.length === 1 ? node.title : `${group.length} Knoten`,
      taskCount: group.filter((n) => taskByNode.has(n.id)).length,
      x0: x,
      y0: y,
      target: null,
    });
  });

  const beginTaskDrag = (taskId: number, card: HTMLElement, x0: number, y0: number) => {
    const task = taskById.get(taskId);
    if (!task) return false;
    const board = boardById.get(task.boardId);
    const rect = card.getBoundingClientRect();
    setHoverTaskId(null);
    window.getSelection()?.removeAllRanges();
    setDrag({
      kind: "task",
      taskId,
      title: task.title,
      color: board?.color ?? "#7C3AED",
      letter: board?.letter ?? "?",
      width: rect.width,
      offsetX: x0 - rect.left,
      offsetY: y0 - rect.top,
      x0,
      y0,
      target: null,
    });
    return true;
  };

  // Karten aus dem Board ziehen: erst nach ein paar Pixeln Bewegung, sonst bleibt es ein Klick.
  const onCardPointerDown = useStableCallback((e: ReactPointerEvent<HTMLElement>, task: Task) => {
    if (e.button !== 0 || e.pointerType === "touch" || dragRef.current) return;
    const card = e.currentTarget;
    const startX = e.clientX;
    const startY = e.clientY;
    let started = false;

    function cleanup() {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      if (dragCleanup.current === cleanup) dragCleanup.current = null;
    }
    function move(ev: PointerEvent) {
      if (!started) {
        if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < DRAG_THRESHOLD) return;
        started = beginTaskDrag(task.id, card, startX, startY);
        if (!started) return cleanup();
      }
      dragMove(ev.clientX, ev.clientY);
    }
    function up(ev: PointerEvent) {
      cleanup();
      if (!started) return;
      // Der Klick nach dem Loslassen soll keine Details öffnen.
      const swallow = (c: MouseEvent) => {
        c.stopPropagation();
        c.preventDefault();
      };
      window.addEventListener("click", swallow, { capture: true, once: true });
      window.setTimeout(() => window.removeEventListener("click", swallow, { capture: true }), 0);
      dragEnd(ev.clientX, ev.clientY);
    }
    function cancel() {
      cleanup();
      if (started) dragCancel();
    }

    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    dragCleanup.current = cleanup;
  });

  useEffect(() => () => dragCleanup.current?.(), []);

  // --- Mindmap-Ereignisse ----------------------------------------------------------------

  const onMindReady = useCallback((handle: MindmapHandle | null) => {
    mindRef.current = handle;
  }, []);

  const onMindHover = useStableCallback((sel: MindSelection | null) => setHoverMind(sel));

  const onMindSelect = useStableCallback((sel: MindSelection | null) => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    if (linkSource) {
      // Ein Klick auf die freie Fläche bricht das Verbinden ab, der Knoten bleibt gewählt.
      if (sel?.kind === "node") connect(linkSource, sel.nodeId);
      else setLinkFrom(null);
      return;
    }
    select(sel);
  });

  const onMindDoubleClick = useStableCallback((sel: MindSelection) => {
    if (sel.kind === "mirror") {
      showNode(sel.nodeId);
      return;
    }
    select(sel);
    openToolbar(sel.kind === "root" ? "add" : "rename");
  });

  /** Ändert die Markierung. Sie beginnt beim gewählten Knoten und umfasst immer nur eine Mindmap. */
  const changeMarks = (boardId: number, change: (ids: number[]) => number[]) => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    if (marked.length > 0 && marked[0].boardId !== boardId) {
      toast("Zusammen markieren lassen sich nur Knoten derselben Mindmap.");
      return;
    }
    const sameBoard = marked.length > 0 || activeSelection?.boardId === boardId;
    setMarkedIds(change(sameBoard ? stepIds : []));
    setSelected(null);
  };

  const onMindMark = useStableCallback((nodeId: number) => {
    const node = nodeById.get(nodeId);
    if (!node) return;
    changeMarks(node.boardId, (ids) => (ids.includes(nodeId) ? ids.filter((id) => id !== nodeId) : [...ids, nodeId]));
  });

  const onMindMarkFrame = useStableCallback((nodeIds: number[]) => {
    const node = nodeById.get(nodeIds[0]);
    if (node) changeMarks(node.boardId, (ids) => [...new Set([...ids, ...nodeIds])]);
  });

  /** Markier-Modus einschalten; der gewählte Knoten ist gleich markiert. */
  const startMarking = () => {
    setMarkMode(true);
    setMarkedIds(stepIds);
    setSelected(null);
    setLinkFrom(null);
  };

  // Zeichen auf einer Karte: «+» öffnet das Feld für einen Unterknoten, das Kästchen trägt den
  // Knoten in die Checkliste des übergeordneten Tasks ein, die Kette springt zu seinen Spiegeln.
  const onMindCardAction = useStableCallback((sel: MindSelection, action: CardAction) => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    if (sel.kind === "mirror") {
      if (action === "fold") toggleMirror(sel);
      else showNode(sel.nodeId);
    } else if (action === "add") {
      select(sel);
      openToolbar("add");
    } else if (sel.kind === "node") {
      if (action === "fold") toggleFold(sel.nodeId);
      else if (action === "mirrors") showNextMirror(sel.nodeId);
      else if (action === "todo") setTodo(sel.nodeId, nodeById.get(sel.nodeId)?.todo === "done" ? "open" : "done");
      else addToParentChecklist(sel.nodeId);
    }
  });

  /**
   * Neuer Knoten («+» oder Taste N): unter dem gewählten Knoten bzw. der gewählten Wurzel, bei einem Spiegel unter dem
   * Original. Ohne Auswahl direkt am Board der markierten Knoten bzw. unter dem Mauszeiger, sonst am ersten sichtbaren Board.
   */
  const startNewNode = useStableCallback(() => {
    setLinkFrom(null);
    if (activeSelection) {
      if (activeSelection.kind === "mirror") showNode(activeSelection.nodeId);
      openToolbar("add");
      return;
    }
    const boardId = marked[0]?.boardId ?? hoverMind?.boardId ?? visibleBoards[0]?.id;
    if (boardId === undefined) return;
    select({ kind: "root", boardId });
    openToolbar("add");
    mindRef.current?.focusBoard(boardId);
  });

  /** Gelten Kürzel gerade für die Mindmap? Nicht beim Ziehen, in Dialogen und Textfeldern oder wenn nur das Board zu sehen ist. */
  const isForMindmap = (e: Event) => {
    if (dragRef.current || drawer || boardDialog || accountOpen) return false;
    if (view === "board" || view === "boards" || full.pane === "board") return false;
    return !(e.target instanceof Element && e.target.closest("input, textarea, select, [contenteditable='true']"));
  };

  /** Cmd/Ctrl+C kopiert, Alt+↑/↓ verschiebt unter den Geschwistern (auch mehrere markierte Knoten). Cmd/Ctrl+V: siehe onPaste. */
  const onShortcut = (e: KeyboardEvent) => {
    if (!isForMindmap(e)) return;
    const command = (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey;
    const key = e.key.toLowerCase();
    if (command && key === "c") {
      // Markierten Text kopiert wie üblich der Browser.
      if (copyIds.length === 0 || linkSource || window.getSelection()?.toString()) return;
      if (!e.repeat) copyNodes();
    } else if (command && key === "v") {
      // Das Einfügen selbst meldet der Browser mit dem paste-Ereignis. Gedrückt halten fügt nur einmal ein.
      if (!e.repeat) return;
    } else if (!e.metaKey && !e.ctrlKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
      if (stepIds.length === 0) return;
      step(e.key === "ArrowUp" ? -1 : 1);
    } else return;
    e.preventDefault();
  };

  // Tastatur: N neuer Knoten, Enter/F2 umbenennen, Tab Unterknoten, Entf löschen, Esc Auswahl bzw. Markierung aufheben.
  // Bei einem Spiegel springt Enter zum Original und Entf löst die Verbindung.
  // (Cmd+T geht nicht: Den Shortcut behält der Browser für neue Tabs, die Seite bekommt ihn nie zu sehen.)
  const onKeyDown = useStableCallback((e: KeyboardEvent) => {
    if (e.defaultPrevented) return;
    if (e.metaKey || e.ctrlKey || e.altKey) {
      onShortcut(e);
      return;
    }
    if (dragRef.current) {
      if (e.key === "Escape") {
        e.preventDefault();
        dragCancel();
      }
      return;
    }
    if (drawer || boardDialog || accountOpen) return;
    // Esc schliesst das Vollbild (in der Mindmap erst, wenn kein Knoten mehr gewählt, markiert oder zu verbinden ist).
    if (e.key === "Escape" && full.pane && !(full.pane === "mindmap" && (activeSelection || marking || linkSource))) {
      e.preventDefault();
      full.exit();
      return;
    }
    if (view === "board" || view === "boards" || full.pane === "board") return;
    const target = e.target instanceof Element ? e.target : null;
    if (target?.closest("input, textarea, select, [contenteditable='true']")) return;
    if (e.key.toLowerCase() === "n") {
      e.preventDefault();
      if (!e.repeat) startNewNode();
      return;
    }
    if (e.key === "Escape") {
      // Eins nach dem anderen: Verbinden abbrechen, Zettel schliessen, Auswahl aufheben.
      if (linkSource) setLinkFrom(null);
      else if (noteNode) setNoteNodeId(null);
      else select(null);
      return;
    }
    if (!activeSelection || linkSource || target?.closest("button, a[href]")) return;
    if (e.key === "Tab" && !e.shiftKey) {
      e.preventDefault();
      startNewNode();
    } else if (activeSelection.kind === "mirror") {
      if (e.key === "Enter" || e.key === "F2") {
        e.preventDefault();
        showNode(activeSelection.nodeId);
      } else if ((e.key === "Delete" || e.key === "Backspace") && activeSelection.key === mirrorKey(activeSelection.linkId)) {
        e.preventDefault();
        unlink(activeSelection.linkId);
      }
    } else if (activeSelection.kind === "node") {
      if (e.key === "Enter" || e.key === "F2") {
        e.preventDefault();
        openToolbar("rename");
      } else if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        openToolbar("delete");
      }
    }
  });

  /** Cmd/Ctrl+V: die in der Mindmap kopierten Knoten. Wurde seither anderswo Text kopiert, wird jeder Punkt ein Knoten. */
  const onPaste = useStableCallback((e: ClipboardEvent) => {
    if (e.defaultPrevented || linkSource || !isForMindmap(e)) return;
    const text = (e.clipboardData?.getData("text/plain") ?? "").replace(/\r\n?/g, "\n");
    if (copied && (!text.trim() || copied.text === null || copied.text === text)) pasteNodes();
    else if (text.trim()) pasteList(text);
    else return;
    e.preventDefault();
  });

  useEffect(() => {
    // Fenster verliert den Fokus (z. B. App-Wechsel): laufendes Ziehen abbrechen statt später abzulegen.
    const onBlur = () => dragCancel();
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("paste", onPaste);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("paste", onPaste);
      window.removeEventListener("blur", onBlur);
    };
  }, [onKeyDown, onPaste, dragCancel]);

  // Solange Shift, Cmd oder Ctrl gedrückt ist, gibt die Knotenleiste die Karten darunter zum Markieren frei.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = document.activeElement?.closest("input, textarea, select, [contenteditable='true']");
      overlayRef.current?.toggleAttribute("data-aside", !typing && (e.shiftKey || e.metaKey || e.ctrlKey));
    };
    const onBlur = () => overlayRef.current?.removeAttribute("data-aside");
    window.addEventListener("keydown", onKey);
    window.addEventListener("keyup", onKey);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keyup", onKey);
      window.removeEventListener("blur", onBlur);
    };
  }, []);

  const closeDrawer = useCallback(() => setDrawer(null), []);
  const closeBoardDialog = useCallback(() => setBoardDialog(null), []);
  const closeAccount = useCallback(() => setAccountOpen(false), []);

  // --- Darstellung -----------------------------------------------------------------------

  const selectedNode = activeSelection?.kind === "node" ? nodeById.get(activeSelection.nodeId) : undefined;
  const selectedBoard = activeSelection ? boardById.get(activeSelection.boardId) : undefined;
  const selectedTask = selectedNode ? taskByNode.get(selectedNode.id) : undefined;
  const selectedSubtree = selectedNode ? descendantIds(state.nodes, selectedNode.id) : null;
  const selectedLinkedTitles =
    selectedNode && selectedSubtree
      ? state.tasks
          .filter((t) => t.nodeId !== null && (t.nodeId === selectedNode.id || selectedSubtree.has(t.nodeId)))
          .map((t) => t.title)
      : [];
  /** Spiegel unter dem gewählten Knoten: Auch sie blendet Zuklappen aus. */
  const selectedMirrorCount = selectedNode
    ? state.links.filter((l) => l.fromId === selectedNode.id || selectedSubtree?.has(l.fromId)).length
    : 0;
  const mirroredNode = activeSelection?.kind === "mirror" ? nodeById.get(activeSelection.nodeId) : undefined;
  const selectedParentTask = selectedNode ? parentTaskOf(selectedNode) : null;
  const parentChecklist =
    selectedNode && selectedParentTask
      ? { taskTitle: selectedParentTask.title, state: checklistState(selectedParentTask, selectedNode.title) }
      : null;
  // Ein Knoten-Task hat schon ein Kästchen und wird nicht auch noch in eine Checkliste eingetragen.
  const selectedChecklist = selectedNode?.todo && parentChecklist?.state === "add" ? null : parentChecklist;
  const addNodeTitle = selectedBoard
    ? `Neuer Knoten unter «${(selectedNode ?? mirroredNode ?? selectedBoard).title}» (N)`
    : "Neuer Knoten (N)";

  const n = visibleBoards.length;
  const scope =
    mode === "einzeln"
      ? (singleBoard?.title ?? "Kein Board")
      : `${plural(n, "Board", "Boards")} ${mode === "ebenen" ? "übereinander" : "gestapelt"}`;
  const heading = `${view === "mindmap" ? "Mindmap" : view === "board" ? "Board" : "Split-View"} · ${scope}`;
  const subtitle =
    view === "board"
      ? "Karten ziehen, um Status oder Reihenfolge zu ändern – ein Klick öffnet die Details."
      : view === "mindmap"
        ? "Klick wählt einen Knoten, Doppelklick benennt ihn um, «+» oder N legt einen neuen an. Shift+Klick markiert mehrere."
        : "Zieh einen Knoten in eine Spalte – der Task landet automatisch im Board seiner Mindmap.";
  const linkedCount = mindTasks.filter((t) => t.nodeId !== null).length;
  const boardTaskCount = mindTasks.length;

  const mindResults: SearchResult[] | undefined = mindMatches?.slice(0, MAX_RESULTS).map((n) => {
    return { key: String(n.id), title: n.title, detail: pathOf(n), color: boardById.get(n.boardId)?.color };
  });
  const mindSummary = mindMatches ? (mindMatches.length === 0 ? "Keine Treffer" : plural(mindMatches.length, "Treffer", "Treffer")) : null;
  const taskHits = shownTaskIds ? mindTasks.filter((t) => shownTaskIds.has(t.id)).length : 0;
  const taskSummary = shownTaskIds ? (taskHits === 0 ? "Keine Treffer" : `${taskHits} von ${boardTaskCount}`) : null;

  let ghostHint: string | null = null;
  if (drag) {
    const t = drag.target;
    if (!t) ghostHint = drag.kind === "node" ? "In eine Spalte, auf einen Knoten oder an seinen Rand ziehen" : null;
    else if (t.kind === "column") ghostHint = drag.kind === "node" ? `→ ${STATUS_META[t.status].label}` : null;
    else {
      const title =
        t.sel.kind === "node" ? nodeById.get(t.sel.nodeId)?.title : boardById.get(t.sel.boardId)?.title;
      if (drag.kind === "node" && t.zone) ghostHint = `↕ ${t.zone === "before" ? "vor" : "nach"} «${title ?? ""}» einreihen`;
      else if (drag.kind === "node") ghostHint = `↳ unter «${title ?? ""}» einhängen`;
      else if (t.sel.kind === "root") ghostHint = `+ als Knoten in «${title ?? ""}» anlegen`;
      else {
        const other = taskByNode.get(t.sel.nodeId);
        ghostHint =
          other && other.id !== drag.taskId ? `«${title ?? ""}» ist schon verknüpft` : `↔ mit «${title ?? ""}» verknüpfen`;
      }
    }
  }

  const splitClass = `split dir-${splitDir}${view === "mindmap" ? " only-mindmap" : view === "board" ? " only-board" : ""}`;

  return (
    <div className="app">
      <header className="topbar">
        <div className="topbar-left">
          <div className="brand">
            <div className="brand-logo">
              <LogoIcon />
            </div>
            <span className="brand-name">Ideen-Board</span>
          </div>
          <button type="button" className="layer-summary" onClick={() => setView("boards")} title="Boards und Ebenen verwalten">
            <span className="stack" aria-hidden="true">
              {visibleBoards.slice(0, 5).map((b) => (
                <span key={b.id} className="sqs" style={{ background: b.color }}>
                  {b.letter}
                </span>
              ))}
            </span>
            {plural(n, "Ebene", "Ebenen")}
            <ChevronDownIcon />
          </button>
          <nav className="nav" aria-label="Ansicht">
            {VIEWS.map((v) => (
              <button
                key={v.id}
                type="button"
                className={view === v.id ? "on" : undefined}
                aria-current={view === v.id ? "page" : undefined}
                onClick={() => setView(v.id)}
              >
                {v.label}
              </button>
            ))}
          </nav>
        </div>
        <div className="userbox">
          <button type="button" className="user-chip" onClick={() => setAccountOpen(true)} title="Konto und Passwort">
            <span className="avatar">{initials(user.displayName)}</span>
            {user.displayName}
            {user.role === "admin" && <span className="role-tag">Admin</span>}
          </button>
          <button type="button" className="linklike" onClick={logout}>
            Abmelden
          </button>
        </div>
      </header>

      <main className="main">
        {view === "boards" && (
          <BoardsView
            boards={boards}
            users={state.users}
            nodes={state.nodes}
            tasks={state.tasks}
            hidden={hidden}
            onToggleVisible={toggleHidden}
            onOpenBoard={(id) => {
              setMode("einzeln");
              setSingleId(id);
              setView("split");
            }}
            onEditBoard={(id) => setBoardDialog({ boardId: id })}
            onNewBoard={() => setBoardDialog({ boardId: null })}
            onOpenTask={openTask}
            onShowMindmap={showBoardMindmap}
            onShowStacked={() => {
              setMode("gestapelt");
              setView("split");
            }}
            onShowLayered={() => {
              setMode("ebenen");
              setView("split");
            }}
          />
        )}

        <div className="titlerow" hidden={view === "boards"}>
          <div>
            <h1>{heading}</h1>
            <div className="mut sub">{subtitle}</div>
          </div>
          <div className="titlerow-actions">
            <div className="seg-group" role="group" aria-label="Boards anzeigen">
              {MODES.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  className={`seg${mode === m.id ? " on" : ""}`}
                  aria-pressed={mode === m.id}
                  onClick={() => setMode(m.id)}
                >
                  {m.label}
                </button>
              ))}
            </div>
            {/* Split-View nebeneinander oder untereinander; die aktive Variante nochmals klicken schaltet ihn aus. */}
            <div className="seg-group" role="group" aria-label="Split-View">
              <span className="seg-label" aria-hidden="true">
                Split
              </span>
              {SPLIT_DIRS.map((d) => {
                const on = view === "split" && splitDir === d.id;
                return (
                  <button
                    key={d.id}
                    type="button"
                    className={`seg${on ? " on" : ""}`}
                    aria-pressed={on}
                    title={on ? "Split-View ausschalten (nur Board)" : d.title}
                    onClick={() => {
                      if (on) {
                        setView("board");
                        return;
                      }
                      setSplitDir(d.id);
                      setView("split");
                    }}
                  >
                    <d.Icon size={15} />
                    {d.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        <div className="layerbar" role="group" aria-label="Ebenen" hidden={view === "boards"}>
          <span className="layerbar-label">
            <LayersIcon size={16} />
            Ebenen
          </span>
          {boards.length === 0 && <span className="mut">Noch keine Boards.</span>}
          {boards.map((b) => {
            const on = mode === "einzeln" ? singleBoard?.id === b.id : !hidden.has(b.id);
            return (
              <button
                key={b.id}
                type="button"
                className="chip"
                aria-pressed={on}
                onClick={() => onChip(b.id)}
                title={mode === "einzeln" ? `${b.title} anzeigen` : on ? `${b.title} ausblenden` : `${b.title} einblenden`}
              >
                <span className="sq" style={{ background: b.color }}>
                  {b.letter}
                </span>
                {b.title}
                {mode !== "einzeln" && (on ? <EyeIcon size={15} /> : <EyeOffIcon size={15} />)}
              </button>
            );
          })}
          <button type="button" className="chip add" onClick={() => setBoardDialog({ boardId: null })}>
            <PlusIcon size={14} />
            Board
          </button>
          <span className="layerbar-hint">
            {mode === "einzeln" ? "Klick wählt das Board" : "Klick blendet eine Ebene ein oder aus"}
          </span>
        </div>

        <div
          ref={splitRef}
          className={splitClass}
          style={{ "--split": splitSize } as CSSProperties}
          hidden={view === "boards"}
        >
          <section className={`pane pane-mindmap${full.pane === "mindmap" ? " pane-full" : ""}`} aria-label="Mindmap">
            <div className="pane-head">
              <div className="pane-title">
                <h2>Mindmap</h2>
                <span className="mut">
                  {plural(mindNodes.length, "Knoten", "Knoten")} · {linkedCount} verknüpft
                </span>
              </div>
              <div className="pane-tools">
                <SearchField
                  value={mindQuery}
                  onChange={setMindQuery}
                  placeholder="Knoten suchen"
                  label="Knoten in der Mindmap suchen"
                  summary={mindSummary}
                  results={mindResults}
                  moreCount={mindMatches ? Math.max(0, mindMatches.length - MAX_RESULTS) : 0}
                  onPick={(key) => showNode(Number(key))}
                />
                <button type="button" className="btn btn-sm" onClick={() => mindRef.current?.fitView()} title="Alle Ebenen einpassen">
                  <TargetIcon size={14} />
                  Zentrieren
                </button>
                <FullscreenButton on={full.pane === "mindmap"} onEnter={() => full.enter("mindmap")} onExit={full.exit} />
              </div>
            </div>
            <div className="stage" data-stage="">
              <MindmapCanvas
                boards={visibleBoards}
                nodes={state.nodes}
                links={state.links}
                tasks={mindTasks}
                collapsed={collapsed}
                openMirrors={openMirrors}
                highlightKey={highlightKey}
                selectedKey={selectionKey(activeSelection)}
                markedKeys={markedKeys}
                markMode={markMode}
                linkFrom={linkFrom}
                searchKeys={mindSearchKeys}
                overlayRef={overlayRef}
                noteRef={noteRef}
                onReady={onMindReady}
                onHover={onMindHover}
                onSelect={onMindSelect}
                onDoubleClick={onMindDoubleClick}
                onCardAction={onMindCardAction}
                onMark={onMindMark}
                onMarkFrame={onMindMarkFrame}
                onDragStart={onNodeDragStart}
                onDragMove={dragMove}
                onDragEnd={dragEnd}
                onDragCancel={dragCancel}
              />
              <div className="node-toolbar" ref={overlayRef}>
                {activeSelection?.kind === "mirror" && mirroredNode && (
                  <MirrorBar
                    title={mirroredNode.title}
                    path={pathOf(mirroredNode)}
                    open={state.nodes.some((n) => n.parentId === mirroredNode.id) ? openMirrors.has(activeSelection.key) : null}
                    onShowOriginal={() => showNode(mirroredNode.id)}
                    onToggle={() => toggleMirror(activeSelection)}
                    onUnlink={
                      activeSelection.key === mirrorKey(activeSelection.linkId) ? () => unlink(activeSelection.linkId) : null
                    }
                    onClose={() => select(null)}
                  />
                )}
                {activeSelection && activeSelection.kind !== "mirror" && selectedBoard && !linkSource && (
                  <NodeToolbar
                    key={toolbar.key}
                    kind={activeSelection.kind}
                    title={selectedNode?.title ?? selectedBoard.title}
                    hasTask={Boolean(selectedTask)}
                    todo={selectedNode?.todo ?? null}
                    onToggleTodo={() => {
                      if (selectedNode) setTodo(selectedNode.id, selectedNode.todo ? null : "open");
                    }}
                    descendants={selectedSubtree?.size ?? 0}
                    cardsBelow={(selectedSubtree?.size ?? 0) + selectedMirrorCount}
                    folded={selectedNode ? collapsed.has(selectedNode.id) : false}
                    linkedTasks={selectedLinkedTitles}
                    checklist={selectedChecklist}
                    initialMode={toolbar.mode}
                    copied={copied && copiedName(copied.copies)}
                    onCopy={copyNodes}
                    onPaste={pasteNodes}
                    onPasteList={(text) => {
                      if (listToBranches(text).branches.length < 2) return false;
                      pasteList(text);
                      return true;
                    }}
                    onAddChild={(title) => createNode(selectedBoard.id, selectedNode?.id ?? null, title)}
                    onRename={(title) => {
                      if (selectedNode) renameNode(selectedNode.id, title);
                    }}
                    onDelete={(withTasks) => {
                      if (selectedNode) deleteNode(selectedNode.id, withTasks);
                    }}
                    onMakeTask={() => {
                      if (selectedNode) makeTask(selectedNode);
                    }}
                    onOpenTask={() => {
                      if (selectedTask) openTask(selectedTask.id);
                    }}
                    onAddToChecklist={() => {
                      if (selectedNode) addToParentChecklist(selectedNode.id);
                    }}
                    onConnect={() => {
                      if (selectedNode) startLinking(selectedNode.id);
                    }}
                    onToggleNote={
                      selectedNode && selectedSubtree?.size
                        ? () => setNoteNodeId(noteNode ? null : selectedNode.id)
                        : null
                    }
                    noteOpen={noteNode !== undefined}
                    onToggleFold={() => {
                      if (selectedNode) toggleFold(selectedNode.id);
                    }}
                    canMoveUp={canStep(-1)}
                    canMoveDown={canStep(1)}
                    onMove={step}
                    onEditBoard={() => setBoardDialog({ boardId: selectedBoard.id })}
                    onClose={() => select(null)}
                  />
                )}
              </div>
              <div className="note-anchor" ref={noteRef}>
                {noteNode && noteInput && (
                  <ClaudeNote
                    input={noteInput}
                    draft={noteDrafts.get(noteNode.id)}
                    onEdit={(draft) => editNote(noteNode.id, draft)}
                    onReset={() => resetNote(noteNode.id)}
                    onMessage={toast}
                    onClose={() => setNoteNodeId(null)}
                  />
                )}
              </div>
              {linkSource && (
                <div className="link-hint" role="status">
                  <span>Ziel für «{clip(linkSource.title)}» wählen</span>
                  <button type="button" className="tb" onClick={() => setLinkFrom(null)}>
                    Abbrechen
                  </button>
                </div>
              )}
              {visibleBoards.length > 0 && (
                <button type="button" className="stage-add" onClick={startNewNode} title={addNodeTitle} aria-label={addNodeTitle}>
                  <PlusIcon size={20} />
                </button>
              )}
              {marking ? (
                <div className="mark-dock">
                  <MarkBar
                    count={marked.length}
                    onCopy={copyNodes}
                    canMoveUp={canStep(-1)}
                    canMoveDown={canStep(1)}
                    onMove={step}
                    onClose={() => select(null)}
                  />
                </div>
              ) : (
                mindNodes.length > 1 && (
                  <button
                    type="button"
                    className="stage-mark"
                    onClick={startMarking}
                    title="Mehrere Knoten markieren (auch mit Shift+Klick)"
                    aria-label="Mehrere Knoten markieren"
                  >
                    <MarkIcon size={18} />
                  </button>
                )
              )}
            </div>
          </section>

          <SplitHandle
            dir={splitDir}
            value={splitSize}
            containerRef={splitRef}
            onChange={(value) => setSplitSizes({ ...splitSizes, [splitDir]: value })}
          />

          <section className={`pane pane-board${full.pane === "board" ? " pane-full" : ""}`} aria-label="Board">
            <div className="pane-head">
              <div className="pane-title">
                <h2>Board</h2>
                <span className="mut">
                  {plural(boardTaskCount, "Task", "Tasks")} · {MODES.find((m) => m.id === mode)?.label}
                </span>
              </div>
              <div className="pane-tools">
                {view === "split" && full.pane !== "board" && (
                  <span className="mut pane-hint" style={{ fontSize: 12 }}>
                    Karte auf einen Knoten ziehen = verknüpfen
                  </span>
                )}
                <SearchField
                  value={taskQuery}
                  onChange={setTaskQuery}
                  placeholder="Tasks suchen"
                  label="Tasks im Board suchen"
                  summary={taskSummary}
                />
                <FullscreenButton on={full.pane === "board"} onEnter={() => full.enter("board")} onExit={full.exit} />
              </div>
            </div>
            <div className="board-scroll">
              <Kanban
                boards={visibleBoards}
                mode={mode}
                tasks={boardTasks}
                filtered={shownTaskIds !== null}
                nodeTitles={nodeTitles}
                userNames={userNames}
                highlightTaskId={highlightTaskId}
                flashTaskIds={flashTaskIds}
                drag={drag}
                onHoverTask={setHoverTaskId}
                onOpenTask={openTask}
                onShowNode={showNode}
                onCardPointerDown={onCardPointerDown}
                onQuickAdd={onQuickAdd}
              />
            </div>
          </section>
        </div>
      </main>

      {drawer && drawerTask && (
        <TaskDrawer
          key={drawer.key}
          task={drawerTask}
          boards={boards}
          nodes={state.nodes}
          tasks={state.tasks}
          users={state.users}
          meId={user.id}
          onClose={closeDrawer}
          onPatch={(patch) => patchTask(drawerTask.id, patch)}
          onDelete={() => deleteTask(drawerTask.id)}
          onShowInMindmap={(nodeId) => {
            setDrawer(null);
            showNode(nodeId);
          }}
          onShowInBoard={(taskId) => {
            setDrawer(null);
            showTask(taskId);
          }}
          onCreateNode={(parentId) => {
            createNode(drawerTask.boardId, parentId, drawerTask.title, drawerTask.id);
            toast(`Knoten «${drawerTask.title}» angelegt und verknüpft`, "ok");
          }}
        />
      )}

      {boardDialog && (boardDialog.boardId === null || dialogBoard) && (
        <BoardDialog
          key={boardDialog.boardId ?? "new"}
          board={dialogBoard}
          usedColors={boards.filter((b) => b.id !== boardDialog.boardId).map((b) => b.color)}
          users={state.users}
          me={user}
          taskCount={dialogBoard ? state.tasks.filter((t) => t.boardId === dialogBoard.id).length : 0}
          onClose={closeBoardDialog}
          onSave={(values) => saveBoard(boardDialog.boardId, values)}
          onDelete={() => {
            if (boardDialog.boardId !== null) deleteBoard(boardDialog.boardId);
          }}
        />
      )}

      {accountOpen && <AccountDialog user={user} onClose={closeAccount} onUsersChanged={refresh} />}

      {drag && (
        <div className="ghost" ref={ghostRef} style={{ transform: ghostTransform(drag, drag.x0, drag.y0) }} aria-hidden="true">
          {drag.kind === "node" ? (
            <div className="ghost-node" style={{ borderColor: drag.color }}>
              <span className="dot" style={{ background: drag.color }} />
              {drag.title}
              <small className="mut">
                {drag.taskCount < drag.nodeIds.length && "→ "}
                {columnEffect(drag)}
              </small>
            </div>
          ) : (
            <div className="cc ghost-card" style={{ width: drag.width }}>
              <div className="ctr">
                <span className="sqs" style={{ background: drag.color }}>
                  {drag.letter}
                </span>
                <span className="card-title">{drag.title}</span>
              </div>
            </div>
          )}
          {ghostHint && (
            <div>
              <span className="ghost-hint">{ghostHint}</span>
            </div>
          )}
        </div>
      )}

      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.tone}`}>
            <span>{t.text}</span>
            {t.action && (
              <button
                type="button"
                onClick={() => {
                  dismissToast(t.id);
                  t.action?.run();
                }}
              >
                {t.action.label}
              </button>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
