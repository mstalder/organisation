// Gummiband beim Verbinden: ein gebogener Pfeil von einer Karte zum Mauszeiger bzw. zur Karte darunter.
// Alle Angaben in Pixeln der Bühne (y nach unten).

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

type Point = [x: number, y: number];
type Curve = [Point, Point, Point, Point];

/** Rechts, links, unten, oben: An der Mitte dieser Seiten verlässt bzw. erreicht der Pfeil eine Karte. */
const SIDES: Point[] = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];

function curveBetween(from: Box, to: Box, [ax, ay]: Point, [bx, by]: Point, gap: number): Curve {
  const p: Point = [from.x + (from.w / 2) * (1 + ax), from.y + (from.h / 2) * (1 + ay)];
  const q: Point = [to.x + (to.w / 2) * (1 + bx) + bx * gap, to.y + (to.h / 2) * (1 + by) + by * gap];
  const reach = Math.min(190, Math.max(30, Math.hypot(q[0] - p[0], q[1] - p[1]) * 0.42));
  return [p, [p[0] + ax * reach, p[1] + ay * reach], [q[0] + bx * reach, q[1] + by * reach], q];
}

function pointAt([a, b, c, d]: Curve, t: number): Point {
  const u = 1 - t;
  const [k0, k1, k2, k3] = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
  return [k0 * a[0] + k1 * b[0] + k2 * c[0] + k3 * d[0], k0 * a[1] + k1 * b[1] + k2 * c[1] + k3 * d[1]];
}

function lengthOf(curve: Curve) {
  let length = 0;
  let previous = curve[0];
  for (let i = 1; i <= 24; i++) {
    const point = pointAt(curve, i / 24);
    length += Math.hypot(point[0] - previous[0], point[1] - previous[1]);
    previous = point;
  }
  return length;
}

const format = (x: number, y: number) => `${x.toFixed(1)} ${y.toFixed(1)}`;

/** SVG-Pfade für Linie und Spitze, über die Seiten mit dem kürzesten Weg. to: die Zielkarte oder der Zeiger (ohne Grösse). */
export function bandPaths(from: Box, to: Box): { line: string; tip: string } {
  const gap = to.w > 0 ? 8 : 0;
  const curves = SIDES.flatMap((a) => SIDES.map((b) => curveBetween(from, to, a, b, gap)));
  const lengths = curves.map(lengthOf);
  const best = curves[lengths.indexOf(Math.min(...lengths))];

  const [x, y] = best[3];
  const [nearX, nearY] = pointAt(best, 0.93);
  const angle = Math.atan2(y - nearY, x - nearX);
  const back = (distance: number, turn: number) =>
    format(x - Math.cos(angle + turn) * distance, y - Math.sin(angle + turn) * distance);
  return {
    line: `M${format(...best[0])}C${best.slice(1).map((p) => format(...p)).join(" ")}`,
    tip: `M${format(x, y)}L${back(11, 0.46)}L${back(7.7, 0)}L${back(11, -0.46)}Z`,
  };
}
