// Surf distance field — ported from CarterLabs (scripts/build-surf-field.mjs), adapted to TourLo's
// local metre grid. Output: an RGB PNG, row 0 = north edge.
//   R = distance offshore, 0..waterRange metres (0 on land)
//   G = swell exposure 0..1 (how open the water is to the Arabian Sea swell from W-SW)
//   B = distance inland, 0..landRange metres (0 in water)
// Coastline data © OpenStreetMap contributors, ODbL.
import { deflateSync } from "node:zlib";

export function buildSurfField({ coastLines, rect, cell = 8, waterRange = 600, landRange = 60, isSeaAt, dryPolys = [] }) {
  const W = Math.ceil((rect.x1 - rect.x0) / cell), H = Math.ceil((rect.y1 - rect.y0) / cell), N = W * H;
  const toGrid = (p) => [(p[0] - rect.x0) / cell, (rect.y1 - p[1]) / cell]; // x east, y south
  const WALL = 1, WATER = 2, LAND = 3;
  const kind = new Uint8Array(N);
  const mark = (x, y) => { if (x >= 0 && y >= 0 && x < W && y < H) kind[y * W + x] = WALL; };
  // Supercover traversal (Amanatides & Woo) so a 4-connected fill cannot leak diagonally.
  function traverse(x0, y0, x1, y1) {
    let x = Math.floor(x0), y = Math.floor(y0);
    const ex = Math.floor(x1), ey = Math.floor(y1), dx = x1 - x0, dy = y1 - y0, sx = Math.sign(dx), sy = Math.sign(dy);
    const tdx = dx !== 0 ? Math.abs(1 / dx) : Infinity, tdy = dy !== 0 ? Math.abs(1 / dy) : Infinity;
    let tmx = dx !== 0 ? (sx > 0 ? x + 1 - x0 : x0 - x) * tdx : Infinity, tmy = dy !== 0 ? (sy > 0 ? y + 1 - y0 : y0 - y) * tdy : Infinity;
    mark(x, y); let guard = 0;
    while ((x !== ex || y !== ey) && guard++ < 1e6) { if (tmx < tmy) { tmx += tdx; x += sx; } else { tmy += tdy; y += sy; } mark(x, y); }
  }
  for (const line of coastLines) { const g = line.map(toGrid); for (let i = 1; i < g.length; i++) traverse(...g[i - 1], ...g[i]); }
  // Everything we draw as dry ground (road surfaces, footpaths/promenade, building plots) is land,
  // even where it reaches past the OSM coastline, so surf never breaks on top of it.
  let dryCells = 0;
  for (const poly of dryPolys) {
    const g = poly.map(toGrid), ys = g.map((q) => q[1]);
    const y0 = Math.max(0, Math.floor(Math.min(...ys))), y1 = Math.min(H - 1, Math.ceil(Math.max(...ys)));
    for (let y = y0; y <= y1; y++) {
      const yc = y + 0.5, xs = [];
      for (let k = 0; k < g.length; k++) {
        const a = g[k], b = g[(k + 1) % g.length];
        if ((a[1] <= yc) !== (b[1] <= yc)) xs.push(a[0] + ((yc - a[1]) / (b[1] - a[1])) * (b[0] - a[0]));
      }
      xs.sort((u, v) => u - v);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        for (let x = Math.max(0, Math.floor(xs[k])); x <= Math.min(W - 1, Math.ceil(xs[k + 1]) - 1); x++) { kind[y * W + x] = LAND; dryCells++; }
      }
    }
  }

  // Flood the sea from every edge pixel the coastline side-test says is open water
  // (CarterLabs used one hand-picked seed; this area's sea touches several edges).
  const stack = new Int32Array(N); let top = 0, seeds = 0;
  const seed = (x, y) => {
    const i = y * W + x; if (kind[i] !== 0) return;
    if (!isSeaAt([rect.x0 + (x + 0.5) * cell, rect.y1 - (y + 0.5) * cell])) return;
    kind[i] = WATER; stack[top++] = i; seeds++;
  };
  for (let x = 0; x < W; x += 3) { seed(x, 0); seed(x, H - 1); }
  for (let y = 0; y < H; y += 3) { seed(0, y); seed(W - 1, y); }
  while (top) {
    const i = stack[--top], x = i % W, y = (i / W) | 0;
    const push = (j) => { if (kind[j] === 0) { kind[j] = WATER; stack[top++] = j; } };
    if (x > 0) push(i - 1); if (x < W - 1) push(i + 1); if (y > 0) push(i - W); if (y < H - 1) push(i + W);
  }
  for (let i = 0; i < N; i++) if (kind[i] === 0) kind[i] = LAND;

  // Felzenszwalb & Huttenlocher exact squared EDT.
  function edt(isSource) {
    const INF = 1e20, f = new Float64Array(N);
    for (let i = 0; i < N; i++) f[i] = isSource(i) ? 0 : INF;
    const n = Math.max(W, H), d = new Float64Array(n), v = new Int32Array(n), z = new Float64Array(n + 1), g = new Float64Array(n);
    const pass = (len, get, set) => {
      for (let q = 0; q < len; q++) g[q] = get(q);
      let k = 0; v[0] = 0; z[0] = -INF; z[1] = INF;
      for (let q = 1; q < len; q++) {
        let s;
        do { const p = v[k]; s = (g[q] + q * q - (g[p] + p * p)) / (2 * q - 2 * p); } while (s <= z[k] && --k >= 0);
        k++; v[k] = q; z[k] = s; z[k + 1] = INF;
      }
      k = 0;
      for (let q = 0; q < len; q++) { while (z[k + 1] < q) k++; const p = v[k]; d[q] = (q - p) * (q - p) + g[p]; }
      for (let q = 0; q < len; q++) set(q, d[q]);
    };
    for (let x = 0; x < W; x++) pass(H, (q) => f[q * W + x], (q, val) => (f[q * W + x] = val));
    for (let y = 0; y < H; y++) pass(W, (q) => f[y * W + q], (q, val) => (f[y * W + q] = val));
    for (let i = 0; i < N; i++) f[i] = Math.sqrt(f[i]) * cell;
    return f;
  }
  const waterDist = edt((i) => kind[i] !== WATER);
  const landDist = edt((i) => kind[i] !== LAND);

  // Swell exposure: march rays back toward where the monsoon swell comes from (W-SW).
  const DIRS = [{ deg: 180, w: 0.28 }, { deg: 157.5, w: 0.3 }, { deg: 135, w: 0.22 }, { deg: 202.5, w: 0.2 }];
  const S = 4, w4 = Math.ceil(W / S), h4 = Math.ceil(H / S), RAY_M = 2600;
  let expo = new Float32Array(w4 * h4);
  for (let y = 0; y < h4; y++) for (let x = 0; x < w4; x++) {
    const cx = Math.min(W - 1, x * S + (S >> 1)), cy = Math.min(H - 1, y * S + (S >> 1));
    if (kind[cy * W + cx] !== WATER) continue;
    let e = 0;
    for (const { deg, w } of DIRS) {
      const a = (deg * Math.PI) / 180, ux = Math.cos(a), uy = Math.sin(a); let open = 1;
      for (let t = 2; t * cell < RAY_M; t += 1.5) {
        const px = Math.round(cx + ux * t), py = Math.round(cy + uy * t);
        if (px < 0 || py < 0 || px >= W || py >= H) break;
        const k = kind[py * W + px];
        if (k === LAND || k === WALL) { open = Math.min(1, (t * cell) / RAY_M) ** 2 * 0.35; break; }
      }
      e += w * open;
    }
    expo[y * w4 + x] = e;
  }
  for (let pass = 0; pass < 3; pass++) {
    const r = 3, tmp = new Float32Array(w4 * h4), out = new Float32Array(w4 * h4);
    for (let y = 0; y < h4; y++) for (let x = 0; x < w4; x++) { let s = 0, c = 0; for (let k = -r; k <= r; k++) { const xx = x + k; if (xx >= 0 && xx < w4) { s += expo[y * w4 + xx]; c++; } } tmp[y * w4 + x] = s / c; }
    for (let y = 0; y < h4; y++) for (let x = 0; x < w4; x++) { let s = 0, c = 0; for (let k = -r; k <= r; k++) { const yy = y + k; if (yy >= 0 && yy < h4) { s += tmp[yy * w4 + x]; c++; } } out[y * w4 + x] = s / c; }
    expo = out;
  }
  const sampleExpo = (x, y) => {
    const fx = Math.min(w4 - 1.001, Math.max(0, x / S - 0.5)), fy = Math.min(h4 - 1.001, Math.max(0, y / S - 0.5));
    const x0 = Math.floor(fx), y0 = Math.floor(fy), tx = fx - x0, ty = fy - y0;
    const a = expo[y0 * w4 + x0], b = expo[y0 * w4 + x0 + 1], c = expo[(y0 + 1) * w4 + x0], d = expo[(y0 + 1) * w4 + x0 + 1];
    return (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty;
  };

  // PNG (RGB, filter Up), no dependencies.
  const raw = Buffer.alloc((W * 3 + 1) * H); let prev = null;
  for (let y = 0; y < H; y++) {
    const row = Buffer.alloc(W * 3);
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      row[x * 3] = Math.round(Math.min(1, waterDist[i] / waterRange) * 255);
      row[x * 3 + 1] = Math.round(Math.min(1, Math.max(0, sampleExpo(x, y))) * 255);
      row[x * 3 + 2] = Math.round(Math.min(1, landDist[i] / landRange) * 255);
    }
    const o = y * (W * 3 + 1); raw[o] = 2;
    for (let k = 0; k < W * 3; k++) raw[o + 1 + k] = (row[k] - (prev ? prev[k] : 0)) & 255;
    prev = row;
  }
  const crcTable = new Uint32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc32 = (buf) => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type, "ascii"), data]); const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td)); return Buffer.concat([len, td, crc]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4); ihdr[8] = 8; ihdr[9] = 2;
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw, { level: 9 })), chunk("IEND", Buffer.alloc(0))]);
  const water = kind.reduce((a, k) => a + (k === WATER ? 1 : 0), 0);
  return { png, W, H, cell, waterRange, landRange, seeds, dryCells, waterShare: water / N,
    extent: { x0: rect.x0, x1: rect.x0 + W * cell, yNorth: rect.y1, ySouth: rect.y1 - H * cell } };
}
