// Planar geometry helpers for the OSM build (metres; x = east, y = north).

export function makeProjector(lat0, lon0) {
  const R = 6378137, k = Math.PI / 180;
  const cos0 = Math.cos(lat0 * k);
  return (lat, lon) => [(lon - lon0) * k * R * cos0, (lat - lat0) * k * R];
}

export const dist = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
export const len = (pts) => { let s = 0; for (let i = 1; i < pts.length; i++) s += dist(pts[i - 1], pts[i]); return s; };

function leftNormal(a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1;
  return [-dy / L, dx / L];
}
/** Miter offset of an open polyline. d > 0 = left of travel direction. */
export function offset(pts, d) {
  const n = pts.length, out = [];
  for (let i = 0; i < n; i++) {
    if (i === 0) { const m = leftNormal(pts[0], pts[1]); out.push([pts[0][0] + m[0] * d, pts[0][1] + m[1] * d]); continue; }
    if (i === n - 1) { const m = leftNormal(pts[n - 2], pts[n - 1]); out.push([pts[i][0] + m[0] * d, pts[i][1] + m[1] * d]); continue; }
    const n1 = leftNormal(pts[i - 1], pts[i]), n2 = leftNormal(pts[i], pts[i + 1]);
    let mx = n1[0] + n2[0], my = n1[1] + n2[1]; const L = Math.hypot(mx, my) || 1; mx /= L; my /= L;
    const c = Math.max(0.35, mx * n1[0] + my * n1[1]);
    out.push([pts[i][0] + (mx * d) / c, pts[i][1] + (my * d) / c]);
  }
  return out;
}
export function resample(pts, step) {
  const out = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], L = dist(a, b), n = Math.max(1, Math.floor(L / step));
    for (let k = 1; k <= n; k++) { const t = k / n; out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); }
  }
  return out;
}
export function inQuad(p, q) {
  let s = 0;
  for (let i = 0; i < 4; i++) {
    const a = q[i], b = q[(i + 1) % 4];
    const c = (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
    if (Math.abs(c) < 1e-9) continue;
    const sg = c > 0 ? 1 : -1;
    if (s === 0) s = sg; else if (s !== sg) return false;
  }
  return true;
}
/** Uniform grid of quads tagged with an owner id, for fast "is this point on another road?" tests. */
export class QuadGrid {
  constructor(cell = 30) { this.cell = cell; this.map = new Map(); }
  key(ix, iy) { return ix * 73856093 ^ iy * 19349663; }
  add(q, owner) {
    const xs = q.map((p) => p[0]), ys = q.map((p) => p[1]);
    const x0 = Math.floor(Math.min(...xs) / this.cell), x1 = Math.floor(Math.max(...xs) / this.cell);
    const y0 = Math.floor(Math.min(...ys) / this.cell), y1 = Math.floor(Math.max(...ys) / this.cell);
    for (let ix = x0; ix <= x1; ix++) for (let iy = y0; iy <= y1; iy++) {
      const k = this.key(ix, iy); if (!this.map.has(k)) this.map.set(k, []); this.map.get(k).push([q, owner]);
    }
  }
  hit(p, excludeOwner) {
    const l = this.map.get(this.key(Math.floor(p[0] / this.cell), Math.floor(p[1] / this.cell)));
    if (!l) return false;
    for (const [q, o] of l) if (o !== excludeOwner && inQuad(p, q)) return true;
    return false;
  }
}
/** Split a polyline into the runs that lie outside every other owner's quads. */
export function clip(pts, grid, owner, step = 1.5) {
  const p = resample(pts, step), runs = []; let cur = [];
  for (let i = 0; i < p.length - 1; i++) {
    const m = [(p[i][0] + p[i + 1][0]) / 2, (p[i][1] + p[i + 1][1]) / 2];
    if (grid.hit(m, owner)) { if (cur.length > 1) runs.push(cur); cur = []; }
    else { if (!cur.length) cur = [p[i]]; cur.push(p[i + 1]); }
  }
  if (cur.length > 1) runs.push(cur);
  return runs;
}
export function dashes(run, on, off) {
  const p = resample(run, 0.5), out = []; let start = p[0], L = 0, draw = true;
  for (let i = 1; i < p.length; i++) {
    L += dist(p[i - 1], p[i]);
    if (draw && L >= on) { out.push([start, p[i]]); draw = false; L = 0; }
    else if (!draw && L >= off) { start = p[i]; draw = true; L = 0; }
  }
  return out;
}
