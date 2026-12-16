import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { Line2 } from "three/addons/lines/Line2.js";
import { LineGeometry } from "three/addons/lines/LineGeometry.js";
import { LineMaterial } from "three/addons/lines/LineMaterial.js";
import type { Board, MindNode, Task } from "@/lib/types";
import { actionAt, actionLabel, cardActions, layoutBoard, type BoardLayout, type LayoutNode } from "./layout";
import { nodeKey, rootKey, type CardAction, type Layout3d, type MindSelection } from "./keys";
import { TextureFactory, cornerRadius, type TexRef } from "./textures";

// WebGL-Szene für die Mindmaps: jede sichtbare Board-Mindmap ist eine Ebene (Glasplatte).
// "flat" legt die Ebenen untereinander (wie im Mockup), "stack" kippt sie zu einem
// 3D-Stapel. Die Szene meldet Hover, Auswahl und Drag an React zurück.

export type { CardAction, Layout3d, MindSelection };

export interface EngineCallbacks {
  onHover(sel: MindSelection | null): void;
  onSelect(sel: MindSelection | null): void;
  onDoubleClick(sel: MindSelection): void;
  /** Klick auf ein Zeichen einer Karte («+», Checkliste oder Zu-/Aufklappen). */
  onCardAction(sel: MindSelection, action: CardAction): void;
  onDragStart(nodeId: number, x: number, y: number): void;
  onDragMove(x: number, y: number): void;
  onDragEnd(x: number, y: number): void;
  onDragCancel(): void;
}

export interface EngineData {
  boards: Board[];
  nodes: MindNode[];
  tasks: Task[];
  /** Zugeklappte Knoten (ihre Unterknoten sind ausgeblendet). */
  collapsed: ReadonlySet<number>;
}

interface CardView {
  mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  node: LayoutNode;
  hover: number;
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
  fadeMaterials: THREE.Material[];
  opacity: number;
  removing: boolean;
  targetPos: THREE.Vector3;
  targetQuat: THREE.Quaternion;
}

interface Glow {
  mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  texKey: string | null;
  key: string | null;
  colors: [string, string, string];
}

const BG = new THREE.Color("#101017");
const HIGHLIGHT_EDGE = "#A78BFA";
const STACK_TILT = 1.0;
const STACK_AZIMUTH = -0.5;
const STACK_ELEVATION = 0.42;
const DRAG_THRESHOLD = 6;
const MAX_SPINE_SEGMENTS = 64;
const SPINE_CORNERS: [number, number][] = [
  [-1, 1],
  [1, 1],
  [-1, -1],
  [1, -1],
];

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
  private gridTargetQuat = new THREE.Quaternion();
  private spine: THREE.LineSegments<THREE.BufferGeometry, THREE.LineBasicMaterial>;
  private highlightEdgeMaterial: LineMaterial;
  private unitPlane = new THREE.PlaneGeometry(1, 1);
  private glows: Record<"highlight" | "selected" | "drop" | "pulse", Glow>;
  private pulseUntil = 0;

  private data: EngineData = { boards: [], nodes: [], tasks: [], collapsed: new Set() };
  private layout: Layout3d = "flat";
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
  private draggingKey: string | null = null;
  private pressed: {
    key: string | null;
    action: CardAction | null;
    x: number;
    y: number;
    pointerId: number;
    dragging: boolean;
  } | null = null;
  private overlayEl: HTMLElement | null = null;
  private camAnim: {
    fromPos: THREE.Vector3;
    toPos: THREE.Vector3;
    fromTarget: THREE.Vector3;
    toTarget: THREE.Vector3;
    t: number;
    duration: number;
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
    this.controls.maxPolarAngle = Math.PI * 0.92;
    this.controls.addEventListener("start", () => {
      this.camAnim = null;
      this.autoFit = false;
    });
    this.applyControlScheme();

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

    const spineGeometry = new THREE.BufferGeometry();
    spineGeometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(MAX_SPINE_SEGMENTS * 6), 3));
    spineGeometry.setDrawRange(0, 0);
    this.spine = new THREE.LineSegments(
      spineGeometry,
      new THREE.LineBasicMaterial({ color: "#4B4B63", transparent: true, opacity: 0, depthWrite: false }),
    );
    this.spine.frustumCulled = false;
    this.scene.add(this.spine);

    this.highlightEdgeMaterial = new LineMaterial({
      color: new THREE.Color(HIGHLIGHT_EDGE).getHex(),
      linewidth: 3,
      transparent: true,
      opacity: 1,
      depthWrite: false,
    });

    const makeGlow = (colors: [string, string, string], opacity = 1): Glow => {
      const mesh = new THREE.Mesh(
        this.unitPlane,
        new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, opacity, side: THREE.DoubleSide }),
      );
      mesh.visible = false;
      mesh.renderOrder = 5;
      return { mesh, texKey: null, key: null, colors };
    };
    this.glows = {
      highlight: makeGlow(["#7C3AED", "#3B2E63", "#A78BFA"]),
      selected: makeGlow(["rgba(124,58,237,0.7)", "#3B2E63", "#DDD6FE"]),
      drop: makeGlow(["#0891B2", "#164E63", "#22D3EE"]),
      pulse: makeGlow(["#7C3AED", "#3B2E63", "#A78BFA"]),
    };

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
    if (boardSetChanged) this.needsFit = true;
    this.sync();
  }

  setLayout(layout: Layout3d) {
    if (layout === this.layout) return;
    this.layout = layout;
    this.applyControlScheme();
    this.computeTargets();
    this.fitView(true);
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
    this.applyEdgeHighlight();
  }

  setDropTarget(key: string | null) {
    if (key === this.dropKey) return;
    this.dropKey = key;
    this.placeGlow(this.glows.drop, key);
  }

  setOverlay(el: HTMLElement | null) {
    this.overlayEl = el;
  }

  /** Was liegt unter einem Bildschirmpunkt? */
  pick(clientX: number, clientY: number): MindSelection | null {
    const card = this.pickCard(clientX, clientY);
    return card ? this.selectionOf(card.node) : null;
  }

  focusNode(nodeId: number) {
    this.focusKey(nodeKey(nodeId));
  }

  focusBoard(boardId: number) {
    this.focusKey(rootKey(boardId));
  }

  fitView(animate = true) {
    const corners: THREE.Vector3[] = [];
    for (const v of this.views.values()) {
      if (v.removing || !v.layout) continue;
      const { width: w, height: h } = v.layout;
      for (const [cx, cy] of [
        [-w / 2, h / 2],
        [w / 2, h / 2],
        [-w / 2, -h / 2],
        [w / 2, -h / 2],
      ]) {
        corners.push(new THREE.Vector3(cx, cy, 0).applyQuaternion(v.targetQuat).add(v.targetPos));
      }
    }
    if (corners.length === 0 || !this.width || !this.height) return;
    this.needsFit = false;
    this.autoFit = true;

    const center = new THREE.Box3().setFromPoints(corners).getCenter(new THREE.Vector3());
    const dir = this.viewDirection();
    const forward = dir.clone().negate();
    const right = new THREE.Vector3().crossVectors(forward, new THREE.Vector3(0, 1, 0)).normalize();
    const up = new THREE.Vector3().crossVectors(right, forward).normalize();
    const tanV = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
    const tanH = tanV * this.camera.aspect;
    let dist = 0;
    for (const p of corners) {
      const d = p.clone().sub(center);
      const z = d.dot(forward);
      dist = Math.max(dist, Math.abs(d.dot(right)) / tanH - z, Math.abs(d.dot(up)) / tanV - z);
    }
    dist = Math.min(this.controls.maxDistance, Math.max(this.controls.minDistance, dist * 1.1 + 60));
    this.animateCamera(center.clone().addScaledVector(dir, dist), center, animate);

    if (this.layout === "stack") {
      const minY = Math.min(...corners.map((c) => c.y));
      this.gridTargetPos.set(center.x, minY - 140, center.z);
      this.gridTargetQuat.setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0));
    } else {
      this.gridTargetPos.set(center.x, center.y, -80);
      this.gridTargetQuat.identity();
    }
  }

  dispose() {
    this.disposed = true;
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
    for (const glow of Object.values(this.glows)) glow.mesh.material.dispose();
    this.controls.dispose();
    this.grid.geometry.dispose();
    this.grid.material.dispose();
    this.spine.geometry.dispose();
    this.spine.material.dispose();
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

    const present = new Set<number>();
    this.data.boards.forEach((board, order) => {
      present.add(board.id);
      let view = this.views.get(board.id);
      if (!view || view.removing) {
        if (view) this.removeView(view);
        view = this.createView(board.id);
      }
      view.order = order;
      const nodes = this.data.nodes.filter((n) => n.boardId === board.id);
      const signature = this.signature(board, nodes, taskByNode, taskCount.get(board.id) ?? 0);
      if (signature !== view.signature) {
        const count = taskCount.get(board.id) ?? 0;
        const layout = layoutBoard(board, nodes, taskByNode, count, this.tex.preferredWidth, this.data.collapsed);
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

  private signature(board: Board, nodes: MindNode[], taskByNode: Map<number, Task>, taskCount: number) {
    const parts = [board.title, board.color, board.letter, String(taskCount)];
    for (const n of nodes) {
      const t = taskByNode.get(n.id);
      // Titel und Checkliste des Tasks bestimmen das Checklisten-Zeichen seiner Unterknoten.
      const checklist = t ? t.checklist.map((c) => `${c.done ? "x" : "o"}${c.text}`).join("\u0001") : "";
      const fold = this.data.collapsed.has(n.id) ? "z" : "";
      parts.push(`${n.id}:${n.parentId}:${n.position}:${fold}:${n.title}:${t ? `${t.status}:${t.title}:${checklist}` : ""}`);
    }
    return parts.join("|");
  }

  private createView(boardId: number): BoardView {
    const group = new THREE.Group();
    const content = new THREE.Group();
    group.add(content);
    this.scene.add(group);
    const edgeMaterial = new LineMaterial({ color: 0xffffff, linewidth: 2, transparent: true, opacity: 0.55, depthWrite: false });
    edgeMaterial.resolution.set(this.width, this.height);
    edgeMaterial.userData.base = 0.55;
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
      fadeMaterials: [],
      opacity: 0,
      removing: false,
      targetPos: new THREE.Vector3(),
      targetQuat: new THREE.Quaternion(),
    };
    this.views.set(boardId, view);
    return view;
  }

  private clearView(view: BoardView, releaseTextures = true) {
    for (const child of [...view.content.children]) {
      if (Object.values(this.glows).some((g) => g.mesh === child)) {
        view.content.remove(child);
        continue;
      }
      view.content.remove(child);
      const obj = child as THREE.Mesh | Line2 | THREE.Points;
      if (obj.geometry && obj.geometry !== this.unitPlane) obj.geometry.dispose();
      const mat = (obj as THREE.Mesh).material as THREE.Material | undefined;
      if (mat && mat !== view.edgeMaterial && mat !== this.highlightEdgeMaterial) mat.dispose();
    }
    if (releaseTextures) for (const key of view.texKeys) this.tex.release(key);
    view.texKeys = [];
    view.cards.clear();
    view.edges.clear();
    view.curves = [];
    view.particles = null;
    view.fadeMaterials = [view.edgeMaterial];
  }

  private disposeView(view: BoardView) {
    this.clearView(view);
    view.edgeMaterial.dispose();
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
      const line = new Line2(geometry, view.edgeMaterial);
      line.renderOrder = 1;
      view.content.add(line);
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
      view.cards.set(n.key, { mesh, node: n, hover: 0, texKey: ref.key, hot: null });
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
    const list = [...this.views.values()].filter((v) => !v.removing && v.layout).sort((a, b) => a.order - b.order);
    if (this.layout === "flat") {
      const gap = 44;
      const total = list.reduce((sum, v) => sum + v.layout!.height, 0) + gap * Math.max(0, list.length - 1);
      let top = total / 2;
      for (const v of list) {
        const h = v.layout!.height;
        v.targetPos.set(0, top - h / 2, 0);
        v.targetQuat.identity();
        top -= h + gap;
      }
    } else {
      const tilt = new THREE.Quaternion().setFromEuler(new THREE.Euler(-STACK_TILT, 0, 0));
      let y = 0;
      list.forEach((v, i) => {
        const h = v.layout!.height;
        if (i > 0) {
          const prev = list[i - 1].layout!.height;
          y -= (prev + h) * 0.5 * Math.cos(STACK_TILT) + 150;
        }
        v.targetPos.set(0, y, 0);
        v.targetQuat.copy(tilt);
      });
      const shift = list.length ? -y / 2 : 0;
      for (const v of list) v.targetPos.y += shift;
    }
    for (const v of list) {
      if (v.opacity === 0 && v.group.position.lengthSq() === 0) {
        // neue Ebene: von leicht unterhalb einblenden
        v.group.position.copy(v.targetPos).add(new THREE.Vector3(0, -60, 0));
        v.group.quaternion.copy(v.targetQuat);
      }
    }
  }

  private viewDirection() {
    if (this.layout === "flat") return new THREE.Vector3(0, 0, 1);
    return new THREE.Vector3(
      Math.sin(STACK_AZIMUTH) * Math.cos(STACK_ELEVATION),
      Math.sin(STACK_ELEVATION),
      Math.cos(STACK_AZIMUTH) * Math.cos(STACK_ELEVATION),
    ).normalize();
  }

  private applyControlScheme() {
    const { MOUSE, TOUCH } = THREE;
    if (this.layout === "flat") {
      this.controls.mouseButtons = { LEFT: MOUSE.PAN, MIDDLE: MOUSE.DOLLY, RIGHT: MOUSE.ROTATE };
      this.controls.touches = { ONE: TOUCH.PAN, TWO: TOUCH.DOLLY_ROTATE };
    } else {
      this.controls.mouseButtons = { LEFT: MOUSE.ROTATE, MIDDLE: MOUSE.DOLLY, RIGHT: MOUSE.PAN };
      this.controls.touches = { ONE: TOUCH.ROTATE, TWO: TOUCH.DOLLY_PAN };
    }
  }

  private animateCamera(pos: THREE.Vector3, target: THREE.Vector3, animate: boolean) {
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
      duration: 0.9,
    };
  }

  private focusKey(key: string) {
    const found = this.findCard(key);
    if (!found) return;
    const { view, card } = found;
    const world = card.mesh.position
      .clone()
      .add(view.content.position)
      .applyQuaternion(view.targetQuat)
      .add(view.targetPos);
    const dir = this.camera.position.clone().sub(this.controls.target).normalize();
    if (this.layout === "flat") dir.set(0, 0, 1);
    this.autoFit = false;
    this.animateCamera(world.clone().addScaledVector(dir, 720), world, true);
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
    const ref = this.tex.glow(w, h, cornerRadius(kind), ...glow.colors);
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

  private refreshGlows() {
    this.placeGlow(this.glows.selected, this.selectedKey);
    this.placeGlow(
      this.glows.highlight,
      this.highlightKey && this.highlightKey !== this.selectedKey ? this.highlightKey : null,
    );
    this.placeGlow(this.glows.drop, this.dropKey);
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

  private applyOpacity(view: BoardView) {
    const dragging = this.draggingKey;
    for (const m of view.fadeMaterials) {
      m.opacity = ((m.userData.base as number | undefined) ?? 1) * view.opacity;
    }
    for (const card of view.cards.values()) {
      const base = (card.mesh.material.userData.base as number | undefined) ?? 1;
      card.mesh.material.opacity = base * view.opacity * (card.node.key === dragging ? 0.35 : 1);
    }
  }

  // --- Picking und Eingabe ------------------------------------------------------------------

  private pickCard(clientX: number, clientY: number): CardView | null {
    return this.pickHit(clientX, clientY)?.card ?? null;
  }

  /** Karte unter dem Punkt und, falls getroffen, das Zeichen darauf. */
  private pickHit(clientX: number, clientY: number): { card: CardView; action: CardAction | null } | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (clientX < rect.left || clientX > rect.right || clientY < rect.top || clientY > rect.bottom) return null;
    const ndc = new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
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
    return { card, action };
  }

  private selectionOf(node: LayoutNode): MindSelection {
    return node.kind === "root"
      ? { kind: "root", boardId: node.boardId }
      : { kind: "node", nodeId: node.nodeId!, boardId: node.boardId };
  }

  private setHover(card: CardView | null, action: CardAction | null = null) {
    const key = card?.node.key ?? null;
    if (key !== this.hoverKey) {
      const previous = this.hoverKey ? this.findCard(this.hoverKey) : null;
      if (previous) this.setCardHot(previous.view, previous.card, null);
      this.hoverKey = key;
      this.applyEdgeHighlight();
      this.callbacks.onHover(card ? this.selectionOf(card.node) : null);
    }
    this.hoverAction = card ? action : null;
    const found = card ? this.findCard(card.node.key) : null;
    if (found) this.setCardHot(found.view, found.card, this.hoverAction);
    const canvas = this.renderer.domElement;
    canvas.style.cursor = action ? "pointer" : card ? (card.node.kind === "root" ? "pointer" : "grab") : "";
    const label = card && action ? actionLabel(card.node, action) : "";
    if (canvas.title !== label) canvas.title = label;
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

  private onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0) return;
    const hit = this.pickHit(e.clientX, e.clientY);
    const card = hit?.card ?? null;
    // Auf einer Karte übernimmt die Szene das Ziehen, nicht die Kamerasteuerung.
    if (card) {
      this.controls.enabled = false;
      this.renderer.domElement.setPointerCapture(e.pointerId);
    }
    this.pressed = {
      key: card?.node.key ?? null,
      action: hit?.action ?? null,
      x: e.clientX,
      y: e.clientY,
      pointerId: e.pointerId,
      dragging: false,
    };
  };

  private onPointerMove = (e: PointerEvent) => {
    const p = this.pressed;
    if (p && p.pointerId === e.pointerId && p.key) {
      const found = this.findCard(p.key);
      const draggable = found && found.card.node.kind !== "root";
      if (!p.dragging && draggable && Math.hypot(e.clientX - p.x, e.clientY - p.y) > DRAG_THRESHOLD) {
        p.dragging = true;
        this.draggingKey = p.key;
        this.setHover(null);
        this.renderer.domElement.style.cursor = "grabbing";
        this.callbacks.onDragStart(found.card.node.nodeId!, e.clientX, e.clientY);
      }
      if (p.dragging) {
        this.callbacks.onDragMove(e.clientX, e.clientY);
        return;
      }
    }
    if (!p) {
      const hit = this.pickHit(e.clientX, e.clientY);
      this.setHover(hit?.card ?? null, hit?.action ?? null);
    }
  };

  private finishPress(e: PointerEvent, cancelled: boolean) {
    const p = this.pressed;
    this.pressed = null;
    this.controls.enabled = true;
    if (!p || p.pointerId !== e.pointerId) return;
    if (p.key && this.renderer.domElement.hasPointerCapture(e.pointerId)) {
      this.renderer.domElement.releasePointerCapture(e.pointerId);
    }
    if (p.dragging) {
      this.draggingKey = null;
      this.renderer.domElement.style.cursor = "";
      if (cancelled) this.callbacks.onDragCancel();
      else this.callbacks.onDragEnd(e.clientX, e.clientY);
      return;
    }
    if (cancelled) return;
    if (Math.hypot(e.clientX - p.x, e.clientY - p.y) <= DRAG_THRESHOLD) {
      const found = p.key ? this.findCard(p.key) : null;
      if (found && p.action) this.callbacks.onCardAction(this.selectionOf(found.card.node), p.action);
      else this.callbacks.onSelect(found ? this.selectionOf(found.card.node) : null);
    }
  }

  private onPointerUp = (e: PointerEvent) => this.finishPress(e, false);
  private onPointerCancel = (e: PointerEvent) => this.finishPress(e, true);
  private onPointerLeave = () => {
    if (!this.pressed) this.setHover(null);
  };

  private onDoubleClick = (e: MouseEvent) => {
    const hit = this.pickHit(e.clientX, e.clientY);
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
    for (const v of this.views.values()) v.edgeMaterial.resolution.set(w, h);
    if (this.needsFit || this.autoFit) this.fitView(false);
  }

  private updateSpine() {
    const list = [...this.views.values()].filter((v) => !v.removing && v.layout).sort((a, b) => a.order - b.order);
    const target = this.layout === "stack" && list.length > 1 ? 0.55 : 0;
    const mat = this.spine.material;
    mat.opacity += (target - mat.opacity) * 0.1;
    this.spine.visible = mat.opacity > 0.01;
    if (!this.spine.visible) return;
    const attr = this.spine.geometry.getAttribute("position") as THREE.BufferAttribute;
    const corner = (v: BoardView, sx: number, sy: number) =>
      new THREE.Vector3((sx * v.layout!.width) / 2, (sy * v.layout!.height) / 2, 0)
        .applyQuaternion(v.group.quaternion)
        .add(v.group.position);
    let segment = 0;
    for (let i = 0; i < list.length - 1 && segment < MAX_SPINE_SEGMENTS; i++) {
      for (const [sx, sy] of SPINE_CORNERS) {
        if (segment >= MAX_SPINE_SEGMENTS) break;
        const a = corner(list[i], sx, sy);
        const b = corner(list[i + 1], sx, sy);
        attr.setXYZ(segment * 2, a.x, a.y, a.z);
        attr.setXYZ(segment * 2 + 1, b.x, b.y, b.z);
        segment++;
      }
    }
    attr.needsUpdate = true;
    this.spine.geometry.setDrawRange(0, segment * 2);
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

  private updateOverlay() {
    const el = this.overlayEl;
    if (!el) return;
    const found = this.selectedKey ? this.findCard(this.selectedKey) : null;
    if (!found || !this.width) {
      el.style.visibility = "hidden";
      return;
    }
    const p = found.card.mesh.localToWorld(new THREE.Vector3(0, 0.5, 0)).project(this.camera);
    const x = ((p.x + 1) / 2) * this.width;
    const y = ((1 - p.y) / 2) * this.height;
    const inside = p.z < 1 && x > -40 && x < this.width + 40 && y > -40 && y < this.height + 40;
    el.style.visibility = inside ? "visible" : "hidden";
    // Die Leiste ist über der Karte zentriert; am Rand seitlich so verschieben, dass sie ganz sichtbar bleibt.
    const inner = el.firstElementChild instanceof HTMLElement ? el.firstElementChild : null;
    const half = inner ? inner.offsetWidth / 2 : 0;
    const margin = 8;
    const cx = half > 0 ? Math.max(half + margin, Math.min(this.width - half - margin, x)) : x;
    el.style.transform = `translate3d(${Math.round(cx)}px, ${Math.round(y)}px, 0)`;
  }

  private tick = (now: number) => {
    this.raf = requestAnimationFrame(this.tick);
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    this.time += dt;
    if (!this.width || !this.height) return;

    const k = 1 - Math.exp(-dt * 7);
    for (const view of [...this.views.values()]) {
      view.group.position.lerp(view.targetPos, k);
      view.group.quaternion.slerp(view.targetQuat, k);
      const targetOpacity = view.removing ? 0 : 1;
      view.opacity += (targetOpacity - view.opacity) * Math.min(1, k * 1.4);
      if (view.removing && view.opacity < 0.02) {
        this.removeView(view);
        continue;
      }
      this.applyOpacity(view);
      for (const card of view.cards.values()) {
        const active = card.node.key === this.hoverKey && !this.draggingKey ? 1 : 0;
        card.hover += (active - card.hover) * Math.min(1, k * 1.6);
        const s = 1 + 0.045 * card.hover;
        card.mesh.scale.set(card.node.w * s, card.node.h * s, 1);
      }
      this.updateParticles(view);
    }

    this.grid.position.lerp(this.gridTargetPos, k * 0.8);
    this.grid.quaternion.slerp(this.gridTargetQuat, k * 0.8);
    this.updateSpine();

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
    this.updateOverlay();
    this.renderer.render(this.scene, this.camera);
    this.hasRendered = true;
  };
}
