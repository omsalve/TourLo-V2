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
export function signedArea(poly) {
  let a = 0; for (let i = 0; i < poly.length; i++) { const p = poly[i], q = poly[(i + 1) % poly.length]; a += p[0] * q[1] - q[0] * p[1]; }
  return a / 2;
}
export function centroid(poly) {
  let a = 0, cx = 0, cy = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length], f = p[0] * q[1] - q[0] * p[1];
    a += f; cx += (p[0] + q[0]) * f; cy += (p[1] + q[1]) * f;
  }
  if (Math.abs(a) < 1e-9) return [poly.reduce((s, p) => s + p[0], 0) / poly.length, poly.reduce((s, p) => s + p[1], 0) / poly.length];
  return [cx / (3 * a), cy / (3 * a)];
}
export function pointInPoly(p, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1] + 1e-12) + a[0]) inside = !inside;
  }
  return inside;
}
export function nearestOnPolyline(p, pts) {
  let best = [Infinity, null, 0];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy || 1e-9;
    const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L2));
    const q = [a[0] + dx * t, a[1] + dy * t], d = dist(p, q);
    if (d < best[0]) best = [d, q, i - 1];
  }
  return best; // [distance, point, segmentIndex]
}
/** Principal axis angle of a polygon (radians, east = 0). */
export function majorAxisAngle(poly) {
  const [cx, cy] = centroid(poly); let sxx = 0, syy = 0, sxy = 0;
  for (const [x, y] of resample([...poly, poly[0]], 2)) { const dx = x - cx, dy = y - cy; sxx += dx * dx; syy += dy * dy; sxy += dx * dy; }
  return 0.5 * Math.atan2(2 * sxy, sxx - syy);
}
export function longestEdgeAngle(poly) {
  let best = [0, 0];
  for (let i = 0; i < poly.length; i++) { const a = poly[i], b = poly[(i + 1) % poly.length], L = dist(a, b); if (L > best[0]) best = [L, Math.atan2(b[1] - a[1], b[0] - a[0])]; }
  return best[1];
}
export const rot = (v, t) => [v[0] * Math.cos(t) - v[1] * Math.sin(t), v[0] * Math.sin(t) + v[1] * Math.cos(t)];

export function simplify(pts, tol) {
  if (pts.length < 3) return pts;
  const a = pts[0], b = pts[pts.length - 1], dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1e-9;
  let im = 0, dm = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const d = Math.abs(dy * pts[i][0] - dx * pts[i][1] + b[0] * a[1] - b[1] * a[0]) / L;
    if (d > dm) { dm = d; im = i; }
  }
  if (dm > tol) return [...simplify(pts.slice(0, im + 1), tol).slice(0, -1), ...simplify(pts.slice(im), tol)];
  return [a, b];
}
export function roundCorners(pts, r = 5, n = 6) {
  const out = [pts[0]];
  for (let i = 1; i < pts.length - 1; i++) {
    const a = pts[i - 1], b = pts[i], c = pts[i + 1];
    const rr = Math.min(r, dist(a, b) * 0.45, dist(b, c) * 0.45);
    const u = [(a[0] - b[0]) / dist(a, b), (a[1] - b[1]) / dist(a, b)], v = [(c[0] - b[0]) / dist(b, c), (c[1] - b[1]) / dist(b, c)];
    const p0 = [b[0] + u[0] * rr, b[1] + u[1] * rr], p1 = [b[0] + v[0] * rr, b[1] + v[1] * rr];
    for (let k = 0; k <= n; k++) { const t = k / n, s = 1 - t; out.push([s * s * p0[0] + 2 * s * t * b[0] + t * t * p1[0], s * s * p0[1] + 2 * s * t * b[1] + t * t * p1[1]]); }
  }
  out.push(pts[pts.length - 1]);
  return out;
}
/** Clip a polyline to an axis-aligned rectangle; returns runs inside. */
export function clipToRect(pts, r) {
  const inside = (p) => p[0] >= r.x0 && p[0] <= r.x1 && p[1] >= r.y0 && p[1] <= r.y1;
  const runs = []; let cur = [];
  for (const p of resample(pts, 3)) { if (inside(p)) cur.push(p); else { if (cur.length > 1) runs.push(cur); cur = []; } }
  if (cur.length > 1) runs.push(cur);
  return runs;
}

export class MinHeap {
  constructor() { this.a = []; }
  push(x) { const a = this.a; a.push(x); let i = a.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (a[p][0] <= a[i][0]) break; [a[p], a[i]] = [a[i], a[p]]; i = p; } }
  pop() {
    const a = this.a, top = a[0], last = a.pop();
    if (a.length) { a[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < a.length && a[l][0] < a[m][0]) m = l; if (r < a.length && a[r][0] < a[m][0]) m = r; if (m === i) break; [a[m], a[i]] = [a[i], a[m]]; i = m; } }
    return top;
  }
  get size() { return this.a.length; }
}
