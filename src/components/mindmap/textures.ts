import * as THREE from "three";
import { STATUS_META, type Board, type Task } from "@/lib/types";
import type { Progress } from "@/lib/progress";
import type { CardAction } from "./keys";
import { ACTION_SIZE, MARK_X, actionsWidth, cardActions, lineHeight, type LayoutNode, type NodeKind } from "./layout";

// Erzeugt die Canvas-Texturen für Karten, Ebenen und Leuchteffekte. Texturen werden
// über einen Schlüssel geteilt und per Referenzzählung freigegeben.

export interface TexRef {
  key: string;
  texture: THREE.CanvasTexture;
}

const MAX_TEXTURE = 4096;

/** Symbole im 24er-Raster wie in Icons.tsx. */
const CHAIN_ICON = "M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7";
const JUMP_ICON = "M7.5 16.5L17 7M9 7h8v8";

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

/** Zeichnet ein Symbol mit (x, y) als Mitte in der Strichfarbe von ctx. */
function drawIcon(ctx: CanvasRenderingContext2D, path: string, x: number, y: number, size: number) {
  ctx.save();
  ctx.translate(x - size / 2, y - size / 2);
  ctx.scale(size / 24, size / 24);
  ctx.lineWidth = 2.4;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.stroke(new Path2D(path));
  ctx.restore();
}

function hexToRgba(hex: string, alpha: number) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

export function cornerRadius(kind: NodeKind) {
  return kind === "root" ? 12 : 9;
}

/** Breite eines Zeichens vor dem Titel. */
const MARK_W = 20;

/** Zeichen vor dem Titel: bei einem Knoten-Task das Kästchen, sonst der Haken; dazu der Halbkreis für «teilweise». */
function marksOf({ todo, progress }: LayoutNode): ("todo" | Progress["state"])[] {
  if (!todo) return progress ? [progress.state] : [];
  return progress?.state === "partial" ? ["todo", "partial"] : ["todo"];
}
const markSpace = (n: LayoutNode) => marksOf(n).length * MARK_W;

const DONE = "#34D399";
const DONE_BG = "#12241F";
const DONE_TEXT = "#A1A1B5";

/** Beschriftung der Pille: Kam nach dem Erledigen etwas dazu, ist «Erledigt» nicht mehr die ganze Wahrheit. */
function statusLabel(n: LayoutNode, task: Task) {
  return task.status === "erledigt" && n.progress?.state === "partial" ? "Teilweise" : STATUS_META[task.status].label;
}

/** Grüner Kreis mit Haken (erledigt) bzw. halb gefüllter Kreis (teilweise), (x, y) ist die Mitte. */
function drawMark(ctx: CanvasRenderingContext2D, state: Progress["state"], x: number, y: number) {
  ctx.save();
  ctx.fillStyle = ctx.strokeStyle = DONE;
  ctx.beginPath();
  if (state === "done") {
    ctx.arc(x, y, 7, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#0F0F14";
    ctx.lineWidth = 1.8;
    ctx.lineCap = ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.moveTo(x - 3, y + 0.2);
    ctx.lineTo(x - 0.8, y + 2.5);
    ctx.lineTo(x + 3.2, y - 2.3);
    ctx.stroke();
  } else {
    ctx.arc(x, y, 6.2, 0, Math.PI * 2);
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x, y, 6.2, Math.PI / 2, -Math.PI / 2);
    ctx.fill();
  }
  ctx.restore();
}

/** Kästchen eines Knoten-Tasks zum Abhaken, (x, y) ist die Mitte. */
function drawTodo(ctx: CanvasRenderingContext2D, done: boolean, hot: boolean, x: number, y: number) {
  ctx.save();
  roundRect(ctx, x - 7, y - 7, 14, 14, 4);
  ctx.lineWidth = 1.6;
  ctx.strokeStyle = hot ? "#A78BFA" : done ? DONE : "#A1A1B5";
  ctx.fillStyle = done ? DONE : hot ? "#2A2140" : "#15151D";
  ctx.fill();
  ctx.stroke();
  if (done || hot) {
    ctx.strokeStyle = done ? "#0F0F14" : "#A78BFA";
    ctx.lineWidth = 1.9;
    ctx.lineCap = ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.moveTo(x - 3.4, y + 0.2);
    ctx.lineTo(x - 1, y + 2.7);
    ctx.lineTo(x + 3.5, y - 2.5);
    ctx.stroke();
  }
  ctx.restore();
}

/** Auf Spiegeln steht vor dem Titel die Kette. */
const MIRROR_TEXT_X = 30;

export class TextureFactory {
  private cache = new Map<string, THREE.CanvasTexture>();
  private refs = new Map<string, number>();
  private measureCtx: CanvasRenderingContext2D;
  readonly scale: number;
  family: string;

  constructor(private anisotropy: number) {
    this.family = getComputedStyle(document.body).fontFamily || "system-ui, sans-serif";
    this.scale = Math.min(4, Math.max(2, Math.round(window.devicePixelRatio * 1.5)));
    this.measureCtx = document.createElement("canvas").getContext("2d")!;
  }

  refreshFont() {
    this.family = getComputedStyle(document.body).fontFamily || this.family;
  }

  font(weight: number, size: number) {
    return `${weight} ${size}px ${this.family}`;
  }

  measure(text: string, weight: number, size: number) {
    this.measureCtx.font = this.font(weight, size);
    return this.measureCtx.measureText(text).width;
  }

  preferredWidth = (n: LayoutNode) => {
    if (n.kind === "mirror") return this.measure(n.title, 500, 12) + 42 + markSpace(n) + actionsWidth(n);
    const actions = actionsWidth(n) + 6 + markSpace(n);
    if (n.kind === "branch") return this.measure(n.title, 600, 13) + 26 + (n.task ? 14 : 0) + actions;
    if (n.kind === "leaf") {
      return this.measure(n.title, 600, 12) + 22 + (n.task ? this.pillWidth(n, n.task) + 6 : 0) + actions;
    }
    return 136;
  };

  private pillWidth(n: LayoutNode, task: Task) {
    return this.measure(statusLabel(n, task), 500, 11) + 23;
  }

  /** Schrift des Kartentitels je Kartenart. */
  private titleFont(kind: NodeKind): [weight: number, size: number] {
    if (kind === "root") return [700, 13];
    if (kind === "mirror") return [500, 12];
    return kind === "branch" ? [600, 13] : [600, 12];
  }

  /** Platz für den Titel bei der Kartenbreite n.w – dieselben Masse wie beim Zeichnen in drawCard. */
  private titleWidth(n: LayoutNode) {
    if (n.kind === "root") return n.w - 16;
    const actionsLeft = n.w - actionsWidth(n) - markSpace(n);
    if (n.kind === "mirror") return actionsLeft - 6 - MIRROR_TEXT_X;
    if (n.kind === "branch") return actionsLeft - 6 - (n.task ? 14 : 0) - 10;
    return actionsLeft - 6 - (n.task ? this.pillWidth(n, n.task) + 6 : 0) - 10;
  }

  /** Titel einer Karte, auf die Kartenbreite umgebrochen: Es bleibt immer der ganze Text sichtbar. */
  titleLines(n: LayoutNode) {
    const [weight, size] = this.titleFont(n.kind);
    return this.wrap(n.title, this.titleWidth(n), weight, size);
  }

  lineCount = (n: LayoutNode) => this.titleLines(n).length;

  /** Zerlegt ein Wort, das allein breiter ist als die Zeile (z. B. ein Link), in Stücke, die passen. */
  private breakWord(word: string, max: number, weight: number, size: number) {
    if (this.measure(word, weight, size) <= max) return [word];
    const parts: string[] = [];
    let rest = Array.from(word);
    while (rest.length > 0) {
      let lo = 1;
      let hi = rest.length;
      while (lo < hi) {
        const mid = Math.ceil((lo + hi) / 2);
        if (this.measure(rest.slice(0, mid).join(""), weight, size) <= max) lo = mid;
        else hi = mid - 1;
      }
      parts.push(rest.slice(0, lo).join(""));
      rest = rest.slice(lo);
    }
    return parts;
  }

  private ellipsize(text: string, max: number, weight: number, size: number) {
    if (this.measure(text, weight, size) <= max) return text;
    let lo = 0;
    let hi = text.length;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (this.measure(text.slice(0, mid) + "…", weight, size) <= max) lo = mid;
      else hi = mid - 1;
    }
    return text.slice(0, lo).trimEnd() + "…";
  }

  private wrap(text: string, max: number, weight: number, size: number, maxLines = Infinity) {
    const words = text
      .split(/\s+/)
      .filter(Boolean)
      .flatMap((word) => this.breakWord(word, max, weight, size));
    const lines: string[] = [];
    let line = "";
    for (const word of words) {
      const candidate = line ? `${line} ${word}` : word;
      if (this.measure(candidate, weight, size) <= max || !line) line = candidate;
      else {
        lines.push(line);
        line = word;
      }
    }
    if (line) lines.push(line);
    if (lines.length <= maxLines) return lines.map((l) => this.ellipsize(l, max, weight, size));
    const kept = lines.slice(0, maxLines);
    kept[maxLines - 1] = this.ellipsize(lines.slice(maxLines - 1).join(" "), max, weight, size);
    return kept;
  }

  private canvas(w: number, h: number, scale = this.scale): [HTMLCanvasElement, CanvasRenderingContext2D, number] {
    const s = Math.min(scale, MAX_TEXTURE / Math.max(w, h));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.ceil(w * s));
    canvas.height = Math.max(1, Math.ceil(h * s));
    const ctx = canvas.getContext("2d")!;
    ctx.scale(canvas.width / w, canvas.height / h);
    return [canvas, ctx, s];
  }

  private acquire(key: string, draw: () => HTMLCanvasElement): TexRef {
    let texture = this.cache.get(key);
    if (!texture) {
      texture = new THREE.CanvasTexture(draw());
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.anisotropy = this.anisotropy;
      texture.minFilter = THREE.LinearMipmapLinearFilter;
      texture.magFilter = THREE.LinearFilter;
      texture.generateMipmaps = true;
      this.cache.set(key, texture);
    }
    this.refs.set(key, (this.refs.get(key) ?? 0) + 1);
    return { key, texture };
  }

  release(key: string) {
    const count = (this.refs.get(key) ?? 0) - 1;
    if (count > 0) {
      this.refs.set(key, count);
      return;
    }
    this.refs.delete(key);
    this.cache.get(key)?.dispose();
    this.cache.delete(key);
  }

  disposeAll() {
    for (const texture of this.cache.values()) texture.dispose();
    this.cache.clear();
    this.refs.clear();
  }

  // --- Karten -----------------------------------------------------------------------

  /** hot: Zeichen unter dem Mauszeiger, wird hervorgehoben. */
  card(n: LayoutNode, board: Board, hot: CardAction | null = null): TexRef {
    const status = n.task?.status ?? "-";
    const fold = n.childCount === 0 ? "-" : n.folded ? `f${n.hiddenCount}` : "o";
    const key = `card|${n.kind}|${n.w}x${n.h}|${board.color}|${status}|${n.todo ?? "-"}|${n.progress?.state ?? "-"}|${n.check ?? "-"}|${n.mirrorCount}|${fold}|${hot ?? "-"}|${n.title}|${this.family}`;
    return this.acquire(key, () => this.drawCard(n, board, hot));
  }

  private drawCard(n: LayoutNode, board: Board, hot: CardAction | null) {
    const { w, h } = n;
    const [canvas, ctx] = this.canvas(w, h);
    ctx.textBaseline = "middle";
    const done = n.progress?.state === "done";
    /** Eine Zeile des Titels, auf erledigten Karten durchgestrichen. */
    const writeLine = (line: string, x: number, y: number) => {
      ctx.fillText(line, x, y + 0.5);
      if (!done) return;
      const width = ctx.measureText(line).width;
      ctx.fillRect(ctx.textAlign === "center" ? x - width / 2 : x, y, width, 1);
    };

    if (n.kind === "root") {
      roundRect(ctx, 0, 0, w, h, 12);
      ctx.fillStyle = board.color;
      ctx.fill();
      ctx.fillStyle = "#0F0F14";
      ctx.font = this.font(700, 13);
      ctx.textAlign = "center";
      const lines = this.titleLines(n);
      const lh = lineHeight(n.kind);
      const start = h / 2 - ((lines.length - 1) * lh) / 2;
      lines.forEach((line, i) => ctx.fillText(line, w / 2, start + i * lh + 0.5));
      return canvas;
    }

    // Spiegel: dunkler und gestrichelt, damit er nicht mit dem Original verwechselt wird.
    if (n.kind === "mirror") {
      roundRect(ctx, 1, 1, w - 2, h - 2, 9);
      ctx.fillStyle = "#15151D";
      ctx.fill();
      ctx.lineWidth = 1.25;
      ctx.strokeStyle = "#5F5F78";
      ctx.setLineDash([5, 4]);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.strokeStyle = "#A1A1B5";
      drawIcon(ctx, CHAIN_ICON, 17, h / 2, 12);
      if (n.progress) drawMark(ctx, n.progress.state, MIRROR_TEXT_X + 6, h / 2);
      ctx.fillStyle = done ? "#8A8AA0" : "#B9B9C9";
      ctx.font = this.font(...this.titleFont(n.kind));
      ctx.textAlign = "left";
      const lines = this.titleLines(n);
      const lh = lineHeight(n.kind);
      const start = h / 2 - ((lines.length - 1) * lh) / 2;
      lines.forEach((line, i) => writeLine(line, MIRROR_TEXT_X + markSpace(n), start + i * lh));
      this.drawActions(ctx, n, hot);
      return canvas;
    }

    const spots = cardActions(n);
    const actionsLeft = spots.length > 0 ? spots[0].x : w;

    const drawMarks = () =>
      marksOf(n).forEach((mark, i) => {
        const x = MARK_X + i * MARK_W;
        if (mark === "todo") drawTodo(ctx, n.todo === "done", hot === "todo", x, h / 2);
        else drawMark(ctx, mark, x, h / 2);
      });

    if (n.kind === "branch") {
      roundRect(ctx, 1, 1, w - 2, h - 2, 9);
      ctx.fillStyle = done ? DONE_BG : "#1C1C26";
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = done ? DONE : board.color;
      ctx.stroke();
      drawMarks();
      const dotSpace = n.task ? 14 : 0;
      const textRight = actionsLeft - 6 - dotSpace;
      const textLeft = 10 + markSpace(n);
      ctx.fillStyle = done ? DONE_TEXT : "#ECECF1";
      ctx.font = this.font(600, 13);
      ctx.textAlign = "center";
      const lines = this.titleLines(n);
      const lh = lineHeight(n.kind);
      const start = h / 2 - ((lines.length - 1) * lh) / 2;
      lines.forEach((line, i) => writeLine(line, (textLeft + textRight) / 2, start + i * lh));
      if (n.task) {
        ctx.beginPath();
        ctx.arc(actionsLeft - 12, h / 2, 3.5, 0, Math.PI * 2);
        ctx.fillStyle = STATUS_META[n.task.status].color;
        ctx.fill();
      }
      this.drawActions(ctx, n, hot);
      return canvas;
    }

    roundRect(ctx, 0.5, 0.5, w - 1, h - 1, 9);
    ctx.fillStyle = done ? DONE_BG : "#1C1C26";
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = done ? hexToRgba(DONE, 0.55) : n.progress ? hexToRgba(DONE, 0.3) : "#2A2A38";
    ctx.stroke();
    drawMarks();

    if (n.task) {
      const meta = STATUS_META[n.task.status];
      const label = statusLabel(n, n.task);
      ctx.font = this.font(500, 11);
      const labelW = ctx.measureText(label).width;
      const pw = labelW + 23;
      const ph = 20;
      const px = actionsLeft - 6 - pw;
      roundRect(ctx, px, (h - ph) / 2, pw, ph, 5);
      ctx.fillStyle = "#2A2140";
      ctx.fill();
      ctx.beginPath();
      ctx.arc(px + 9.5, h / 2, 3.5, 0, Math.PI * 2);
      ctx.fillStyle = meta.color;
      ctx.fill();
      ctx.fillStyle = "#C4B5FD";
      ctx.textAlign = "left";
      ctx.fillText(label, px + 17, h / 2 + 0.5);
    }

    ctx.font = this.font(600, 12);
    ctx.textAlign = "left";
    ctx.fillStyle = done ? DONE_TEXT : "#ECECF1";
    const lines = this.titleLines(n);
    const lh = lineHeight(n.kind);
    const start = h / 2 - ((lines.length - 1) * lh) / 2;
    lines.forEach((line, i) => writeLine(line, 10 + markSpace(n), start + i * lh));
    this.drawActions(ctx, n, hot);
    return canvas;
  }

  /** Kette, Checklisten-Zeichen, «+» (Unterknoten) und Zu-/Aufklappen rechts auf der Karte, auf Spiegeln «↗» zum Original. */
  private drawActions(ctx: CanvasRenderingContext2D, n: LayoutNode, hot: CardAction | null) {
    const r = ACTION_SIZE / 2;
    for (const spot of cardActions(n)) {
      const cx = spot.x + spot.w / 2;
      const cy = spot.y + r;
      const isHot = spot.action === hot;

      // Kette mit der Anzahl Spiegel bzw. Pfeil zum Original: ohne Fläche, solange die Maus nicht darüber ist.
      if (spot.action === "mirrors" || spot.action === "origin") {
        if (isHot) {
          roundRect(ctx, spot.x, spot.y, spot.w, ACTION_SIZE, r);
          ctx.fillStyle = "#7C3AED";
          ctx.fill();
        }
        ctx.strokeStyle = ctx.fillStyle = isHot ? "#FFFFFF" : "#A1A1B5";
        if (spot.action === "origin") {
          drawIcon(ctx, JUMP_ICON, cx, cy, 12);
          continue;
        }
        drawIcon(ctx, CHAIN_ICON, spot.x + 11, cy, 12);
        ctx.font = this.font(700, 11);
        ctx.textAlign = "left";
        ctx.fillText(String(n.mirrorCount), spot.x + 20, cy + 0.5);
        continue;
      }

      // Zugeklappt: violette Pille mit der Zahl der verborgenen Knoten, auf Spiegeln grau.
      if (spot.action === "fold" && n.folded) {
        const quiet = n.kind === "mirror" && !isHot;
        roundRect(ctx, spot.x, spot.y, spot.w, ACTION_SIZE, r);
        ctx.fillStyle = quiet ? "#272735" : isHot ? "#8B5CF6" : "#7C3AED";
        ctx.fill();
        ctx.fillStyle = quiet ? "#B9B9C9" : "#FFFFFF";
        ctx.font = this.font(700, 11);
        ctx.textAlign = "center";
        ctx.fillText(String(n.hiddenCount), cx, cy + 0.5);
        continue;
      }

      let bg = "#272735";
      let fg = "#A1A1B5";
      if (spot.action === "check" && n.check === "open") {
        bg = "#2A2140";
        fg = "#C4B5FD";
      } else if (spot.action === "check" && n.check === "done") {
        bg = "#10291F";
        fg = "#34D399";
      }
      if (isHot) {
        bg = "#7C3AED";
        fg = "#FFFFFF";
      }
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fillStyle = bg;
      ctx.fill();
      ctx.strokeStyle = fg;
      ctx.fillStyle = fg;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";

      if (spot.action === "add") {
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.moveTo(cx - 4.5, cy);
        ctx.lineTo(cx + 4.5, cy);
        ctx.moveTo(cx, cy - 4.5);
        ctx.lineTo(cx, cy + 4.5);
        ctx.stroke();
        continue;
      }

      if (spot.action === "fold") {
        // Aufgeklappt: «‹» – die Unterknoten rechts lassen sich zur Karte hin zuklappen.
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.moveTo(cx + 1.8, cy - 4.2);
        ctx.lineTo(cx - 2.4, cy);
        ctx.lineTo(cx + 1.8, cy + 4.2);
        ctx.stroke();
        continue;
      }

      // Checkliste: Kästchen mit «+» (eintragen), leer (offen) oder gefüllt mit Haken (erledigt).
      ctx.lineWidth = 1.5;
      roundRect(ctx, cx - 5, cy - 5, 10, 10, 2.5);
      if (n.check === "done") {
        ctx.fill();
        ctx.strokeStyle = bg;
        ctx.lineWidth = 1.7;
        ctx.beginPath();
        ctx.moveTo(cx - 2.8, cy + 0.1);
        ctx.lineTo(cx - 0.7, cy + 2.3);
        ctx.lineTo(cx + 2.9, cy - 2.1);
        ctx.stroke();
      } else {
        ctx.stroke();
        if (n.check === "add") {
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.moveTo(cx - 2.5, cy);
          ctx.lineTo(cx + 2.5, cy);
          ctx.moveTo(cx, cy - 2.5);
          ctx.lineTo(cx, cy + 2.5);
          ctx.stroke();
        }
      }
    }
  }

  // --- Ebene (Platte) ------------------------------------------------------------------

  plate(board: Board, w: number, h: number, taskCount: number, empty: boolean): TexRef {
    const key = `plate|${board.id}|${board.color}|${board.letter}|${board.title}|${w}x${h}|${taskCount}|${empty}|${this.family}`;
    return this.acquire(key, () => {
      const [canvas, ctx] = this.canvas(w, h, 2);
      roundRect(ctx, 0.5, 0.5, w - 1, h - 1, 14);
      ctx.fillStyle = hexToRgba(board.color, 0.06);
      ctx.fill();
      ctx.setLineDash([5, 4]);
      ctx.lineWidth = 1;
      ctx.strokeStyle = hexToRgba(board.color, 0.55);
      ctx.stroke();
      ctx.setLineDash([]);

      // Kürzel (bis 8 Zeichen): ein Zeichen im Quadrat, längere Kürzel in einem breiteren Feld.
      const badgeW = Math.max(16, Math.ceil(this.measure(board.letter, 700, 9)) + 6);
      roundRect(ctx, 12, 12, badgeW, 16, 4);
      ctx.fillStyle = board.color;
      ctx.fill();
      ctx.fillStyle = "#0F0F14";
      ctx.font = this.font(700, 9);
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(board.letter, 12 + badgeW / 2, 20.5);

      const titleX = 12 + badgeW + 8;
      ctx.textAlign = "left";
      ctx.font = this.font(600, 12);
      ctx.fillStyle = "#C9C9D6";
      const title = this.ellipsize(board.title, w - titleX - 104, 600, 12);
      ctx.fillText(title, titleX, 20.5);
      const tw = ctx.measureText(title).width;
      ctx.font = this.font(500, 12);
      ctx.fillStyle = "#8A8AA0";
      ctx.fillText(`· ${taskCount} ${taskCount === 1 ? "Task" : "Tasks"}`, titleX + tw + 6, 20.5);

      if (empty) {
        ctx.font = this.font(500, 12);
        ctx.fillStyle = "#8A8AA0";
        const lines = this.wrap("Noch keine Mindmap. Klicke auf das Board und füge den ersten Knoten hinzu.", 200, 500, 12, 3);
        lines.forEach((line, i) => ctx.fillText(line, 14 + 136 + 26, 60 + i * 17));
      }
      return canvas;
    });
  }

  // --- Leuchtrahmen (Hervorhebung, Auswahl, Ablageziel) -------------------------------------

  static readonly GLOW_PAD = 30;

  glow(w: number, h: number, radius: number, glow: string, ring: string, border: string): TexRef {
    const key = `glow|${w}x${h}|${radius}|${glow}|${ring}|${border}`;
    return this.acquire(key, () => {
      const pad = TextureFactory.GLOW_PAD;
      const [canvas, ctx, s] = this.canvas(w + pad * 2, h + pad * 2, 2);
      ctx.save();
      ctx.shadowColor = glow;
      ctx.shadowBlur = 24 * s;
      ctx.fillStyle = glow;
      roundRect(ctx, pad - 4, pad - 4, w + 8, h + 8, radius + 4);
      ctx.fill();
      ctx.restore();
      ctx.globalCompositeOperation = "destination-out";
      roundRect(ctx, pad, pad, w, h, radius);
      ctx.fill();
      ctx.globalCompositeOperation = "source-over";
      ctx.lineWidth = 4;
      ctx.strokeStyle = ring;
      roundRect(ctx, pad - 2, pad - 2, w + 4, h + 4, radius + 2);
      ctx.stroke();
      ctx.lineWidth = 2;
      ctx.strokeStyle = border;
      roundRect(ctx, pad + 1, pad + 1, w - 2, h - 2, Math.max(1, radius - 1));
      ctx.stroke();
      return canvas;
    });
  }

  /** Feiner Rahmen mit etwas Abstand zur Karte: So gehören ein Original und seine Spiegel sichtbar zusammen. */
  ring(w: number, h: number, radius: number): TexRef {
    return this.acquire(`ring|${w}x${h}|${radius}`, () => {
      const pad = TextureFactory.GLOW_PAD;
      const [canvas, ctx] = this.canvas(w + pad * 2, h + pad * 2, 2);
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = "#ECECF1";
      roundRect(ctx, pad - 5, pad - 5, w + 10, h + 10, radius + 4);
      ctx.stroke();
      return canvas;
    });
  }

  dot(): TexRef {
    return this.acquire("dot", () => {
      const [canvas, ctx] = this.canvas(32, 32, 2);
      const g = ctx.createRadialGradient(16, 16, 0, 16, 16, 16);
      g.addColorStop(0, "rgba(255,255,255,1)");
      g.addColorStop(0.35, "rgba(255,255,255,0.55)");
      g.addColorStop(1, "rgba(255,255,255,0)");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 32, 32);
      return canvas;
    });
  }
}
