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

// Room layouts, tower-relative, +z half. Names in plan caps, rects x0 x1 z0 z1.
const ROOMS_A: Room[] = [
  { name: "Living / Dining", rect: [-9.2, -4.4, 0.15, 8.2] },
  { name: "Master bedroom", rect: [-9.2, -4.4, 8.2, 13.2] },
  { name: "Bedroom 2", rect: [-4.4, 1.35, 9.8, 13.2] },
  { name: "Bath", rect: [-4.4, -1.6, 8.0, 9.8] },
  { name: "Bath", rect: [-1.6, 1.35, 8.0, 9.8] },
  { name: "Kitchen", rect: [-4.4, -1.2, 4.15, 8.0] },
  { name: "Bedroom 3", rect: [-1.2, 1.35, 4.15, 8.0] },
  { name: "Foyer", rect: [-4.4, -3.15, 0.15, 4.15] },
];
const ROOMS_B: Room[] = [
  { name: "Living / Dining", rect: [5.0, 9.2, 0.15, 8.0] },
  { name: "Master bedroom", rect: [5.0, 9.2, 8.0, 13.2] },
  { name: "Bedroom 2", rect: [1.65, 5.0, 9.8, 13.2] },
  { name: "Bath", rect: [1.65, 3.3, 8.0, 9.8] },
  { name: "Bath", rect: [3.3, 5.0, 8.0, 9.8] },
  { name: "Kitchen", rect: [1.65, 5.0, 4.15, 8.0] },
  { name: "Foyer", rect: [3.15, 5.0, 0.15, 4.15] },
];
const RENAME_P: Record<string, string> = { "B:Living / Dining": "Family lounge", "B:Master bedroom": "Bedroom 4", "B:Bedroom 2": "Study", "B:Kitchen": "Utility", "B:Foyer": "Staff" };

function roomsFor(type: UnitType, side: 1 | -1, ox: number, oz: number): Room[] {
  const src: [string, Room][] = type === "A" ? ROOMS_A.map((r) => ["A", r]) : type === "B" ? ROOMS_B.map((r) => ["B", r]) : [...ROOMS_A.map((r) => ["A", r] as [string, Room]), ...ROOMS_B.map((r) => ["B", r] as [string, Room])];
  return src.map(([t, r]) => {
    const [x0, x1, z0, z1] = r.rect;
    const za = z0 * side + oz, zb = z1 * side + oz;
    return { name: (type === "P" && RENAME_P[`${t}:${r.name}`]) || r.name, rect: [x0 + ox, x1 + ox, Math.min(za, zb), Math.max(za, zb)] };
  });
}

/** Small deterministic PRNG so the demo inventory is the same on every load. */
function mulberry32(seed: number) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Compass facing of a hero-local outward normal, given the hero's rotation. */
function facingOf(nx: number, nz: number, rotY: number): Facing {
  const x = nx * Math.cos(rotY) + nz * Math.sin(rotY);
  const z = -nx * Math.sin(rotY) + nz * Math.cos(rotY);
  const h = ((Math.atan2(x, -z) * 180) / Math.PI + 360) % 360; // 0 = north, clockwise
  return (["N", "E", "S", "W"] as Facing[])[Math.round(h / 90) % 4];
}

export function buildInventory(rotY: number) {
  const { cx, cz, podium, floorH, floors } = TOWER;
  const rand = mulberry32(20261211);
  const units: Unit[] = [];
  const shapes = new Map<string, P2[]>();
  const shape = (type: UnitType, side: 1 | -1) => {
    const k = type + side;
    if (!shapes.has(k)) shapes.set(k, (type === "P" ? penthouseOutline(side) : outlineFor(type, side)).map(([x, z]) => [x + cx, z + cz] as P2));
    return shapes.get(k)!;
  };
  for (let f = 1; f <= floors; f++) {
    const plan: [UnitType, 1 | -1][] = f >= floors - 1 ? [["P", -1], ["P", 1]] : [["A", -1], ["A", 1], ["B", 1], ["B", -1]];
    plan.forEach(([type, side], i) => {
      const outline = shape(type, side);
      const sqft = Math.round((area(outline) * SQFT) / 5) * 5;
      const faces: Facing[] = [];
      if (type !== "B") faces.push(facingOf(-1, 0, rotY));
      if (type !== "A") faces.push(facingOf(1, 0, rotY));
      faces.push(facingOf(0, side, rotY));
      const sea = type !== "B";
      const rate = 58000 + 600 * f; // ₹ per sq ft, rising with height
      const price = (sqft * rate * (sea ? 1.12 : 1) * (type === "P" ? 1.15 : 1)) / 1e7;
      const r = rand();
      const pSold = 0.1 + 0.012 * f + (sea ? 0.08 : 0);
      const status: Status = r < pSold ? "sold" : r < pSold + 0.17 ? "reserved" : "available";
      const y0 = podium + (f - 1) * floorH;
      units.push({
        id: `${f}${String(i + 1).padStart(2, "0")}`,
        index: units.length, floor: f, type, side,
        areaSqft: sqft, priceCr: Math.round(price * 100) / 100,
        beds: type === "A" ? 3 : type === "B" ? 2 : 4,
        baths: type === "A" ? 3 : type === "B" ? 2 : 4,
        facing: [...new Set(faces)],
        status, y0: y0 + 0.14, y1: y0 + floorH - 0.24,
        outline, centroid: centroidOf(outline),
        rooms: roomsFor(type, side, cx, cz),
      });
    });
  }
  return { units, floorY: (f: number) => podium + (f - 1) * floorH };
}

export type Filters = {
  area: [number, number];
  budget: [number, number];
  beds: number[];
  baths: number[];
  facing: Facing[];
  status: Status[];
};
export const AREA_RANGE: [number, number] = [900, 2400];
export const BUDGET_RANGE: [number, number] = [5, 25];
export const DEFAULT_FILTERS: Filters = { area: AREA_RANGE, budget: BUDGET_RANGE, beds: [], baths: [], facing: [], status: [] };

export function matches(u: Unit, f: Filters) {
  return u.areaSqft >= f.area[0] && u.areaSqft <= f.area[1]
    && u.priceCr >= f.budget[0] && u.priceCr <= f.budget[1]
    && (!f.beds.length || f.beds.includes(u.beds))
    && (!f.baths.length || f.baths.includes(u.baths))
    && (!f.facing.length || u.facing.some((d) => f.facing.includes(d)))
    && (!f.status.length || f.status.includes(u.status));
}

export const fmtCr = (v: number) => `₹ ${v.toFixed(2)} Cr`;
export const fmtSqft = (v: number) => `${v.toLocaleString("en-IN")} sq ft`;
/** Metres to a plan dimension like 15'9". */
export function ftIn(m: number) {
  const inches = Math.round(m * 39.3701);
  return `${Math.floor(inches / 12)}'${inches % 12}"`;
}
export const STATUS_LABEL: Record<Status, string> = { available: "Available", reserved: "Reserved", sold: "Sold" };
export const STATUS_HEX: Record<Status, string> = { available: "#2BB6F0", reserved: "#F2B544", sold: "#F0565E" };
