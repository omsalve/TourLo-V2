// Unit inventory for the demo tower: geometry, floor plans and illustrative sales data.
// Everything is generated from the tower's real dimensions (Blender: slab 22 x 30 m, glass 19 x 27 m r3.5,
// podium 10.5 m, 24 floors at 3.4 m), so the units sit exactly inside the model.
// Coordinates are hero-local (three.js): x = depth (front faces -x, the sea), z = width, y = up.
// The data is illustrative: it demonstrates TourLo's unit search, it is not a real launch.

export type Status = "available" | "reserved" | "sold";
export type Facing = "N" | "E" | "S" | "W";
export type UnitType = "A" | "B" | "P";
export type P2 = [number, number];
export type Room = { name: string; rect: [number, number, number, number] }; // x0, x1, z0, z1 (hero-local)

export type Unit = {
  id: string;        // "1203"
  index: number;     // position in INVENTORY.units
  floor: number;     // 1..24 (L01 = first floor above the podium)
  type: UnitType;
  side: 1 | -1;      // +z (south) or -z (north) half of the plate
  areaSqft: number;
  priceCr: number;   // ₹ crore
  beds: number;
  baths: number;
  facing: Facing[];
  status: Status;
  y0: number; y1: number;   // volume bottom/top (m)
  outline: P2[];            // floor outline, hero-local
  centroid: P2;
  rooms: Room[];
};

export const TOWER = {
  cx: 4, cz: 0,             // tower centre in hero-local coords
  podium: 10.5, floorH: 3.4, floors: 24,
  hx: 9.2, hz: 13.2, r: 3.2, // unit envelope: the glass line (9.5 x 13.5 r3.5) less 0.3 m
  split: 1.5,               // front/rear party wall, from the tower centre
  core: { x: 3.15, z: 4.15 }, // lift/stair core half-size incl. walls
  gap: 0.15,                // half of the gap drawn between neighbouring units
};

const SQFT = 10.7639;

/** Rounded rectangle outline, CCW in (x, z), 8 segments per corner. */
function roundedRect(hx: number, hz: number, r: number, seg = 8): P2[] {
  const pts: P2[] = [];
  const corners: [number, number, number][] = [[hx - r, hz - r, 0], [-hx + r, hz - r, 90], [-hx + r, -hz + r, 180], [hx - r, -hz + r, 270]];
  for (const [cx, cz, a0] of corners) {
    for (let i = 0; i <= seg; i++) {
      const a = ((a0 + (90 * i) / seg) * Math.PI) / 180;
      pts.push([cx + r * Math.cos(a), cz + r * Math.sin(a)]);
    }
  }
  return pts;
}

/** Sutherland–Hodgman clip of a polygon to an axis-aligned rectangle. */
function clipRect(poly: P2[], x0: number, x1: number, z0: number, z1: number): P2[] {
  const edges: [(p: P2) => boolean, (a: P2, b: P2) => P2][] = [
    [(p) => p[0] >= x0, (a, b) => [x0, a[1] + ((b[1] - a[1]) * (x0 - a[0])) / (b[0] - a[0])]],
    [(p) => p[0] <= x1, (a, b) => [x1, a[1] + ((b[1] - a[1]) * (x1 - a[0])) / (b[0] - a[0])]],
    [(p) => p[1] >= z0, (a, b) => [a[0] + ((b[0] - a[0]) * (z0 - a[1])) / (b[1] - a[1]), z0]],
    [(p) => p[1] <= z1, (a, b) => [a[0] + ((b[0] - a[0]) * (z1 - a[1])) / (b[1] - a[1]), z1]],
  ];
  let out = poly;
  for (const [inside, cut] of edges) {
    const src = out; out = [];
    for (let i = 0; i < src.length; i++) {
      const a = src[(i + src.length - 1) % src.length], b = src[i];
      if (inside(b)) { if (!inside(a)) out.push(cut(a, b)); out.push(b); }
      else if (inside(a)) out.push(cut(a, b));
    }
  }
  // drop near-duplicate points
  return out.filter((p, i) => { const q = out[(i + out.length - 1) % out.length]; return Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-4; });
}

/** Cuts the core notch out of the corner vertex c of a convex outline. */
function notch(poly: P2[], c: P2, far: P2): P2[] {
  const i = poly.findIndex((p) => Math.abs(p[0] - c[0]) < 1e-3 && Math.abs(p[1] - c[1]) < 1e-3);
  if (i < 0) return poly;
  const p = poly[(i + poly.length - 1) % poly.length];
  const horizontal = Math.abs(p[1] - c[1]) < 1e-3; // edge p->c runs along x
  const ins: P2[] = horizontal ? [[far[0], c[1]], [far[0], far[1]], [c[0], far[1]]] : [[c[0], far[1]], [far[0], far[1]], [far[0], c[1]]];
  return [...poly.slice(0, i), ...ins, ...poly.slice(i + 1)];
}

function area(poly: P2[]) {
  let a = 0;
  for (let i = 0; i < poly.length; i++) { const p = poly[i], q = poly[(i + 1) % poly.length]; a += p[0] * q[1] - q[0] * p[1]; }
  return Math.abs(a) / 2;
}
function centroidOf(poly: P2[]): P2 {
  let x = 0, z = 0;
  for (const p of poly) { x += p[0]; z += p[1]; }
  return [x / poly.length, z / poly.length];
}

/** Unit outline in tower-relative coords for the +z half; mirrored for -z. */
function outlineFor(type: UnitType, side: 1 | -1): P2[] {
  const { hx, hz, r, split, core, gap } = TOWER;
  const env = roundedRect(hx, hz, r);
  const [x0, x1] = type === "A" ? [-hx - 1, split - gap] : [split + gap, hx + 1];
  let poly = clipRect(env, x0, x1, gap, hz + 1);
  if (type === "A") poly = notch(poly, [split - gap, gap], [-core.x, core.z]);
  else if (type === "B") poly = notch(poly, [split + gap, gap], [core.x, core.z]);
  return poly.map(([x, z]) => [x, z * side] as P2);
}

/** Penthouse outline: half plate minus the core, built explicitly (clean, symmetric). */
function penthouseOutline(side: 1 | -1): P2[] {
  const { hx, hz, r, core, gap } = TOWER;
  const half = clipRect(roundedRect(hx, hz, r), -hx - 1, hx + 1, gap, hz + 1);
  // half runs along z = gap from x = +hx to x = -hx: replace that edge with the core notch
  const iR = half.findIndex((p) => Math.abs(p[1] - gap) < 1e-3 && p[0] > 0);
  const iL = half.findIndex((p) => Math.abs(p[1] - gap) < 1e-3 && p[0] < 0);
  const pts = half.slice();
  const notchPts: P2[] = [[-core.x, gap], [-core.x, core.z], [core.x, core.z], [core.x, gap]];
  // splice the notch into the base edge, keeping the outline's winding
  const last = pts.length - 1, rev = notchPts.slice().reverse();
  if (iL === last && iR === 0) pts.push(...notchPts);
  else if (iR === iL + 1) pts.splice(iR, 0, ...notchPts);
  else if (iL === iR + 1) pts.splice(iL, 0, ...rev);
  else if (iR === last && iL === 0) pts.push(...rev);
  return pts.map(([x, z]) => [x, z * side] as P2);
}
