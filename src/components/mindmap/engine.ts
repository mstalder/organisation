import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { Line2 } from "three/addons/lines/Line2.js";
import { LineGeometry } from "three/addons/lines/LineGeometry.js";
import { LineMaterial } from "three/addons/lines/LineMaterial.js";
import { progressOf, type Progress } from "@/lib/progress";
import type { Board, MindNode, NodeLink, Task } from "@/lib/types";
import { bandPaths, type Box } from "./band";
import {
  actionAt,
  actionLabel,
  buildGraph,
  cardActions,
  layoutBoard,
  progressLabel,
  type BoardLayout,
  type LayoutNode,
  type MindGraph,
} from "./layout";
import { mirrorKey, nodeKey, originKey, rootKey, type CardAction, type DropZone, type MindSelection } from "./keys";
import { TextureFactory, cornerRadius, type TexRef } from "./textures";

// WebGL-Szene für die Mindmaps: jede sichtbare Board-Mindmap ist eine Ebene (Glasplatte), die
// Ebenen liegen flach untereinander. Die Kamera schaut immer gerade darauf: Sie lässt sich nur
// verschieben und zoomen, nicht drehen. Die Szene meldet Hover, Auswahl, Markierung und Drag an React zurück.

export type { CardAction, MindSelection };

export interface EngineCallbacks {
  onHover(sel: MindSelection | null): void;
  /** Klick auf eine Karte bzw. auf die freie Fläche (null). Beim Verbinden ist es das Ziel bzw. der Abbruch. */
  onSelect(sel: MindSelection | null): void;
  onDoubleClick(sel: MindSelection): void;
  /** Klick auf ein Zeichen einer Karte («+», Checkliste, Zu-/Aufklappen, Sprung zu Spiegeln oder Original). */
  onCardAction(sel: MindSelection, action: CardAction): void;
  /** Klick mit Shift, Cmd oder Ctrl bzw. im Markier-Modus: Knoten markieren oder die Markierung zurücknehmen. */
  onMark(nodeId: number): void;
  /** Rahmen aufgezogen: Diese Knoten (alle aus einer Mindmap) zusätzlich markieren. */
  onMarkFrame(nodeIds: number[]): void;
  onDragStart(nodeId: number, x: number, y: number): void;
  onDragMove(x: number, y: number): void;
  onDragEnd(x: number, y: number): void;
  onDragCancel(): void;
}

export interface EngineData {
  /** Sichtbare Boards. */
  boards: Board[];
  /** Knoten aller Boards: Spiegel zeigen auch solche aus ausgeblendeten. */
  nodes: MindNode[];
  links: NodeLink[];
  tasks: Task[];
  /** Zugeklappte Knoten (ihre Unterknoten sind ausgeblendet). */
  collapsed: ReadonlySet<number>;
  /** Aufgeklappte Spiegel (Schlüssel ihrer Karten). */
  openMirrors: ReadonlySet<string>;
}

interface CardView {
  mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  node: LayoutNode;
  hover: number;
  /** Abgedunkelt, weil der Knoten nicht zur Suche passt (0 = hell, 1 = ganz abgedunkelt). */
  dim: number;
  /** Aktuelle Textur (wechselt, wenn ein Zeichen hervorgehoben wird). */
  texKey: string;
  hot: CardAction | null;
}

interface BoardView {
  boardId: number;
  order: number;
  group: THREE.Group;
  content: THREE.Group;
  layout: BoardLayout | null;
  signature: string;
  texKeys: string[];
  cards: Map<string, CardView>;
  edges: Map<string, Line2>;
  curves: THREE.CubicBezierCurve3[];
  particles: THREE.Points<THREE.BufferGeometry, THREE.PointsMaterial> | null;
  edgeMaterial: LineMaterial;
  /** Gestrichelte Linien zu den Spiegeln. */
  mirrorEdgeMaterial: LineMaterial;
  fadeMaterials: THREE.Material[];
  opacity: number;
  removing: boolean;
  targetPos: THREE.Vector3;
}

interface Glow {
  mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  texKey: string | null;
  key: string | null;
  draw(w: number, h: number, radius: number): TexRef;
}

type GlowColors = [glow: string, ring: string, border: string];

/** Gedrückte Maustaste bzw. aufgesetzter Finger, bis zum Loslassen. */
interface Press {
  key: string | null;
  action: CardAction | null;
  /** Der Klick markiert, statt auszuwählen. */
  marks: boolean;
  /** Was Ziehen bewirkt: Knoten verschieben, einen Rahmen aufspannen oder nichts (freie Fläche: Kamera). */
  drag: "nodes" | "frame" | null;
  x: number;
  y: number;
  pointerId: number;
  dragging: boolean;
}

const BG = new THREE.Color("#101017");
const HIGHLIGHT_EDGE = "#A78BFA";
const SELECTED_GLOW: GlowColors = ["rgba(124,58,237,0.7)", "#3B2E63", "#DDD6FE"];
/** Farbe des Einfüge-Strichs beim Umsortieren (wie der Leuchtrand eines Ablageziels). */
const DROP_LINE = "#22D3EE";
const DRAG_THRESHOLD = 6;
/** Abstände in Pixeln: Leiste und Zettel zum Rand der Bühne, Leiste zur Karte, Zettel zur Karte (dort sitzt sein Pfeil). */
const STAGE_MARGIN = 8;
const TOOLBAR_GAP = 10;
const NOTE_GAP = 14;
/** So viel Platz bleibt neben einer Karte, zu der die Ansicht nachrückt. */
const PAN_MARGIN = 24;

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

const GRID_VERTEX = /* glsl */ `
  uniform float uSize;
  varying vec2 vPos;
  void main() {
    vPos = position.xy * uSize;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const GRID_FRAGMENT = /* glsl */ `
  uniform vec3 uColor;
  uniform float uSpacing;
  uniform float uRadius;
  uniform float uFade;
  uniform float uOpacity;
  varying vec2 vPos;
  void main() {
    vec2 cell = mod(vPos + 0.5 * uSpacing, uSpacing) - 0.5 * uSpacing;
    float d = length(cell);
    float aa = max(fwidth(d), 0.0001);
    float a = 1.0 - smoothstep(uRadius - aa, uRadius + aa, d);
    float fade = 1.0 - smoothstep(uFade * 0.3, uFade, length(vPos));
    gl_FragColor = vec4(uColor, a * fade * uOpacity);
  }
`;

export class MindmapEngine {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(30, 1, 10, 40000);
  private controls: OrbitControls;
  private tex: TextureFactory;
  private raycaster = new THREE.Raycaster();
  private views = new Map<number, BoardView>();
  private grid: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private gridTargetPos = new THREE.Vector3(0, 0, -80);
  private highlightEdgeMaterial: LineMaterial;
  private unitPlane = new THREE.PlaneGeometry(1, 1);
  private glows: Record<"highlight" | "selected" | "drop" | "pulse", Glow>;
  private pulseUntil = 0;

  private data: EngineData = { boards: [], nodes: [], links: [], tasks: [], collapsed: new Set(), openMirrors: new Set() };
  private graph: MindGraph = buildGraph([], []);
  private progress: ReadonlyMap<number, Progress> = new Map();
  private fontsReady = false;
  private disposed = false;
  private raf = 0;
  private last = performance.now();
  private time = 0;
  private width = 0;
  private height = 0;
  private resizeObserver: ResizeObserver;
  private reducedMotion: boolean;
  private needsFit = true;
  /** Kamera zeigt noch den automatischen Ausschnitt (niemand hat sie bewegt). */
  private autoFit = true;

  private hoverKey: string | null = null;
  private hoverAction: CardAction | null = null;
  private highlightKey: string | null = null;
  private selectedKey: string | null = null;
  private dropKey: string | null = null;
  private dropZone: DropZone = "into";
  /** Markierte Karten; zieht man eine davon, wandern alle mit. */
  private markedKeys: ReadonlySet<string> = new Set();
  private markMode = false;
  /** Leuchtrahmen der markierten und der gerade vom Rahmen erfassten Karten. */
  private markGlows = new Map<string, Glow>();
  /** Rahmen um die Spiegel bzw. das Original des gewählten Knotens und des Knotens unter der Maus. */
  private partnerGlows = new Map<string, Glow>();
  /** Verbinden: Schlüssel der Karte, von der die Verbindung ausgeht (null: es wird nicht verbunden). */
  private linkFrom: string | null = null;
  /** Mauszeiger auf der Bühne, solange verbunden wird: Dort endet das Gummiband. */
  private linkPointer: { x: number; y: number } | null = null;
  private band: { svg: SVGSVGElement; line: SVGPathElement; tip: SVGPathElement };
  /** Aufgespannter Rahmen: das Element, die Knoten darin und davon jene, die beim Loslassen markiert werden. */
  private frameEl: HTMLDivElement;
  private frameNodes: LayoutNode[] = [];
  private frameKeys: ReadonlySet<string> = new Set();
  /** Karten, die zur Suche passen (null = es wird nicht gesucht). */
  private searchKeys: ReadonlySet<string> | null = null;
  /** Wie stark die Suche gerade wirkt (blendet weich ein und aus). */
  private searchFade = 0;
  /** Strich über bzw. unter einer Karte: Hier wird der gezogene Knoten eingereiht. */
  private insertBar: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  private draggingKeys: ReadonlySet<string> = new Set();
  private pressed: Press | null = null;
  private overlayEl: HTMLElement | null = null;
  private noteEl: HTMLElement | null = null;
  /** Der Zettel ist offen und die Kamera hat ihm schon Platz gemacht. */
  private noteShown = false;
  private camAnim: {
    fromPos: THREE.Vector3;
    toPos: THREE.Vector3;
    fromTarget: THREE.Vector3;
    toTarget: THREE.Vector3;
    t: number;
    duration: number;
    /** Die Kamera macht gerade Platz für den Zettel: Er bleibt so lange unter seiner Karte. */
    forNote: boolean;
  } | null = null;

  constructor(
    private container: HTMLElement,
    private callbacks: EngineCallbacks,
  ) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setClearColor(BG, 1);
    this.renderer.domElement.style.display = "block";
    this.renderer.domElement.style.touchAction = "none";
    this.renderer.domElement.setAttribute("aria-label", "3D-Mindmap");
    this.renderer.domElement.setAttribute("role", "img");
    container.appendChild(this.renderer.domElement);

    this.reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    this.tex = new TextureFactory(this.renderer.capabilities.getMaxAnisotropy());

    this.camera.position.set(0, 0, 1400);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.09;
    this.controls.screenSpacePanning = true;
    this.controls.zoomToCursor = true;
    this.controls.minDistance = 160;
    this.controls.maxDistance = 9000;
    // Nur verschieben und zoomen: Ziehen verschiebt, Mausrad bzw. zwei Finger zoomen.
    this.controls.enableRotate = false;
    this.controls.mouseButtons = { LEFT: THREE.MOUSE.PAN, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
    this.controls.touches = { ONE: THREE.TOUCH.PAN, TWO: THREE.TOUCH.DOLLY_PAN };
    this.controls.addEventListener("start", () => {
      this.camAnim = null;
      this.autoFit = false;
    });

    this.grid = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1),
      new THREE.ShaderMaterial({
        vertexShader: GRID_VERTEX,
        fragmentShader: GRID_FRAGMENT,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        uniforms: {
          uSize: { value: 12000 },
          uColor: { value: new THREE.Color("#34344A") },
          uSpacing: { value: 22 },
          uRadius: { value: 1.35 },
          uFade: { value: 4200 },
          uOpacity: { value: 1 },
        },
      }),
    );
    this.grid.scale.set(12000, 12000, 1);
    this.grid.position.copy(this.gridTargetPos);
    this.grid.renderOrder = -1;
    this.scene.add(this.grid);

    this.highlightEdgeMaterial = new LineMaterial({
      color: new THREE.Color(HIGHLIGHT_EDGE).getHex(),
      linewidth: 3,
      transparent: true,
      opacity: 1,
      depthWrite: false,
    });

    this.glows = {
      highlight: this.makeGlow(["#7C3AED", "#3B2E63", "#A78BFA"]),
      selected: this.makeGlow(SELECTED_GLOW),
      drop: this.makeGlow(["#0891B2", "#164E63", "#22D3EE"]),
      pulse: this.makeGlow(["#7C3AED", "#3B2E63", "#A78BFA"]),
    };

    this.insertBar = new THREE.Mesh(
      this.unitPlane,
      new THREE.MeshBasicMaterial({ color: new THREE.Color(DROP_LINE), transparent: true, depthWrite: false, side: THREE.DoubleSide }),
    );
    this.insertBar.visible = false;
    this.insertBar.renderOrder = 6;
    this.insertBar.userData.overlay = true;

    this.frameEl = document.createElement("div");
    this.frameEl.className = "stage-frame";
    this.frameEl.hidden = true;
    container.appendChild(this.frameEl);

    const svgEl = <K extends "svg" | "path">(name: K) => document.createElementNS("http://www.w3.org/2000/svg", name);
    this.band = { svg: svgEl("svg"), line: svgEl("path"), tip: svgEl("path") };
    this.band.svg.classList.add("stage-band");
    this.band.svg.append(this.band.line, this.band.tip);
    container.appendChild(this.band.svg);

    const canvas = this.renderer.domElement;
    canvas.addEventListener("pointerdown", this.onPointerDown, { capture: true });
    canvas.addEventListener("pointermove", this.onPointerMove);
    canvas.addEventListener("pointerup", this.onPointerUp);
    canvas.addEventListener("pointercancel", this.onPointerCancel);
    canvas.addEventListener("pointerleave", this.onPointerLeave);
    canvas.addEventListener("dblclick", this.onDoubleClick);
    canvas.addEventListener("contextmenu", this.onContextMenu);
    canvas.addEventListener("webglcontextlost", this.onContextLost);
    canvas.addEventListener("webglcontextrestored", this.onContextRestored);

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(container);
    this.resize();

    this.waitForFonts();
    this.raf = requestAnimationFrame(this.tick);
  }

  // --- öffentliche API -------------------------------------------------------------------

  setData(data: EngineData) {
    const boardSetChanged =
      data.boards.map((b) => b.id).join(",") !== this.data.boards.map((b) => b.id).join(",");
    this.data = data;
    this.graph = buildGraph(data.nodes, data.links);
    if (boardSetChanged) this.needsFit = true;
    this.sync();
  }

  setHighlight(key: string | null) {
    if (key === this.highlightKey) return;
    this.highlightKey = key;
    this.placeGlow(this.glows.highlight, key && key !== this.selectedKey ? key : null);
    this.applyEdgeHighlight();
  }

  setSelected(key: string | null) {
    if (key === this.selectedKey) return;
    this.selectedKey = key;
    this.placeGlow(this.glows.selected, key);
    this.placeGlow(this.glows.highlight, this.highlightKey && this.highlightKey !== key ? this.highlightKey : null);
    this.placePartners();
    this.applyEdgeHighlight();
  }

  /** Markierte Karten umranden. Zieht man eine davon, wandern alle mit. */
  setMarked(keys: ReadonlySet<string>) {
    this.markedKeys = keys;
    this.placeMarks();
  }

  /** Markier-Modus: Klicken markiert und Ziehen spannt einen Rahmen auf, wie sonst mit Shift, Cmd oder Ctrl. */
  setMarkMode(on: boolean) {
    this.markMode = on;
  }

  /**
   * Verbinden: Von diesem Knoten geht ein Gummiband zur Maus, der nächste Klick auf einen anderen Knoten wählt das Ziel
   * (onSelect). Die Kamera bleibt frei, und Zweige lassen sich aufklappen, damit jedes Ziel erreichbar ist.
   */
  setLinking(nodeId: number | null) {
    const key = nodeId === null ? null : nodeKey(nodeId);
    if (key === this.linkFrom) return;
    this.linkFrom = key;
    this.linkPointer = null;
    this.setDropTarget(null);
    this.setHover(null);
    this.placePartners();
  }

  /** Suche: Nur diese Karten bleiben hell, alle übrigen Knoten werden abgedunkelt. null hebt das auf. */
  setSearch(keys: ReadonlySet<string> | null) {
    this.searchKeys = keys;
  }

  /** Ziel beim Ziehen: «into» umrandet die Karte, «before»/«after» zeigen einen Strich darüber bzw. darunter. */
  setDropTarget(key: string | null, zone: DropZone = "into") {
    if (key === this.dropKey && zone === this.dropZone) return;
    this.dropKey = key;
    this.dropZone = zone;
    this.placeDrop();
  }

  /** Leiste und Zettel zur gewählten Karte: Ihr Inhalt kommt von React, die Szene hält sie an der richtigen Stelle. */
  setOverlays(toolbar: HTMLElement | null, note: HTMLElement | null) {
    this.overlayEl = toolbar;
    this.noteEl = note;
  }

  /** Was liegt unter einem Bildschirmpunkt? */
  pick(clientX: number, clientY: number): MindSelection | null {
    const card = this.pickCard(clientX, clientY);
    return card ? this.selectionOf(card.node) : null;
  }

  /** Wie pick, dazu die Höhe des Punkts auf der Karte: 0 = oberer Rand, 1 = unterer Rand. */
  pickAt(clientX: number, clientY: number): { sel: MindSelection; fy: number } | null {
    const hit = this.pickHit(clientX, clientY);
    return hit ? { sel: this.selectionOf(hit.card.node), fy: hit.fy } : null;
  }

  focusNode(nodeId: number) {
    this.focusKey(nodeKey(nodeId));
  }

  focusBoard(boardId: number) {
    this.focusKey(rootKey(boardId));
  }

  /** Fliegt zum Spiegelknoten dieser Verbindung. */
  focusMirror(linkId: number) {
    this.focusKey(mirrorKey(linkId));
  }

  /**
   * Schiebt die Ansicht gerade so weit, dass die Karten ganz zu sehen sind. Der Zoom bleibt, ausser sie haben zusammen
   * keinen Platz: Dann geht die Kamera so weit zurück wie nötig.
   */
  panTo(keys: readonly string[]) {
    if (!this.width || !this.height) return;
    const box = new THREE.Box3();
    for (const key of keys) {
      const found = this.findCard(key);
      if (!found) continue;
      const { view, card } = found;
      const at = card.mesh.position.clone().add(view.content.position).add(view.targetPos);
      box.union(new THREE.Box3().setFromCenterAndSize(at, new THREE.Vector3(card.node.w, card.node.h, 0)));
    }
    if (box.isEmpty()) return;
    const at = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    // Fliegt die Kamera gerade, zählt, wo sie ankommt.
    const target = this.camAnim?.toTarget ?? this.controls.target;
    const offset = (this.camAnim?.toPos ?? this.camera.position).clone().sub(target);
    const tanV = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
    const inside = 1 - (2 * PAN_MARGIN) / this.height;
    const insideX = 1 - (2 * PAN_MARGIN) / this.width;
    const needed = Math.max(size.y / 2 / inside, size.x / 2 / insideX / this.camera.aspect) / tanV;
    const distance = target.z + offset.z - at.z;
    const zoomOut = keys.length > 1 && needed > distance;
    if (zoomOut) offset.multiplyScalar(Math.min(needed / distance, this.controls.maxDistance / offset.length()));
    const camera = target.clone().add(offset);
    const halfHeight = (camera.z - at.z) * tanV;
    const margin = (PAN_MARGIN / this.height) * 2 * halfHeight;
    const missing = (where: number, from: number, half: number, length: number) => {
      const reach = Math.max(0, half - length / 2 - margin);
      return where - clamp(where, from - reach, from + reach);
    };
    const move = new THREE.Vector3(
      missing(at.x, camera.x, halfHeight * this.camera.aspect, size.x),
      missing(at.y, camera.y, halfHeight, size.y),
      0,
    );
    if (!zoomOut && move.lengthSq() === 0) return;
    this.autoFit = false;
    this.animateCamera(camera.add(move), target.clone().add(move), true, 0.5);
  }

  fitView(animate = true) {
    const box = new THREE.Box3();
    for (const v of this.views.values()) {
      if (v.removing || !v.layout) continue;
      const { width: w, height: h } = v.layout;
      box.expandByPoint(new THREE.Vector3(v.targetPos.x - w / 2, v.targetPos.y - h / 2, 0));
      box.expandByPoint(new THREE.Vector3(v.targetPos.x + w / 2, v.targetPos.y + h / 2, 0));
    }
    if (box.isEmpty() || !this.width || !this.height) return;
    this.needsFit = false;
    this.autoFit = true;

    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    const tanV = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
    const tanH = tanV * this.camera.aspect;
    let dist = Math.max(size.x / 2 / tanH, size.y / 2 / tanV);
    dist = Math.min(this.controls.maxDistance, Math.max(this.controls.minDistance, dist * 1.1 + 60));
    this.animateCamera(new THREE.Vector3(center.x, center.y, dist), center, animate);
    this.gridTargetPos.set(center.x, center.y, -80);
  }

  dispose() {
    this.disposed = true;
    this.abortPress();
    cancelAnimationFrame(this.raf);
    this.resizeObserver.disconnect();
    const canvas = this.renderer.domElement;
    canvas.removeEventListener("pointerdown", this.onPointerDown, { capture: true });
    canvas.removeEventListener("pointermove", this.onPointerMove);
    canvas.removeEventListener("pointerup", this.onPointerUp);
    canvas.removeEventListener("pointercancel", this.onPointerCancel);
    canvas.removeEventListener("pointerleave", this.onPointerLeave);
    canvas.removeEventListener("dblclick", this.onDoubleClick);
    canvas.removeEventListener("contextmenu", this.onContextMenu);
    canvas.removeEventListener("webglcontextlost", this.onContextLost);
    canvas.removeEventListener("webglcontextrestored", this.onContextRestored);
    for (const v of this.views.values()) this.disposeView(v);
    this.views.clear();
    for (const glow of [...Object.values(this.glows), ...this.markGlows.values(), ...this.partnerGlows.values()]) {
      glow.mesh.material.dispose();
    }
    this.insertBar.material.dispose();
    this.frameEl.remove();
    this.band.svg.remove();
    this.controls.dispose();
    this.grid.geometry.dispose();
    this.grid.material.dispose();
    this.highlightEdgeMaterial.dispose();
    this.unitPlane.dispose();
    this.tex.disposeAll();
    this.renderer.dispose();
    canvas.remove();
  }

  // --- Aufbau der Szene ------------------------------------------------------------------

  private waitForFonts() {
    const fonts = document.fonts;
    const timeout = new Promise((resolve) => setTimeout(resolve, 2000));
    const loads = Promise.all(
      [this.tex.font(600, 13), this.tex.font(700, 13), this.tex.font(500, 11), this.tex.font(600, 12)].map((f) =>
        fonts.load(f).catch(() => undefined),
      ),
    ).then(() => fonts.ready);
    void Promise.race([loads, timeout]).then(() => {
      if (this.disposed) return;
      this.fontsReady = true;
      this.tex.refreshFont();
      for (const v of this.views.values()) v.signature = "";
      this.sync();
    });
  }

  private sync() {
    if (!this.fontsReady) return;
    const taskByNode = new Map<number, Task>();
    const taskCount = new Map<number, number>();
    for (const t of this.data.tasks) {
      if (t.nodeId !== null) taskByNode.set(t.nodeId, t);
      taskCount.set(t.boardId, (taskCount.get(t.boardId) ?? 0) + 1);
    }

    this.progress = progressOf([...this.graph.tops.values()].flat(), this.graph.children, taskByNode);

    const present = new Set<number>();
    this.data.boards.forEach((board, order) => {
      present.add(board.id);
      let view = this.views.get(board.id);
      if (!view || view.removing) {
        if (view) this.removeView(view);
        view = this.createView(board.id);
      }
      view.order = order;
      const count = taskCount.get(board.id) ?? 0;
      const signature = this.signature(board, taskByNode, count);
      if (signature !== view.signature) {
        const layout = layoutBoard({
          board,
          graph: this.graph,
          taskByNode,
          progress: this.progress,
          taskCount: count,
          collapsed: this.data.collapsed,
          openMirrors: this.data.openMirrors,
          preferredWidth: this.tex.preferredWidth,
          lineCount: this.tex.lineCount,
        });
        this.buildView(view, layout);
        view.signature = signature;
      }
    });
    for (const view of this.views.values()) {
      if (!present.has(view.boardId)) view.removing = true;
    }

    this.computeTargets();
    if (this.needsFit) this.fitView(this.views.size > 0 && this.hasRendered);
    this.refreshGlows();
    this.refreshHot();
  }

  private hasRendered = false;

  private signature(board: Board, taskByNode: Map<number, Task>, taskCount: number) {
    const { byBoard, linksFrom, linksTo } = this.graph;
    const parts = [board.title, board.color, board.letter, String(taskCount)];
    for (const n of byBoard.get(board.id) ?? []) {
      const t = taskByNode.get(n.id);
      // Titel und Checkliste des Tasks bestimmen das Checklisten-Zeichen seiner Unterknoten.
      const checklist = t ? t.checklist.map((c) => `${c.done ? "x" : "o"}${c.text}`).join("\u0001") : "";
      const fold = this.data.collapsed.has(n.id) ? "z" : "";
      parts.push(`${n.id}:${n.parentId}:${n.position}:${fold}:${n.title}:${t ? `${t.status}:${t.title}:${checklist}` : ""}`);
      parts.push(this.progressSignature(n.id));
      parts.push(`>${linksTo.get(n.id)?.length ?? 0}`);
      for (const link of linksFrom.get(n.id) ?? []) parts.push(this.mirrorSignature(link.toId, mirrorKey(link.id)));
    }
    return parts.join("|");
  }

  private progressSignature(nodeId: number) {
    const p = this.progress.get(nodeId);
    return p ? `${p.state}${p.open}` : "";
  }

  /** Was ein Spiegel zeigt: Titel und Stand des Originals und die Anzahl Unterknoten, aufgeklappt auch diese. */
  private mirrorSignature(nodeId: number, key: string): string {
    const children = this.graph.children.get(nodeId) ?? [];
    const open = this.data.openMirrors.has(key) ? children : [];
    return [
      `${key}:${children.length}:${this.graph.byId.get(nodeId)?.title}:${this.progressSignature(nodeId)}`,
      ...open.map((child) => this.mirrorSignature(child.id, `${key}/${child.id}`)),
    ].join("|");
  }

  private createView(boardId: number): BoardView {
    const group = new THREE.Group();
    const content = new THREE.Group();
    group.add(content);
    this.scene.add(group);
    const edgeMaterial = new LineMaterial({ color: 0xffffff, linewidth: 2, transparent: true, opacity: 0.55, depthWrite: false });
    edgeMaterial.resolution.set(this.width, this.height);
    edgeMaterial.userData.base = 0.55;
    const mirrorEdgeMaterial = new LineMaterial({
      color: 0x8a8aa0,
      linewidth: 1.5,
      dashed: true,
      dashSize: 4,
      gapSize: 4,
      transparent: true,
      opacity: 1,
      depthWrite: false,
    });
    mirrorEdgeMaterial.resolution.set(this.width, this.height);
    mirrorEdgeMaterial.userData.base = 1;
    const view: BoardView = {
      boardId,
      order: 0,
      group,
      content,
      layout: null,
      signature: "",
      texKeys: [],
      cards: new Map(),
      edges: new Map(),
      curves: [],
      particles: null,
      edgeMaterial,
      mirrorEdgeMaterial,
      fadeMaterials: [],
      opacity: 0,
      removing: false,
      targetPos: new THREE.Vector3(),
    };
    this.views.set(boardId, view);
    return view;
  }

  private clearView(view: BoardView, releaseTextures = true) {
    const shared: (THREE.Material | undefined)[] = [view.edgeMaterial, view.mirrorEdgeMaterial, this.highlightEdgeMaterial];
    for (const child of [...view.content.children]) {
      view.content.remove(child);
      // Leuchtrahmen und Einfüge-Strich gehören der Szene: Sie bleiben erhalten und werden danach neu platziert.
      if (child.userData.overlay) continue;
      const obj = child as THREE.Mesh | Line2 | THREE.Points;
      if (obj.geometry && obj.geometry !== this.unitPlane) obj.geometry.dispose();
      const mat = (obj as THREE.Mesh).material as THREE.Material | undefined;
      if (mat && !shared.includes(mat)) mat.dispose();
    }
    if (releaseTextures) for (const key of view.texKeys) this.tex.release(key);
    view.texKeys = [];
    view.cards.clear();
    view.edges.clear();
    view.curves = [];
    view.particles = null;
    view.fadeMaterials = [view.edgeMaterial, view.mirrorEdgeMaterial];
  }

  private disposeView(view: BoardView) {
    this.clearView(view);
    view.edgeMaterial.dispose();
    view.mirrorEdgeMaterial.dispose();
    this.scene.remove(view.group);
  }

  private removeView(view: BoardView) {
    this.disposeView(view);
    this.views.delete(view.boardId);
  }

  private useTex(view: BoardView, ref: TexRef) {
    view.texKeys.push(ref.key);
    return ref.texture;
  }

  private buildView(view: BoardView, layout: BoardLayout) {
    // Erst neue Texturen holen, dann alte freigeben: unveränderte Karten behalten ihre Textur.
    const previousKeys = view.texKeys;
    this.clearView(view, false);
    try {
      this.populateView(view, layout);
    } finally {
      for (const key of previousKeys) this.tex.release(key);
    }
  }

  private populateView(view: BoardView, layout: BoardLayout) {
    view.layout = layout;
    const { width: W, height: H, board } = layout;
    view.content.position.set(-W / 2, H / 2, 0);
    view.edgeMaterial.color.set(board.color);

    // Platte
    const plateMat = new THREE.MeshBasicMaterial({
      map: this.useTex(view, this.tex.plate(board, W, H, layout.taskCount, layout.empty)),
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const plate = new THREE.Mesh(new THREE.PlaneGeometry(W, H), plateMat);
    plate.position.set(W / 2, -H / 2, 0);
    plate.renderOrder = 0;
    view.content.add(plate);
    view.fadeMaterials.push(plateMat);

    // Verbindungen (Bezier-Kurven wie im Mockup)
    for (const n of layout.nodes) {
      if (!n.parentKey) continue;
      const p = layout.byKey.get(n.parentKey);
      if (!p) continue;
      const x0 = p.x + p.w;
      const y0 = -(p.y + p.h / 2);
      const x1 = n.x;
      const y1 = -(n.y + n.h / 2);
      const mx = (x0 + x1) / 2;
      const curve = new THREE.CubicBezierCurve3(
        new THREE.Vector3(x0, y0, 0.5),
        new THREE.Vector3(mx, y0, 0.5),
        new THREE.Vector3(mx, y1, 0.5),
        new THREE.Vector3(x1, y1, 0.5),
      );
      const geometry = new LineGeometry();
      geometry.setPositions(curve.getPoints(28).flatMap((v) => [v.x, v.y, v.z]));
      const line = new Line2(geometry, n.kind === "mirror" ? view.mirrorEdgeMaterial : view.edgeMaterial);
      line.renderOrder = 1;
      view.content.add(line);
      if (n.kind === "mirror") {
        // Bleibt immer gestrichelt: ohne Lichtpunkt und ohne Hervorhebung des Pfads.
        line.computeLineDistances();
        continue;
      }
      view.edges.set(n.key, line);
      view.curves.push(curve);
    }

    // Karten
    for (const n of layout.nodes) {
      const ref = this.tex.card(n, board);
      const material = new THREE.MeshBasicMaterial({
        map: this.useTex(view, ref),
        transparent: true,
        alphaTest: 0.02,
        side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(this.unitPlane, material);
      mesh.scale.set(n.w, n.h, 1);
      mesh.position.set(n.x + n.w / 2, -(n.y + n.h / 2), 1);
      mesh.renderOrder = 3;
      mesh.userData.key = n.key;
      view.content.add(mesh);
      view.cards.set(n.key, { mesh, node: n, hover: 0, dim: this.dimTarget(n), texKey: ref.key, hot: null });
      view.fadeMaterials.push(material);
    }

    // Lichtpunkte, die entlang der Verbindungen fliessen
    if (!this.reducedMotion && view.curves.length > 0) {
      const count = view.curves.length;
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(count * 3), 3));
      geometry.setAttribute("color", new THREE.BufferAttribute(new Float32Array(count * 3), 3));
      const material = new THREE.PointsMaterial({
        size: 7,
        sizeAttenuation: false,
        map: this.useTex(view, this.tex.dot()),
        vertexColors: true,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const points = new THREE.Points(geometry, material);
      points.frustumCulled = false;
      points.renderOrder = 2;
      view.content.add(points);
      view.particles = points;
      view.fadeMaterials.push(material);
    }

    for (const m of view.fadeMaterials) {
      if (m.userData.base === undefined) m.userData.base = m.opacity;
    }
    this.applyOpacity(view);
    this.applyEdgeHighlight();
  }

  private computeTargets() {
    // Die Ebenen liegen untereinander, das Ganze um den Ursprung zentriert.
    const list = [...this.views.values()].filter((v) => !v.removing && v.layout).sort((a, b) => a.order - b.order);
    const gap = 44;
    const total = list.reduce((sum, v) => sum + v.layout!.height, 0) + gap * Math.max(0, list.length - 1);
    let top = total / 2;
    for (const v of list) {
      const h = v.layout!.height;
      v.targetPos.set(0, top - h / 2, 0);
      top -= h + gap;
    }
    for (const v of list) {
      if (v.opacity === 0 && v.group.position.lengthSq() === 0) {
        // neue Ebene: von leicht unterhalb einblenden
        v.group.position.copy(v.targetPos).add(new THREE.Vector3(0, -60, 0));
      }
    }
  }

  private animateCamera(pos: THREE.Vector3, target: THREE.Vector3, animate: boolean, duration = 0.9) {
    if (!animate || this.reducedMotion) {
      this.camAnim = null;
      this.camera.position.copy(pos);
      this.controls.target.copy(target);
      this.controls.update();
      return;
    }
    this.camAnim = {
      fromPos: this.camera.position.clone(),
      toPos: pos,
      fromTarget: this.controls.target.clone(),
      toTarget: target,
      t: 0,
      duration,
      forNote: false,
    };
  }

  private focusKey(key: string) {
    const found = this.findCard(key);
    if (!found) return;
    const { view, card } = found;
    const world = card.mesh.position.clone().add(view.content.position).add(view.targetPos);
    this.autoFit = false;
    this.animateCamera(world.clone().add(new THREE.Vector3(0, 0, 720)), world, true);
    this.pulseUntil = performance.now() + 2200;
    this.placeGlow(this.glows.pulse, key);
  }

  // --- Hervorhebungen --------------------------------------------------------------------

  private findCard(key: string): { view: BoardView; card: CardView } | null {
    for (const view of this.views.values()) {
      if (view.removing) continue;
      const card = view.cards.get(key);
      if (card) return { view, card };
    }
    return null;
  }

  private makeGlow(colors: GlowColors): Glow {
    return this.makeFrame((w, h, radius) => this.tex.glow(w, h, radius, ...colors));
  }

  private makeFrame(draw: Glow["draw"]): Glow {
    const mesh = new THREE.Mesh(
      this.unitPlane,
      new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide }),
    );
    mesh.visible = false;
    mesh.renderOrder = 5;
    mesh.userData.overlay = true;
    return { mesh, texKey: null, key: null, draw };
  }

  private placeGlow(glow: Glow, key: string | null) {
    glow.key = key;
    const found = key ? this.findCard(key) : null;
    if (!found) {
      glow.mesh.visible = false;
      glow.mesh.removeFromParent();
      if (glow.texKey) this.tex.release(glow.texKey);
      glow.texKey = null;
      return;
    }
    const { view, card } = found;
    const { w, h, kind } = card.node;
    const ref = glow.draw(w, h, cornerRadius(kind));
    if (glow.texKey) this.tex.release(glow.texKey);
    glow.texKey = ref.key;
    glow.mesh.material.map = ref.texture;
    glow.mesh.material.needsUpdate = true;
    const pad = TextureFactory.GLOW_PAD;
    glow.mesh.scale.set(w + pad * 2, h + pad * 2, 1);
    glow.mesh.position.set(card.mesh.position.x, card.mesh.position.y, 1.6);
    view.content.add(glow.mesh);
    glow.mesh.visible = true;
  }

  /** Umrandet die markierten Karten und jene, die der aufgespannte Rahmen gerade erfasst. */
  private placeMarks() {
    this.placeGroup(this.markGlows, new Set([...this.markedKeys, ...this.frameKeys]), () => this.makeGlow(SELECTED_GLOW));
  }

  /** Umrandet, was zum gewählten Knoten und zum Knoten unter der Maus gehört: seine Spiegel bzw. das Original. */
  private placePartners() {
    const keys = new Set<string>();
    if (!this.linkFrom) {
      for (const key of [this.selectedKey, this.hoverKey]) {
        const node = key ? this.findCard(key)?.card.node : undefined;
        if (node) for (const partner of this.partnersOf(node)) keys.add(partner);
      }
    }
    this.placeGroup(this.partnerGlows, keys, () => this.makeFrame((w, h, radius) => this.tex.ring(w, h, radius)));
  }

  private partnersOf(node: LayoutNode): string[] {
    if (node.mirror) return this.visibleKeys(node.mirror.nodeId);
    const links = node.nodeId === null ? undefined : this.graph.linksTo.get(node.nodeId);
    return (links ?? []).flatMap((link) => {
      const key = mirrorKey(link.id);
      return this.findCard(key) ? [key] : this.visibleKeys(link.fromId);
    });
  }

  /** Karte dieses Knotens oder, wenn er in einem zugeklappten Zweig liegt, die seines sichtbaren Vorfahren. */
  private visibleKeys(nodeId: number): string[] {
    const seen = new Set<number>();
    for (let id: number | null = nodeId; id !== null && !seen.has(id); id = this.graph.byId.get(id)?.parentId ?? null) {
      if (this.findCard(nodeKey(id))) return [nodeKey(id)];
      seen.add(id);
    }
    return [];
  }

  /** Legt die Rahmen einer Gruppe um genau diese Karten. */
  private placeGroup(group: Map<string, Glow>, keys: ReadonlySet<string>, make: () => Glow) {
    for (const [key, glow] of group) {
      if (keys.has(key)) continue;
      this.placeGlow(glow, null);
      glow.mesh.material.dispose();
      group.delete(key);
    }
    for (const key of keys) {
      const glow = group.get(key) ?? make();
      group.set(key, glow);
      this.placeGlow(glow, key);
    }
  }

  private placeDrop() {
    const into = this.dropZone === "into";
    this.placeGlow(this.glows.drop, into ? this.dropKey : null);
    const bar = this.insertBar;
    const found = !into && this.dropKey ? this.findCard(this.dropKey) : null;
    if (!found) {
      bar.visible = false;
      bar.removeFromParent();
      return;
    }
    const { view, card } = found;
    const { x, y, w, h } = card.node;
    // In der Mitte des Abstands zur Nachbarkarte (der Abstand ist 10 Einheiten).
    const lineY = this.dropZone === "before" ? y - 5 : y + h + 5;
    bar.scale.set(w, 3, 1);
    bar.position.set(x + w / 2, -lineY, 1.7);
    view.content.add(bar);
    bar.visible = true;
  }

  private refreshGlows() {
    this.placeGlow(this.glows.selected, this.selectedKey);
    this.placeGlow(
      this.glows.highlight,
      this.highlightKey && this.highlightKey !== this.selectedKey ? this.highlightKey : null,
    );
    this.placeMarks();
    this.placePartners();
    this.placeDrop();
    if (performance.now() < this.pulseUntil) this.placeGlow(this.glows.pulse, this.glows.pulse.key);
    this.applyEdgeHighlight();
  }

  /** Färbt den Pfad von der Wurzel zum hervorgehobenen Knoten (wie im Mockup). */
  private applyEdgeHighlight() {
    const path = new Set<string>();
    const key = this.highlightKey ?? this.hoverKey ?? this.selectedKey;
    const found = key ? this.findCard(key) : null;
    if (found?.view.layout) {
      let cur: LayoutNode | undefined = found.card.node;
      while (cur && cur.parentKey) {
        path.add(cur.key);
        cur = found.view.layout.byKey.get(cur.parentKey);
      }
    }
    for (const view of this.views.values()) {
      for (const [childKey, line] of view.edges) {
        line.material = path.has(childKey) ? this.highlightEdgeMaterial : view.edgeMaterial;
      }
    }
  }

  /** Soll die Karte wegen der Suche abgedunkelt sein? Board-Karten, gewählte und markierte Knoten bleiben hell. */
  private dimTarget(node: LayoutNode) {
    // Beim Verbinden treten Wurzeln und Spiegel zurück: Sie können kein Ziel sein.
    if (this.linkFrom && node.nodeId === null) return 1;
    if (!this.searchKeys || node.kind === "root" || node.key === this.selectedKey) return 0;
    const key = node.mirror ? originKey(node.mirror.nodeId) : node.key;
    return this.searchKeys.has(key) || this.markGlows.has(node.key) ? 0 : 1;
  }

  private applyOpacity(view: BoardView) {
    // Verbindungen und Lichtpunkte treten während der Suche zurück, damit die Treffer hervorstechen.
    const lines = 1 - 0.6 * this.searchFade;
    for (const m of view.fadeMaterials) {
      const isLine = m === view.edgeMaterial || m === view.mirrorEdgeMaterial || m === view.particles?.material;
      m.opacity = ((m.userData.base as number | undefined) ?? 1) * view.opacity * (isLine ? lines : 1);
    }
    for (const card of view.cards.values()) {
      const base = (card.mesh.material.userData.base as number | undefined) ?? 1;
      const search = 1 - 0.78 * card.dim;
      card.mesh.material.opacity = base * view.opacity * search * (this.draggingKeys.has(card.node.key) ? 0.35 : 1);
    }
  }

  // --- Picking und Eingabe ------------------------------------------------------------------

  private pickCard(clientX: number, clientY: number): CardView | null {
    return this.pickHit(clientX, clientY)?.card ?? null;
  }

  /** Richtet den Strahl auf einen Bildschirmpunkt. */
  private aim(clientX: number, clientY: number, rect = this.renderer.domElement.getBoundingClientRect()) {
    const ndc = new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
  }

  /** Karte unter dem Punkt und, falls getroffen, das Zeichen darauf. */
  private pickHit(clientX: number, clientY: number): { card: CardView; action: CardAction | null; fy: number } | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (clientX < rect.left || clientX > rect.right || clientY < rect.top || clientY > rect.bottom) return null;
    this.aim(clientX, clientY, rect);
    const meshes: THREE.Object3D[] = [];
    const lookup = new Map<THREE.Object3D, CardView>();
    for (const view of this.views.values()) {
      if (view.removing || view.opacity < 0.4) continue;
      for (const card of view.cards.values()) {
        meshes.push(card.mesh);
        lookup.set(card.mesh, card);
      }
    }
    const hit = this.raycaster.intersectObjects(meshes, false)[0];
    const card = hit ? lookup.get(hit.object) : undefined;
    if (!hit || !card) return null;
    // uv der Ebene: (0,0) unten links – umrechnen in Karten-Pixel mit y nach unten.
    const action = hit.uv ? actionAt(card.node, hit.uv.x * card.node.w, (1 - hit.uv.y) * card.node.h) : null;
    return { card, action, fy: hit.uv ? 1 - hit.uv.y : 0.5 };
  }

  private selectionOf(node: LayoutNode): MindSelection {
    if (node.mirror) return { kind: "mirror", key: node.key, boardId: node.boardId, ...node.mirror };
    return node.nodeId === null
      ? { kind: "root", boardId: node.boardId }
      : { kind: "node", nodeId: node.nodeId, boardId: node.boardId };
  }

  /** Lässt sich der Knoten, von dem das Gummiband ausgeht, mit diesem verbinden? */
  private isLinkTarget(node: LayoutNode) {
    return node.nodeId !== null && node.key !== this.linkFrom;
  }

  /** marks: Ein Klick würde markieren, dann zählt die ganze Karte und nicht ihre Zeichen. */
  private setHover(card: CardView | null, action: CardAction | null = null, marks = this.markMode) {
    // Beim Verbinden zählt ebenfalls die ganze Karte, nur Zu- und Aufklappen geht weiterhin.
    if (this.linkFrom) {
      if (action !== "fold") action = null;
      this.setDropTarget(card && !action && this.isLinkTarget(card.node) ? card.node.key : null);
    } else if (marks) action = null;
    const key = card?.node.key ?? null;
    if (key !== this.hoverKey) {
      const previous = this.hoverKey ? this.findCard(this.hoverKey) : null;
      if (previous) this.setCardHot(previous.view, previous.card, null);
      this.hoverKey = key;
      this.placePartners();
      this.applyEdgeHighlight();
      this.callbacks.onHover(card ? this.selectionOf(card.node) : null);
    }
    this.hoverAction = card ? action : null;
    const found = card ? this.findCard(card.node.key) : null;
    if (found) this.setCardHot(found.view, found.card, this.hoverAction);
    const canvas = this.renderer.domElement;
    canvas.style.cursor = this.cursorFor(card?.node ?? null, action, marks);
    const label = !card ? "" : action ? actionLabel(card.node, action) : progressLabel(card.node);
    if (canvas.title !== label) canvas.title = label;
  }

  private cursorFor(node: LayoutNode | null, action: CardAction | null, marks: boolean) {
    if (this.linkFrom) return action || (node && this.isLinkTarget(node)) ? "pointer" : "crosshair";
    if (marks) {
      if (!node || node.nodeId === null) return "crosshair";
      return this.markedKeys.has(node.key) ? "grab" : "pointer";
    }
    if (!node) return "";
    return action || node.nodeId === null ? "pointer" : "grab";
  }

  /** Hebt ein Zeichen der Karte hervor (eigene Textur-Variante) oder nimmt die Hervorhebung zurück. */
  private setCardHot(view: BoardView, card: CardView, hot: CardAction | null) {
    if (card.hot === hot || !view.layout) return;
    const ref = this.tex.card(card.node, view.layout.board, hot);
    const old = card.texKey;
    card.mesh.material.map = ref.texture;
    card.texKey = ref.key;
    card.hot = hot;
    const index = view.texKeys.indexOf(old);
    if (index >= 0) view.texKeys.splice(index, 1);
    view.texKeys.push(ref.key);
    this.tex.release(old);
  }

  /** Nach dem Neuaufbau einer Ebene: Hervorhebung des Zeichens unter dem Mauszeiger wiederherstellen. */
  private refreshHot() {
    if (!this.hoverKey) return;
    const found = this.findCard(this.hoverKey);
    if (!found) return;
    const action = this.hoverAction;
    const valid = action && cardActions(found.card.node).some((spot) => spot.action === action) ? action : null;
    this.setHover(found.card, valid);
  }

  /** Markiert ein Klick bzw. Ziehen gerade, statt auszuwählen und zu verschieben? */
  private marksOn(e: MouseEvent) {
    return this.markMode || e.shiftKey || e.metaKey || e.ctrlKey;
  }

  /** Hält die Kamera an. Bei Berührung verfolgt die Steuerung den Finger trotzdem, damit ein zweiter zoomen kann. */
  private holdCamera(e: PointerEvent) {
    if (e.pointerType === "touch") this.controls.touches.ONE = null;
    else this.controls.enabled = false;
  }

  private freeCamera() {
    this.controls.enabled = true;
    this.controls.touches.ONE = THREE.TOUCH.PAN;
  }

  private onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0) return;
    if (!e.isPrimary) {
      // Zweiter Finger: Ab jetzt verschiebt und zoomt er die Ansicht. Gezogene Knoten bleiben am ersten Finger.
      if (!(this.pressed?.dragging && this.pressed.drag === "nodes")) this.abortPress();
      return;
    }
    // Falls das Loslassen verloren ging (z. B. beim Wechsel in eine andere App).
    this.abortPress();
    // Auf der Bühne lässt sich kein Text markieren, darum hebt der Browser hier auch keine alte Auswahl auf.
    const text = window.getSelection();
    if (text && !text.isCollapsed) text.removeAllRanges();
    const hit = this.pickHit(e.clientX, e.clientY);
    const node = hit?.card.node ?? null;
    const linking = this.linkFrom !== null;
    const marks = !linking && this.marksOn(e);
    // Auf einer Karte und beim Markieren übernimmt die Szene das Ziehen, nicht die Kamerasteuerung.
    if (!linking && (node || marks)) {
      this.holdCamera(e);
      this.renderer.domElement.setPointerCapture(e.pointerId);
    }
    this.pressed = {
      key: node?.key ?? null,
      action: hit?.action ?? null,
      marks,
      // Beim Markieren verschiebt nur eine schon markierte Karte, überall sonst beginnt ein Rahmen.
      drag:
        marks && !(node && this.markedKeys.has(node.key))
          ? "frame"
          : !linking && node && node.nodeId !== null
            ? "nodes"
            : null,
      x: e.clientX,
      y: e.clientY,
      pointerId: e.pointerId,
      dragging: false,
    };
  };

  private onPointerMove = (e: PointerEvent) => {
    if (this.linkFrom && e.pointerType !== "touch") {
      const rect = this.renderer.domElement.getBoundingClientRect();
      this.linkPointer = { x: e.clientX - rect.left, y: e.clientY - rect.top };
    }
    const p = this.pressed;
    if (!p) {
      if (e.pointerType === "touch") return;
      const hit = this.pickHit(e.clientX, e.clientY);
      this.setHover(hit?.card ?? null, hit?.action ?? null, this.marksOn(e));
      return;
    }
    if (p.pointerId !== e.pointerId || !p.drag) return;
    if (!p.dragging && Math.hypot(e.clientX - p.x, e.clientY - p.y) > DRAG_THRESHOLD) this.startDrag(p, e);
    if (!p.dragging) return;
    if (p.drag === "frame") this.updateFrame(p, e);
    else this.callbacks.onDragMove(e.clientX, e.clientY);
  };

  private startDrag(p: Press, e: PointerEvent) {
    const canvas = this.renderer.domElement;
    if (p.drag === "frame") {
      p.dragging = true;
      this.camAnim = null;
      this.setHover(null);
      canvas.style.cursor = "crosshair";
      window.addEventListener("keydown", this.onFrameKey, { capture: true });
      return;
    }
    const node = p.key ? this.findCard(p.key)?.card.node : undefined;
    if (!node) return;
    p.dragging = true;
    this.controls.enabled = false;
    this.draggingKeys = this.markedKeys.has(node.key) ? this.markedKeys : new Set([node.key]);
    this.setHover(null);
    canvas.style.cursor = "grabbing";
    this.callbacks.onDragStart(node.nodeId!, e.clientX, e.clientY);
  }

  private finishPress(e: PointerEvent) {
    const p = this.pressed;
    if (!p || p.pointerId !== e.pointerId) return;
    this.releasePress(p);
    if (p.dragging) {
      if (p.drag === "frame") this.finishFrame(true);
      else this.callbacks.onDragEnd(e.clientX, e.clientY);
      return;
    }
    if (Math.hypot(e.clientX - p.x, e.clientY - p.y) > DRAG_THRESHOLD) return;
    const node = p.key ? this.findCard(p.key)?.card.node : undefined;
    // Beim Verbinden bleibt ein Klick auf eine Karte, die kein Ziel sein kann, ohne Wirkung.
    if (this.linkFrom && node && p.action !== "fold") {
      if (this.isLinkTarget(node)) this.callbacks.onSelect(this.selectionOf(node));
    } else if (p.marks) {
      if (node?.nodeId != null) this.callbacks.onMark(node.nodeId);
    } else if (node && p.action) this.callbacks.onCardAction(this.selectionOf(node), p.action);
    else this.callbacks.onSelect(node ? this.selectionOf(node) : null);
  }

  /** Verwirft den laufenden Klick, Rahmen oder das Ziehen von Knoten. */
  private abortPress() {
    const p = this.pressed;
    if (!p) return;
    this.releasePress(p);
    if (!p.dragging) return;
    if (p.drag === "frame") this.finishFrame(false);
    else this.callbacks.onDragCancel();
  }

  private releasePress(p: Press) {
    this.pressed = null;
    this.draggingKeys = new Set();
    this.freeCamera();
    const canvas = this.renderer.domElement;
    if (canvas.hasPointerCapture(p.pointerId)) canvas.releasePointerCapture(p.pointerId);
    if (p.dragging) canvas.style.cursor = "";
  }

  // --- Rahmen zum Markieren --------------------------------------------------------------------

  private updateFrame(p: Press, e: PointerEvent) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const style = this.frameEl.style;
    style.left = `${Math.min(p.x, e.clientX) - rect.left}px`;
    style.top = `${Math.min(p.y, e.clientY) - rect.top}px`;
    style.width = `${Math.abs(e.clientX - p.x)}px`;
    style.height = `${Math.abs(e.clientY - p.y)}px`;
    this.frameEl.hidden = false;

    const marked = this.markedBoard();
    this.frameNodes = this.nodesInFrame(this.cardPlanePoint(p.x, p.y), this.cardPlanePoint(e.clientX, e.clientY), marked);
    const keys = this.frameNodes.filter((n) => marked === null || n.boardId === marked).map((n) => n.key);
    if (keys.length === this.frameKeys.size && keys.every((key) => this.frameKeys.has(key))) return;
    this.frameKeys = new Set(keys);
    this.placeMarks();
  }

  private finishFrame(mark: boolean) {
    window.removeEventListener("keydown", this.onFrameKey, { capture: true });
    this.frameEl.hidden = true;
    const ids = this.frameNodes.map((n) => n.nodeId!);
    // Die erfassten Karten leuchten weiter, bis React die neue Markierung meldet (sonst flackern sie kurz).
    if (mark) this.markedKeys = new Set([...this.markedKeys, ...this.frameKeys]);
    this.frameNodes = [];
    this.frameKeys = new Set();
    this.placeMarks();
    if (mark && ids.length > 0) this.callbacks.onMarkFrame(ids);
  }

  /** Esc bricht nur den Rahmen ab, die bisherige Markierung bleibt. */
  private onFrameKey = (e: KeyboardEvent) => {
    if (e.key !== "Escape") return;
    e.preventDefault();
    e.stopPropagation();
    this.abortPress();
  };

  /** Punkt auf der Höhe der Karten, der an dieser Stelle des Bildschirms liegt. */
  private cardPlanePoint(clientX: number, clientY: number) {
    this.aim(clientX, clientY);
    const { origin, direction } = this.raycaster.ray;
    return origin.clone().addScaledVector(direction, (1 - origin.z) / direction.z);
  }

  private markedBoard(): number | null {
    for (const key of this.markedKeys) {
      const found = this.findCard(key);
      if (found) return found.view.boardId;
    }
    return null;
  }

  /**
   * Knoten, die der Rahmen berührt, immer nur aus einer Mindmap (nur solche lassen sich zusammen verschieben):
   * aus der mit den schon markierten Knoten, sonst aus der, die dem Startpunkt am nächsten liegt.
   */
  private nodesInFrame(from: THREE.Vector3, to: THREE.Vector3, marked: number | null): LayoutNode[] {
    const minX = Math.min(from.x, to.x);
    const maxX = Math.max(from.x, to.x);
    const minY = Math.min(from.y, to.y);
    const maxY = Math.max(from.y, to.y);
    let best: { nodes: LayoutNode[]; distance: number } | null = null;
    for (const view of this.views.values()) {
      if (view.removing || !view.layout) continue;
      const { width, height } = view.layout;
      const left = view.group.position.x - width / 2;
      const top = view.group.position.y + height / 2;
      const nodes = view.layout.nodes.filter(
        (n) =>
          n.nodeId !== null &&
          left + n.x < maxX &&
          left + n.x + n.w > minX &&
          top - n.y > minY &&
          top - n.y - n.h < maxY,
      );
      if (nodes.length === 0) continue;
      const distance = view.boardId === marked ? -1 : Math.max(0, Math.abs(from.y - view.group.position.y) - height / 2);
      if (!best || distance < best.distance) best = { nodes, distance };
    }
    return best?.nodes ?? [];
  }

  private onPointerUp = (e: PointerEvent) => this.finishPress(e);
  private onPointerCancel = (e: PointerEvent) => {
    if (this.pressed?.pointerId === e.pointerId) this.abortPress();
  };
  private onPointerLeave = () => {
    this.linkPointer = null;
    if (!this.pressed) this.setHover(null);
  };

  private onDoubleClick = (e: MouseEvent) => {
    if (this.linkFrom) return;
    const hit = this.pickHit(e.clientX, e.clientY);
    // Beim Markieren zählen die beiden Klicks einzeln.
    if (hit && this.marksOn(e)) return;
    // Doppelklick auf ein Zeichen: Die beiden Klicks wurden schon als Aktionen behandelt.
    if (hit?.action) return;
    if (hit) this.callbacks.onDoubleClick(this.selectionOf(hit.card.node));
    else this.fitView(true);
  };

  private onContextMenu = (e: Event) => e.preventDefault();

  private onContextLost = (e: Event) => {
    e.preventDefault();
    cancelAnimationFrame(this.raf);
  };

  private onContextRestored = () => {
    for (const v of this.views.values()) v.signature = "";
    this.tex.disposeAll();
    this.sync();
    this.raf = requestAnimationFrame(this.tick);
  };

  // --- Darstellung ----------------------------------------------------------------------

  private resize() {
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    if (w === this.width && h === this.height) return;
    this.width = w;
    this.height = h;
    if (!w || !h) return;
    this.renderer.setSize(w, h, true);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.highlightEdgeMaterial.resolution.set(w, h);
    for (const v of this.views.values()) {
      v.edgeMaterial.resolution.set(w, h);
      v.mirrorEdgeMaterial.resolution.set(w, h);
    }
    if (this.needsFit || this.autoFit) this.fitView(false);
  }

  private updateParticles(view: BoardView) {
    const points = view.particles;
    if (!points || !view.layout) return;
    const pos = points.geometry.getAttribute("position") as THREE.BufferAttribute;
    const col = points.geometry.getAttribute("color") as THREE.BufferAttribute;
    const color = new THREE.Color(view.layout.board.color);
    const point = new THREE.Vector3();
    view.curves.forEach((curve, i) => {
      const t = (this.time * 0.16 + i * 0.137) % 1;
      curve.getPoint(t, point);
      pos.setXYZ(i, point.x, point.y, 0.8);
      const fade = Math.sin(Math.PI * t) * 0.9;
      col.setXYZ(i, color.r * fade, color.g * fade, color.b * fade);
    });
    pos.needsUpdate = true;
    col.needsUpdate = true;
  }

  /** Wo eine Karte gerade auf der Bühne liegt, in Pixeln. */
  private boxOf(card: CardView): Box {
    const corner = (x: number, y: number) => {
      const p = card.mesh.localToWorld(new THREE.Vector3(x, y, 0)).project(this.camera);
      return { x: ((p.x + 1) / 2) * this.width, y: ((1 - p.y) / 2) * this.height };
    };
    const { x, y } = corner(-0.5, 0.5);
    const end = corner(0.5, -0.5);
    return { x, y, w: end.x - x, h: end.y - y };
  }

  private updateOverlays() {
    const found = this.selectedKey ? this.findCard(this.selectedKey) : null;
    const card = found ? this.boxOf(found.card) : null;
    this.placeToolbar(card, this.placeNote(card));
  }

  /** Die Leiste liegt mitten über der Karte, ohne Platz dort darunter. Der Zettel geht vor: Verdeckt sie ihn, bleibt sie weg. */
  private placeToolbar(card: Box | null, note: Box | null) {
    const el = this.overlayEl;
    if (!el) return;
    const inner = el.firstElementChild;
    if (!card || !(inner instanceof HTMLElement)) {
      el.style.visibility = "hidden";
      return;
    }
    const { offsetWidth: w, offsetHeight: h } = inner;
    const center = card.x + card.w / 2;
    const x = clamp(center - w / 2, STAGE_MARGIN, Math.max(STAGE_MARGIN, this.width - w - STAGE_MARGIN));
    const above = card.y - TOOLBAR_GAP - h;
    const noRoom = above < STAGE_MARGIN;
    const y = noRoom ? Math.min(card.y + card.h + TOOLBAR_GAP, this.height - h - STAGE_MARGIN) : above;
    const inside = center > -40 && center < this.width + 40 && card.y + card.h > -40 && card.y < this.height + 40;
    const covers = note !== null && x < note.x + note.w && x + w > note.x && y < note.y + note.h && y + h > note.y;
    el.style.visibility = inside && !covers ? "visible" : "hidden";
    el.style.transform = `translate3d(${Math.round(x)}px, ${Math.round(y)}px, 0)`;
  }

  /** Der Zettel liegt unter der Karte, ohne Platz dort daneben und zuletzt unten auf der Bühne. */
  private placeNote(card: Box | null): Box | null {
    const el = this.noteEl;
    const inner = el?.firstElementChild;
    if (!el || !card || !(inner instanceof HTMLElement)) {
      if (el) el.style.visibility = "hidden";
      this.noteShown = false;
      return null;
    }
    const { offsetWidth: w, offsetHeight: h } = inner;
    if (!this.noteShown) {
      // Gezeigt wird er ab dem nächsten Bild: Dann steht fest, ob die Kamera ihm Platz macht.
      this.noteShown = true;
      this.makeRoom(card, h);
      return null;
    }
    const center = card.x + card.w / 2;
    const below = card.y + card.h + NOTE_GAP;
    const fits = this.camAnim?.forNote || (below > 40 && below + h < this.height - 6);
    const right = card.x + card.w + NOTE_GAP;
    const left = card.x - NOTE_GAP - w;
    const maxX = Math.max(STAGE_MARGIN, this.width - w - STAGE_MARGIN);
    const maxY = Math.max(STAGE_MARGIN, this.height - h - STAGE_MARGIN);
    let x = clamp(center - w / 2, STAGE_MARGIN, maxX);
    let y = fits ? below : maxY;
    if (!fits && (right < maxX || left > STAGE_MARGIN)) {
      x = right < maxX ? right : left;
      y = clamp(card.y - 40, STAGE_MARGIN, maxY);
    }
    el.style.visibility = "visible";
    el.style.transform = `translate3d(${Math.round(x)}px, ${Math.round(y)}px, 0)`;
    // Der Pfeil zeigt auf die Karte, aber nur von unten.
    el.toggleAttribute("data-below", fits);
    el.style.setProperty("--arrow", `${Math.round(clamp(center - x, 24, w - 24))}px`);
    return { x, y, w, h };
  }

  /** Der Zettel hat unter der Karte keinen Platz: Kamera nachführen, wenn möglich mit Platz für die Leiste darüber. */
  private makeRoom(card: Box, noteHeight: number) {
    const missing = card.y + card.h + NOTE_GAP + noteHeight + 12 - this.height;
    const highest = this.height - 12 - noteHeight - NOTE_GAP - card.h;
    const toolbar = this.overlayEl?.firstElementChild instanceof HTMLElement ? this.overlayEl.firstElementChild.offsetHeight : 0;
    const top = clamp(toolbar + TOOLBAR_GAP + STAGE_MARGIN, STAGE_MARGIN, Math.max(STAGE_MARGIN, highest));
    const shift = Math.min(missing, card.y - top);
    if (shift <= 0) return;
    // Karten liegen auf der Höhe z = 1.
    const visibleHeight = 2 * (this.camera.position.z - 1) * Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
    const move = new THREE.Vector3(0, (-shift / this.height) * visibleHeight, 0);
    this.autoFit = false;
    this.animateCamera(this.camera.position.clone().add(move), this.controls.target.clone().add(move), true, 0.4);
    if (this.camAnim) this.camAnim.forNote = true;
  }

  /** Gummiband beim Verbinden: von der Karte zum Mauszeiger bzw. zum Ziel darunter. */
  private updateBand() {
    const { svg, line, tip } = this.band;
    const source = this.linkFrom ? this.findCard(this.linkFrom) : null;
    const target = this.dropKey ? this.findCard(this.dropKey) : null;
    const from = source && this.linkPointer ? this.boxOf(source.card) : null;
    const to = target ? this.boxOf(target.card) : { ...(this.linkPointer ?? { x: 0, y: 0 }), w: 0, h: 0 };
    const onSource = from && to.x > from.x && to.x < from.x + from.w && to.y > from.y && to.y < from.y + from.h;
    const visible = from !== null && !onSource;
    svg.style.display = visible ? "" : "none";
    if (!visible) return;
    const paths = bandPaths(from, to);
    line.setAttribute("d", paths.line);
    tip.setAttribute("d", paths.tip);
  }

  private tick = (now: number) => {
    this.raf = requestAnimationFrame(this.tick);
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    this.time += dt;
    if (!this.width || !this.height) return;

    const k = 1 - Math.exp(-dt * 7);
    const fadeK = this.reducedMotion ? 1 : Math.min(1, k * 1.4);
    this.searchFade += ((this.searchKeys ? 1 : 0) - this.searchFade) * fadeK;
    for (const view of [...this.views.values()]) {
      for (const card of view.cards.values()) card.dim += (this.dimTarget(card.node) - card.dim) * fadeK;
      view.group.position.lerp(view.targetPos, k);
      const targetOpacity = view.removing ? 0 : 1;
      view.opacity += (targetOpacity - view.opacity) * Math.min(1, k * 1.4);
      if (view.removing && view.opacity < 0.02) {
        this.removeView(view);
        continue;
      }
      this.applyOpacity(view);
      for (const card of view.cards.values()) {
        const active = card.node.key === this.hoverKey && this.draggingKeys.size === 0 ? 1 : 0;
        card.hover += (active - card.hover) * Math.min(1, k * 1.6);
        const s = 1 + 0.045 * card.hover;
        card.mesh.scale.set(card.node.w * s, card.node.h * s, 1);
      }
      this.updateParticles(view);
    }

    this.grid.position.lerp(this.gridTargetPos, k * 0.8);

    const pulse = this.glows.pulse;
    if (pulse.mesh.visible) {
      const remaining = this.pulseUntil - now;
      if (remaining <= 0) this.placeGlow(pulse, null);
      else pulse.mesh.material.opacity = 0.35 + 0.65 * Math.abs(Math.sin(now / 220)) * Math.min(1, remaining / 500);
    }

    if (this.camAnim) {
      const a = this.camAnim;
      a.t = Math.min(1, a.t + dt / a.duration);
      const e = easeInOut(a.t);
      this.camera.position.lerpVectors(a.fromPos, a.toPos, e);
      this.controls.target.lerpVectors(a.fromTarget, a.toTarget, e);
      if (a.t >= 1) this.camAnim = null;
    }
    this.controls.update();
    this.scene.updateMatrixWorld();
    this.updateOverlays();
    this.updateBand();
    this.renderer.render(this.scene, this.camera);
    this.hasRendered = true;
  };
}
