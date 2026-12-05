#!/usr/bin/env node
// TourLo — OpenStreetMap -> blueprint scene data.
//   npm run osm              fetch (cached) + build
//   npm run osm -- --refresh force a fresh Overpass download
//   npm run osm -- --input some-overpass.json   build from a saved Overpass JSON
// Output: C.OUT_FILE (manifest, e.g. public/data/osm/south-bombay.json) + matching .bin (geometry buffers).
// Data © OpenStreetMap contributors, ODbL — keep the attribution visible on the site.
import fs from "node:fs";
import path from "node:path";
import earcut from "earcut";
import * as C from "./config.mjs";
import * as G from "./geo.mjs";

const args = process.argv.slice(2);
const argVal = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };
const ROOT = process.cwd();
const CACHE = path.join(ROOT, "scripts/osm/.cache/overpass.json");
const log = (...a) => console.log("[osm]", ...a);

// Model facts taken from the Blender files (local metres, x = east, y = north, front direction in C.LANDMARKS).
const MODEL_INFO = {
  hero:               { bbox: [-38, -25, 24, 25], center: [-7, 0], entrance: [-21.6, 0], gate: [-38, 0] },
  bombay_hospital:    { bbox: [-40, -24, 58, 18], center: [9, -3], entrance: [0, -24.5] },
  wr_hq_churchgate:   { bbox: [-48, -5, 48, 46], center: [0, 20], entrance: [0, -4] },
  churchgate_station: { bbox: [-66, -29, 66, 280], center: [0, -13], entrance: [0, -28.5] },
  eros_cinema:        { bbox: [-3, -3, 78, 78], center: [24, 24], entrance: [3.5, 3.5] },
  wankhede_stadium:   { bbox: [-116, -106, 116, 106], center: [0, 0], entrance: [0, -96] },
  cathedral_school:   { bbox: [-38, -8, 38, 20], center: [0, 6], entrance: [0, -7.5] },
};

// ---------------------------------------------------------------- fetch
async function loadOverpass() {
  const input = argVal("--input");
  if (input) { log("reading", input); return JSON.parse(fs.readFileSync(input, "utf8")); }
  const bboxKey = JSON.stringify(C.BBOX);
  if (fs.existsSync(CACHE) && !args.includes("--refresh")) {
    const cached = JSON.parse(fs.readFileSync(CACHE, "utf8"));
    if (cached.bboxKey === bboxKey) { log("using cache", path.relative(ROOT, CACHE)); return cached.data; }
    log("area changed since the last download, fetching again");
  }
  // Split the area into tiles: a single query over the whole area times out on public Overpass servers.
  const { s: S, w: W, n: N, e: E } = C.BBOX, r6 = (v) => +v.toFixed(6), tiles = [];
  const rows = Math.ceil((N - S) / C.OVERPASS_TILE_DEG), cols = Math.ceil((E - W) / C.OVERPASS_TILE_DEG);
  const dy = (N - S) / rows, dx = (E - W) / cols;
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++)
    tiles.push({ s: r6(S + r * dy), w: r6(W + c * dx), n: r6(r === rows - 1 ? N : S + (r + 1) * dy), e: r6(c === cols - 1 ? E : W + (c + 1) * dx) });
  const tileDir = path.join(path.dirname(CACHE), "tiles");
  fs.mkdirSync(tileDir, { recursive: true });
  const merged = new Map();
  let meta = null;
  for (const [i, t] of tiles.entries()) {
    const file = path.join(tileDir, `${t.s}_${t.w}_${t.n}_${t.e}.json`);
    let json;
    if (fs.existsSync(file) && !args.includes("--refresh")) json = JSON.parse(fs.readFileSync(file, "utf8"));
    else {
      log(`tile ${i + 1}/${tiles.length}: downloading`);
      json = await fetchTile(t);
      fs.writeFileSync(file, JSON.stringify(json));
    }
    meta ??= { version: json.version, generator: json.generator, osm3s: json.osm3s };
    for (const el of json.elements) merged.set(`${el.type}/${el.id}`, el); // ways crossing tile edges come back whole in each tile
    log(`tile ${i + 1}/${tiles.length}: ${json.elements.length} elements (${merged.size} total)`);
  }
  const data = { ...meta, elements: [...merged.values()] };
  fs.writeFileSync(CACHE, JSON.stringify({ bboxKey, data }));
  return data;
}

async function fetchTile(t) {
  const b = `${t.s},${t.w},${t.n},${t.e}`;
  // Modest timeout/maxsize: servers refuse or queue queries that reserve large slots.
  const q = `[out:json][timeout:240][maxsize:536870912];(
    way["highway"](${b});
    way["building"](${b}); relation["building"](${b});
    way["natural"="coastline"](${b});
    way["railway"~"^(rail|light_rail|subway|platform)$"](${b});
    way["leisure"~"^(park|pitch|stadium|garden)$"](${b}); relation["leisure"~"^(park|stadium)$"](${b});
    way["landuse"~"^(grass|recreation_ground)$"](${b});
    nwr["name"~"Bombay Hospital|Wankhede|Eros|Churchgate|Cathedral|Connon|Western Railway|Sea Link",i](${b});
  );out geom;`;
  let lastErr;
  for (let round = 0; round < C.OVERPASS_ROUNDS; round++) {
    if (round) { const wait = 15 * 2 ** (round - 1); log(`  all servers failed, retrying in ${wait}s`); await new Promise((r) => setTimeout(r, wait * 1000)); }
    for (const url of C.OVERPASS_URLS) {
      try {
        const res = await fetch(url, {
          method: "POST", body: new URLSearchParams({ data: q }),
          headers: { "User-Agent": "tourlo-blueprint-build/1.0" }, signal: AbortSignal.timeout(290_000),
        });
        const text = await res.text();
        if (!res.ok) throw new Error(`HTTP ${res.status} ${remarkOf(text)}`.trim());
        let json;
        try { json = JSON.parse(text); } catch { throw new Error(`not JSON: ${remarkOf(text)}`); }
        // Overpass reports a timeout / out-of-memory as a "remark" with partial data: treat as failure.
        if (json.remark && /error/i.test(json.remark)) throw new Error(json.remark);
        return json;
      } catch (err) { lastErr = err; log(`  ${new URL(url).host} failed: ${err.message}`); }
    }
  }
  throw new Error("Could not download OSM data: " + lastErr?.message + " (rerun later: finished tiles are kept)");
}

// Short human-readable reason from an Overpass error page (XML/HTML).
function remarkOf(text) {
  const m = text.match(/<remark>([\s\S]*?)<\/remark>/i) || text.match(/<strong[^>]*>Error<\/strong>:?([\s\S]*?)<\/p>/i) || text.match(/<title>([\s\S]*?)<\/title>/i);
  return (m ? m[1] : text).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 200);
}

// ---------------------------------------------------------------- main
const data = await loadOverpass();
const proj = G.makeProjector(C.HERO.lat, C.HERO.lon);
const P = (geom) => geom.map((p) => proj(p.lat, p.lon));
const [rx0, ry0] = proj(C.BBOX.s, C.BBOX.w), [rx1, ry1] = proj(C.BBOX.n, C.BBOX.e);
const RECT = { x0: rx0, y0: ry0, x1: rx1, y1: ry1 };
const inRect = (p) => p[0] >= RECT.x0 && p[0] <= RECT.x1 && p[1] >= RECT.y0 && p[1] <= RECT.y1;

const ways = data.elements.filter((e) => e.type === "way" && e.geometry?.length > 1);
const rels = data.elements.filter((e) => e.type === "relation" && e.members);
const nodes = data.elements.filter((e) => e.type === "node");
const isClosed = (w) => w.nodes && w.nodes[0] === w.nodes[w.nodes.length - 1] && w.nodes.length > 3;
const ringOf = (w) => { const r = P(w.geometry); r.pop(); return r; };
function relationRings(r) {
  return r.members.filter((m) => m.type === "way" && (m.role === "outer" || m.role === "") && m.geometry?.length > 3)
    .map((m) => P(m.geometry)).filter((g) => G.dist(g[0], g[g.length - 1]) < 0.5).map((g) => g.slice(0, -1));
}
const flags = [];

// ---------------------------------------------------------------- roads
const roadWays = ways.filter((w) => w.tags?.highway && C.ROAD_CLASSES[w.tags.highway] && w.tags.area !== "yes");
const arms = new Map();
for (const w of roadWays) w.nodes.forEach((id, i) => arms.set(id, (arms.get(id) || 0) + (i === 0 || i === w.nodes.length - 1 ? 1 : 2)));
const groups = new Map();
for (const w of roadWays) {
  const t = w.tags, key = `${t.highway}|${t.name || ""}|${t.oneway === "yes" ? 1 : 0}`;
  if (!groups.has(key)) groups.set(key, []);
  groups.get(key).push({ id: w.id, nodes: [...w.nodes], pts: P(w.geometry), tags: t });
}
const chains = [];
for (const [, list] of groups) {
  const oneway = list[0].tags.oneway === "yes";
  let changed = true;
  while (changed) {
    changed = false;
    outer: for (let i = 0; i < list.length; i++) for (let j = 0; j < list.length; j++) {
      if (i === j) continue;
      const a = list[i], b = list[j], end = a.nodes[a.nodes.length - 1];
      if (arms.get(end) !== 2) continue;
      if (b.nodes[0] === end) { a.nodes.push(...b.nodes.slice(1)); a.pts.push(...b.pts.slice(1)); list.splice(j, 1); changed = true; break outer; }
      if (!oneway && b.nodes[b.nodes.length - 1] === end) {
        a.nodes.push(...[...b.nodes].reverse().slice(1)); a.pts.push(...[...b.pts].reverse().slice(1)); list.splice(j, 1); changed = true; break outer;
      }
    }
  }
  chains.push(...list);
}
const roads = [];
for (const c of chains) {
  const t = c.tags, cls = C.ROAD_CLASSES[t.highway], oneway = t.oneway === "yes";
  if (G.len(c.pts) < 3) continue;
  const lanesTag = parseInt(t.lanes, 10);
  const lanes = Number.isFinite(lanesTag) ? lanesTag : oneway ? Math.max(1, Math.round(cls.lanes / 2)) : cls.lanes;
  const w = Number.isFinite(lanesTag) ? Math.max(3.5, lanes * 3.3) : oneway ? Math.max(4, cls.w / 2) : cls.w;
  let fpL = cls.fp, fpR = oneway ? 0 : cls.fp;
  const sw = t.sidewalk;
  if (sw === "no" || sw === "none") { fpL = 0; fpR = 0; } else if (sw === "left") fpR = 0; else if (sw === "right") { fpR = cls.fp; fpL = 0; }
  roads.push({ idx: roads.length, id: c.id, name: t.name || "", cls: t.highway, tier: cls.tier, pts: c.pts, nodes: c.nodes, w, fpL, fpR, lanes, oneway, bridge: t.bridge === "yes" || t.bridge === "viaduct" });
}
const CORE = C.CORE_RADIUS, inCore = (p) => Math.hypot(p[0], p[1]) < CORE;
for (const r of roads) r.core = G.nearestOnPolyline([0, 0], r.pts)[0] < CORE;
const band = (r, eL, eR) => { const L = G.offset(r.pts, r.w / 2 + eL), R = G.offset(r.pts, -(r.w / 2 + eR)); return L.slice(0, -1).map((_, i) => [L[i], L[i + 1], R[i + 1], R[i]]); };
const gridCar = new G.QuadGrid(), gridFp = new G.QuadGrid(), gridMark = new G.QuadGrid();
const roadQuads = [];
for (const r of roads) {
  for (const q of band(r, 0, 0)) { gridCar.add(q, r.idx); roadQuads.push(q); }
  for (const q of band(r, r.fpL, r.fpR)) gridFp.add(q, r.idx);
  for (const q of band(r, r.fpL + 3, r.fpR + 3)) gridMark.add(q, r.idx);
}
const L = { kerb: [], kerbMinor: [], footpath: [], markings: [], zebra: [], paths: [], rail: [], parks: [], coast: [], contours: [], kerbFar: [], roadsFar: [] };
for (const r of roads) {
  if (!r.core) { // outer city: light linework only
    if (r.tier === "major") for (const side of [1, -1]) for (const run of G.clip(G.offset(r.pts, (side * r.w) / 2), gridCar, r.idx, 3)) L.kerbFar.push(run);
    else L.roadsFar.push(...G.clipToRect(r.pts, RECT));
    continue;
  }
  for (const side of [1, -1]) {
    for (const run of G.clip(G.offset(r.pts, (side * r.w) / 2), gridCar, r.idx)) (r.tier === "major" ? L.kerb : L.kerbMinor).push(run);
    const fp = side === 1 ? r.fpL : r.fpR;
    if (fp > 0) for (const run of G.clip(G.offset(r.pts, side * (r.w / 2 + fp)), gridFp, r.idx)) L.footpath.push(run);
  }
  if (!r.oneway && r.lanes >= 4) {
    for (const s of [0.15, -0.15]) L.markings.push(...G.clip(G.offset(r.pts, s), gridMark, r.idx));
  } else if (!r.oneway && r.lanes >= 2) {
    for (const run of G.clip(r.pts, gridMark, r.idx)) L.markings.push(...G.dashes(run, 3, 4.5));
  }
  const perSide = r.oneway ? r.lanes : Math.max(1, Math.floor(r.lanes / 2));
  const lw = (r.oneway ? r.w : r.w / 2) / perSide;
  for (let k = 1; k < perSide; k++) {
    const offs = r.oneway ? [r.w / 2 - k * lw] : [k * lw, -k * lw];
    for (const d of offs) for (const run of G.clip(G.offset(r.pts, d), gridMark, r.idx)) L.markings.push(...G.dashes(run, 3, 6));
  }
}
// junction zebras + stop lines
const roadsAtNode = new Map();
for (const r of roads) r.nodes.forEach((id) => { if ((arms.get(id) || 0) >= 3) { if (!roadsAtNode.has(id)) roadsAtNode.set(id, []); roadsAtNode.get(id).push(r); } });
const zebras = [];
function walk(pts, from, dir, distAlong) {
  let i = from, left = distAlong;
  while (true) {
    const j = i + dir; if (j < 0 || j >= pts.length) return null;
    const d = G.dist(pts[i], pts[j]);
    if (d >= left) { const u = [(pts[j][0] - pts[i][0]) / d, (pts[j][1] - pts[i][1]) / d]; return [[pts[i][0] + u[0] * left, pts[i][1] + u[1] * left], u]; }
    left -= d; i = j;
  }
}
for (const [nodeId, rs] of roadsAtNode) {
  for (const r of rs) {
    if (!r.core || r.w < 7 || r.cls === "living_street") continue;
    const k = r.nodes.indexOf(nodeId); if (k < 0) continue;
    const others = rs.filter((o) => o !== r);
    if (!others.length) continue;
    const clear = Math.max(...others.map((o) => o.w / 2 + Math.max(o.fpL, o.fpR) * 0.5)) + 2.5;
    for (const dir of [1, -1]) {
      const at = walk(r.pts, k, dir, clear); if (!at) continue;
      const tail = walk(r.pts, k, dir, clear + 6); if (!tail) continue;
      const [c, u] = at, n = [-u[1], u[0]], half = r.w / 2;
      for (let s = -half + 0.6; s < half - 0.4; s += 1.1) {
        const q0 = [c[0] + n[0] * s, c[1] + n[1] * s], q1 = [c[0] + n[0] * (s + 0.5), c[1] + n[1] * (s + 0.5)];
        const a = [q0[0] - u[0] * 1.5, q0[1] - u[1] * 1.5], b = [q0[0] + u[0] * 1.5, q0[1] + u[1] * 1.5];
        const a2 = [q1[0] - u[0] * 1.5, q1[1] - u[1] * 1.5], b2 = [q1[0] + u[0] * 1.5, q1[1] + u[1] * 1.5];
        L.zebra.push([a, b, b2, a2, a]);
      }
      const s0 = [c[0] + u[0] * 2.6 + n[0] * half, c[1] + u[1] * 2.6 + n[1] * half], s1 = [c[0] + u[0] * 2.6 - n[0] * half, c[1] + u[1] * 2.6 - n[1] * half];
      L.markings.push([s0, s1]);
      zebras.push({ r, c, n });
    }
  }
}
log(`roads: ${roadWays.length} ways -> ${roads.length} chains, ${zebras.length} zebra crossings`);

// ---------------------------------------------------------------- paths, rail, parks
const pathWays = ways.filter((w) => w.tags?.highway && C.PATH_CLASSES.has(w.tags.highway) && P([w.geometry[0]]).some((p) => Math.hypot(p[0], p[1]) < C.GRAPH_RADIUS));
for (const w of pathWays) for (const run of G.clipToRect(P(w.geometry), RECT)) L.paths.push(...G.dashes(run, 2, 2));
for (const w of ways.filter((w) => /^(rail|light_rail|subway)$/.test(w.tags?.railway || ""))) L.rail.push(...G.clipToRect(P(w.geometry), RECT));
