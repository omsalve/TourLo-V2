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
import { buildSurfField } from "./surf-field.mjs";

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

// ---------------------------------------------------------------- landmarks (match OSM features by name)
const polys = []; // all candidate polygons with tags
for (const w of ways) if (isClosed(w)) polys.push({ id: "w" + w.id, ring: ringOf(w), tags: w.tags || {} });
for (const r of rels) for (const ring of relationRings(r)) polys.push({ id: "r" + r.id, ring, tags: r.tags || {} });
const area = (ring) => Math.abs(G.signedArea(ring));
function nearestRoadPoint(p, filter = () => true) {
  let best = [Infinity, null];
  for (const r of roads) { if (!filter(r)) continue; const [d, q] = G.nearestOnPolyline(p, r.pts); if (d < best[0]) best = [d, q]; }
  return best;
}
const placements = { landmarks: [] };
const removedPolyIds = new Set();
const clearBoxes = []; // oriented boxes (world) in which OSM buildings are removed
function orientedBox(origin, theta, bbox) {
  const [x0, y0, x1, y1] = bbox;
  return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map((p) => { const q = G.rot(p, theta); return [origin[0] + q[0], origin[1] + q[1]]; });
}
for (const lm of C.LANDMARKS) {
  const info = MODEL_INFO[lm.id];
  let cand = polys.filter((p) => lm.match.test(p.tags.name || "") && lm.tags.some((t) => p.tags[t]));
  let ring = null, pos = null, how = "fallback";
  if (cand.length) { cand.sort((a, b) => area(b.ring) - area(a.ring)); ring = cand[0].ring; removedPolyIds.add(cand[0].id); pos = G.centroid(ring); how = "osm_footprint"; }
  else {
    const n = nodes.find((n) => lm.match.test(n.tags?.name || "") && lm.tags.some((t) => n.tags[t]));
    if (n) {
      const p = proj(n.lat, n.lon);
      const host = polys.filter((q) => q.tags.building && G.pointInPoly(p, q.ring)).sort((a, b) => area(a.ring) - area(b.ring))[0];
      if (host) { ring = host.ring; removedPolyIds.add(host.id); pos = G.centroid(ring); how = "osm_node_in_building"; }
      else { pos = p; how = "osm_node"; }
    }
  }
  if (!pos) { pos = proj(lm.fallback.lat, lm.fallback.lon); flags.push(`${lm.id}: not found in OSM, placed at ${lm.fallback.approx ? "an ESTIMATED" : "a published"} coordinate`); }
  // orientation
  let theta = 0;
  const base = ring ? G.longestEdgeAngle(ring) : 0;
  if (lm.align === "major_axis_x") theta = ring ? G.majorAxisAngle(ring) : 0;
  else if (lm.align === "sheds_to_rail") {
    const rails = ways.filter((w) => /^(rail|light_rail)$/.test(w.tags?.railway || "")).map((w) => P(w.geometry));
    let best = [Infinity, null];
    for (const r of rails) { const [d, , i] = G.nearestOnPolyline(pos, r); if (d < best[0]) best = [d, [r[i], r[i + 1]]]; }
    if (best[1] && best[0] < 300) {
      let d = [best[1][1][0] - best[1][0][0], best[1][1][1] - best[1][0][1]]; const Ld = Math.hypot(...d); d = [d[0] / Ld, d[1] / Ld];
      // sheds point away from the terminus = towards where most rail length lies
      const ahead = rails.flat().reduce((s, p) => s + Math.sign((p[0] - pos[0]) * d[0] + (p[1] - pos[1]) * d[1]), 0);
      if (ahead < 0) d = [-d[0], -d[1]];
      theta = Math.atan2(-d[0], d[1]);
    } else flags.push(`${lm.id}: no railway nearby, sheds left pointing north`);
  } else {
    const [, rp] = nearestRoadPoint(pos, (r) => r.tier === "major" || r.name);
    if (rp) {
      const want = [rp[0] - pos[0], rp[1] - pos[1]];
      let bestScore = -Infinity;
      for (let k = 0; k < 4; k++) {
        const t = base + (k * Math.PI) / 2, f = G.rot(lm.front, t), s = f[0] * want[0] + f[1] * want[1];
        if (s > bestScore) { bestScore = s; theta = t; }
      }
    }
  }
  const c = G.rot(info.center, theta), origin = [pos[0] - c[0], pos[1] - c[1]];
  clearBoxes.push(orientedBox(origin, theta, info.bbox));
  placements.landmarks.push({ id: lm.id, model: lm.model, category: lm.category, origin, theta, how, approx: how === "fallback" && lm.fallback.approx, entrance: (() => { const e = G.rot(info.entrance, theta); return [origin[0] + e[0], origin[1] + e[1]]; })() });
  log(`landmark ${lm.id}: ${how}`);
}

// ---------------------------------------------------------------- hero placement
const buildings = [];
for (const p of polys) {
  if (!p.tags.building || removedPolyIds.has(p.id)) continue;
  const ctr = G.centroid(p.ring);
  if (!inRect(ctr) || area(p.ring) < 20) continue;
  buildings.push({ ...p, ctr });
}
const faceRoads = roads.filter((r) => C.HERO.faceRoad.test(r.name));
if (!faceRoads.length) flags.push("hero: no road matching HERO.faceRoad found, faced the nearest major road instead");
const nearFace = (p) => { let best = [Infinity, null]; for (const r of (faceRoads.length ? faceRoads : roads.filter((r) => r.tier === "major"))) { const [d, q] = G.nearestOnPolyline(p, r.pts); if (d < best[0]) best = [d, q, r]; } return best; };
let heroPos = [0, 0];
const near = buildings.filter((b) => G.dist(b.ctr, [0, 0]) < 140).sort((a, b) => G.dist(a.ctr, [0, 0]) - G.dist(b.ctr, [0, 0]));
if (near.length) heroPos = near[0].ctr; else flags.push("hero: no OSM building near HERO anchor, placed at the anchor");
let [dRoad, rp, rroad] = nearFace(heroPos);
let heroTheta = 0;
if (rp) {
  let f = [rp[0] - heroPos[0], rp[1] - heroPos[1]]; const Lf = Math.hypot(...f) || 1; f = [f[0] / Lf, f[1] / Lf];
  heroTheta = Math.atan2(-f[1], -f[0]); // model front is -x
  const minGap = C.HERO.plot.halfW + 7 + rroad.w / 2 + Math.max(rroad.fpL, rroad.fpR) + 2; // plot centre is 7 m east of model origin
  if (dRoad < minGap) heroPos = [heroPos[0] - f[0] * (minGap - dRoad), heroPos[1] - f[1] * (minGap - dRoad)];
}
const hc = G.rot(MODEL_INFO.hero.center, heroTheta);
const heroOrigin = [heroPos[0] - hc[0], heroPos[1] - hc[1]];
clearBoxes.push(orientedBox(heroOrigin, heroTheta, MODEL_INFO.hero.bbox));
const heroLocal = (p) => { const q = G.rot(p, heroTheta); return [heroOrigin[0] + q[0], heroOrigin[1] + q[1]]; };
const keepBuilding = (b) => !clearBoxes.some((box) => G.pointInPoly(b.ctr, box) || b.ring.some((p) => G.pointInPoly(p, box)) || box.some((p) => G.pointInPoly(p, b.ring)));
const city = buildings.filter(keepBuilding);
const cityCore = city.filter((b) => inCore(b.ctr));
const cityFar = city.filter((b) => !inCore(b.ctr) && area(b.ring) >= C.OUTER_MIN_BUILDING_AREA);
log(`buildings: ${buildings.length} in area, ${buildings.length - city.length} cleared for hero/landmarks; ${cityCore.length} full detail, ${cityFar.length} outline`);

// parks (skip the stadium we replaced)
for (const p of polys) {
  const t = p.tags;
  if (removedPolyIds.has(p.id) || !(/^(park|pitch|garden|stadium)$/.test(t.leisure || "") || /^(grass|recreation_ground)$/.test(t.landuse || ""))) continue;
  if (!inRect(G.centroid(p.ring)) || clearBoxes.some((b) => G.pointInPoly(G.centroid(p.ring), b))) continue;
  L.parks.push([...p.ring, p.ring[0]]);
}

// ---------------------------------------------------------------- coastline, sea, contours
const coastWays = ways.filter((w) => w.tags?.natural === "coastline").map((w) => ({ nodes: [...w.nodes], pts: P(w.geometry) }));
let changed = true;
while (changed) {
  changed = false;
  outer: for (let i = 0; i < coastWays.length; i++) for (let j = 0; j < coastWays.length; j++) {
    if (i === j) continue; const a = coastWays[i], b = coastWays[j];
    if (a.nodes[a.nodes.length - 1] === b.nodes[0]) { a.nodes.push(...b.nodes.slice(1)); a.pts.push(...b.pts.slice(1)); coastWays.splice(j, 1); changed = true; break outer; }
  }
}
const coastRuns = coastWays.flatMap((c) => G.clipToRect(c.pts, RECT)).sort((a, b) => G.len(b) - G.len(a));
for (const run of coastRuns) L.coast.push(...G.clip(run, gridFp, -1, 2));
// segment grid over the FULL coastline (not just the clipped part) so the side test is right everywhere
const coastSegs = new Map(), SEGCELL = 150, segKey = (ix, iy) => ix + "," + iy;
for (const c of coastWays) for (let i = 1; i < c.pts.length; i++) {
  const a = c.pts[i - 1], b = c.pts[i];
  const x0 = Math.floor(Math.min(a[0], b[0]) / SEGCELL), x1 = Math.floor(Math.max(a[0], b[0]) / SEGCELL);
  const y0 = Math.floor(Math.min(a[1], b[1]) / SEGCELL), y1 = Math.floor(Math.max(a[1], b[1]) / SEGCELL);
  for (let ix = x0; ix <= x1; ix++) for (let iy = y0; iy <= y1; iy++) { const k = segKey(ix, iy); if (!coastSegs.has(k)) coastSegs.set(k, []); coastSegs.get(k).push([a, b]); }
}
/** Signed distance to the coastline: > 0 at sea (right of the OSM coastline direction), < 0 on land. */
function seaDistance(p) {
  const cx = Math.floor(p[0] / SEGCELL), cy = Math.floor(p[1] / SEGCELL);
  let best = Infinity, sign = -1;
  for (let R = 0; R < 60; R++) {
    for (let ix = cx - R; ix <= cx + R; ix++) for (let iy = cy - R; iy <= cy + R; iy++) {
      if (Math.max(Math.abs(ix - cx), Math.abs(iy - cy)) !== R) continue;
      for (const [a, b] of coastSegs.get(segKey(ix, iy)) || []) {
        const dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy || 1e-9;
        const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L2));
        const qx = a[0] + dx * t, qy = a[1] + dy * t, d = Math.hypot(p[0] - qx, p[1] - qy);
        if (d < best - 1e-6) { best = d; sign = dx * (p[1] - a[1]) - dy * (p[0] - a[0]) < 0 ? 1 : -1; }
      }
    }
    if (best < (R - 1) * SEGCELL) break;
  }
  return isFinite(best) ? sign * best : -1e9;
}
let mask = null;
if (coastSegs.size) {
  const W = Math.ceil((RECT.x1 - RECT.x0) / C.MASK_CELL), H = Math.ceil((RECT.y1 - RECT.y0) / C.MASK_CELL);
  // coarse pass (64 m), then exact tests only for pixels whose coarse cell is near the coast
  const CC = 64, cw = Math.ceil((RECT.x1 - RECT.x0) / CC) + 1, ch = Math.ceil((RECT.y1 - RECT.y0) / CC) + 1;
  const coarse = new Float32Array(cw * ch);
  for (let j = 0; j < ch; j++) for (let i = 0; i < cw; i++) coarse[j * cw + i] = seaDistance([RECT.x0 + (i + 0.5) * CC, RECT.y1 - (j + 0.5) * CC]);
  const runs = []; let cur = -1, n = 0, seaPx = 0;
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const px = RECT.x0 + (i + 0.5) * C.MASK_CELL, py = RECT.y1 - (j + 0.5) * C.MASK_CELL;
    const cd = coarse[Math.min(ch - 1, Math.floor((RECT.y1 - py) / CC)) * cw + Math.min(cw - 1, Math.floor((px - RECT.x0) / CC))];
    const v = (Math.abs(cd) > CC * 0.8 ? cd : seaDistance([px, py])) > 0 ? 1 : 0; // row 0 = north
    seaPx += v;
    if (v === cur) n++; else { if (n) runs.push(cur, n); cur = v; n = 1; }
  }
  runs.push(cur, n);
  mask = { w: W, h: H, runs };
  log(`land/sea mask ${W}x${H}, ${((100 * seaPx) / (W * H)).toFixed(0)}% sea`);
} else flags.push("sea: no coastline in the downloaded area");

// ---------------------------------------------------------------- surf field (CarterLabs waves)
let surf = null, surfFine = null;
if (coastSegs.size) {
  const m = C.SURF.dryMargin;
  const dryPolys = [];
  // simplified outline: junction vertices inside a chain otherwise spike the miter offset into the sea
  for (const r of roads) if (!r.bridge) dryPolys.push(...band({ ...r, pts: G.simplify(r.pts, 1.0) }, r.fpL + m, r.fpR + m));
  dryPolys.push(...clearBoxes); // residence + landmark plots
  const bake = (rect, cell, out, label, waterRange = C.SURF.waterRange) => {
    const t0 = Date.now();
    const f = buildSurfField({ coastLines: coastWays.map((c) => c.pts), rect, cell, waterRange, landRange: C.SURF.landRange, isSeaAt: (p) => seaDistance(p) > Math.max(cell * 3, 12), dryPolys });
    const file = path.join(ROOT, out);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, f.png);
    log(`surf ${label} ${f.W}x${f.H} @ ${cell} m, ${(f.waterShare * 100).toFixed(0)}% water, ${(f.dryCells * cell * cell / 1e6).toFixed(2)} km² forced dry, ${(f.png.length / 1024).toFixed(0)} KB (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
    if (!f.seeds) flags.push(`surf (${label}): no open-sea pixel found on its edge, waves will be missing there`);
    return { ...f, url: "/" + out.replace(/^public\//, "") + "?v=" + Date.now().toString(36) };
  };
  surf = bake(RECT, C.SURF.cell, C.SURF.out, "city");
  // where a promenade/footpath edge IS the shore, draw it as the coastline (crisp seawall line)
  const keepFp = [];
  for (const run of L.footpath) {
    const mid = run[Math.floor(run.length / 2)];
    if (seaDistance(mid) > -(m + 6)) L.coast.push(run); else keepFp.push(run);
  }
  L.footpath = keepFp;
  const F = C.SURF.fine, hp = heroPos;
  const fr = { x0: Math.max(RECT.x0, hp[0] - F.halfSize), x1: Math.min(RECT.x1, hp[0] + F.halfSize), y0: Math.max(RECT.y0, hp[1] - F.halfSize), y1: Math.min(RECT.y1, hp[1] + F.halfSize) };
  surfFine = bake(fr, F.cell, F.out, "residence", F.waterRange);
}

// ---------------------------------------------------------------- Bandra-Worli Sea Link (procedural blueprint)
const seaLink = { lines: [], fillPos: [], fillIdx: [], label: null };
{
  const sl = ways.filter((w) => w.tags?.highway && C.SEA_LINK.match.test(w.tags.name || "")).map((w) => P(w.geometry));
  if (sl.length) {
    // longest chain = one carriageway; centreline is good enough at this scale
    let chain = sl.sort((a, b) => G.len(b) - G.len(a))[0];
    if (chain[0][1] > chain[chain.length - 1][1]) chain = [...chain].reverse(); // south (Worli) -> north (Bandra)
    chain = G.resample(G.simplify(chain, 2), 20);
    const S = C.SEA_LINK, H = S.deckHeight, hw = S.deckHalfWidth;
    const cum = [0]; for (let i = 1; i < chain.length; i++) cum.push(cum[i - 1] + G.dist(chain[i - 1], chain[i]));
    const total = cum[cum.length - 1];
    const at = (d) => { let i = cum.findIndex((c) => c >= d); if (i <= 0) i = 1; const t = (d - cum[i - 1]) / (cum[i] - cum[i - 1] || 1); const a = chain[i - 1], b = chain[i]; const u = [(b[0] - a[0]) / G.dist(a, b), (b[1] - a[1]) / G.dist(a, b)]; return [[a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], u]; };
    const Lft = G.offset(chain, hw), Rgt = G.offset(chain, -hw);
    for (let i = 1; i < chain.length; i++) {
      seaLink.lines.push([Lft[i - 1], H], [Lft[i], H], [Rgt[i - 1], H], [Rgt[i], H]);
      const b = seaLink.fillPos.length / 3;
      for (const p of [Lft[i - 1], Lft[i], Rgt[i], Rgt[i - 1]]) seaLink.fillPos.push(p[0], H - 0.2, p[1]);
      seaLink.fillIdx.push(b, b + 1, b + 2, b, b + 2, b + 3);
    }
    for (let d = 0; d <= total; d += 60) { const [c, u] = at(d), n = [-u[1], u[0]]; // piers
      for (const s2 of [hw * 0.6, -hw * 0.6]) seaLink.lines.push([[c[0] + n[0] * s2, c[1] + n[1] * s2], 0], [[c[0] + n[0] * s2, c[1] + n[1] * s2], H]); }
    for (const t of S.towers) {
      const [c, u] = at(total * t.at), n = [-u[1], u[0]];
      const P2 = (s2, along = 0) => [c[0] + n[0] * s2 + u[0] * along, c[1] + n[1] * s2 + u[1] * along];
      const fork = t.height * 0.55;
      // inverted-Y pylon: two legs from the deck edges meet, then one mast
      seaLink.lines.push([P2(hw + 2), 0], [P2(0), fork], [P2(-hw - 2), 0], [P2(0), fork], [P2(0), fork], [P2(0), t.height]);
      seaLink.lines.push([P2(hw + 2), H], [P2(-hw - 2), H]); // cross-beam under the deck
      // fanned stay cables, both directions, both edges
      const nC = 9;
      for (let k = 1; k <= nC; k++) {
        const z = fork + ((t.height - fork) * k) / (nC + 1), dAlong = (t.spanEachSide * k) / nC;
        for (const dir of [1, -1]) for (const side of [hw * 0.85, -hw * 0.85])
          seaLink.lines.push([P2(0), z], [P2(side, dir * dAlong), H]);
      }
      if (!seaLink.label || t.height > seaLink.label[1]) seaLink.label = [P2(0), t.height + 12];
    }
    log(`sea link: ${Math.round(total)} m, ${S.towers.length} towers`);
  } else flags.push("sea link: not found in OSM data (name match " + C.SEA_LINK.match + ")");
}

// ---------------------------------------------------------------- pedestrian graph + routes
const gNodes = [], gIndex = new Map(), gAdj = [];
const gKey = (p) => `${Math.round(p[0] * 2)},${Math.round(p[1] * 2)}`;
const gCell = new Map(), cellK = (p) => `${Math.floor(p[0] / 10)},${Math.floor(p[1] / 10)}`;
function gNode(p) {
  const k = gKey(p); if (gIndex.has(k)) return gIndex.get(k);
  const i = gNodes.length; gNodes.push(p); gAdj.push(new Map()); gIndex.set(k, i);
  const ck = cellK(p); if (!gCell.has(ck)) gCell.set(ck, []); gCell.get(ck).push(i);
  return i;
}
function gEdge(a, b) { const ia = gNode(a), ib = gNode(b); if (ia === ib) return; const w = G.dist(a, b); gAdj[ia].set(ib, w); gAdj[ib].set(ia, w); }
function gNearest(p, maxD, exclude) {
  let best = [Infinity, -1]; const cx = Math.floor(p[0] / 10), cy = Math.floor(p[1] / 10), R = Math.ceil(maxD / 10);
  for (let ix = cx - R; ix <= cx + R; ix++) for (let iy = cy - R; iy <= cy + R; iy++) for (const i of gCell.get(`${ix},${iy}`) || []) {
    if (exclude && exclude.has(i)) continue; const d = G.dist(p, gNodes[i]); if (d < best[0] && d <= maxD) best = [d, i];
  }
  return best[1];
}
const runEnds = [];
for (const r of roads) for (const [side, fp] of [[1, r.fpL], [-1, r.fpR]]) {
  if (fp <= 0 || G.nearestOnPolyline([0, 0], r.pts)[0] > C.GRAPH_RADIUS) continue;
  for (const run of G.clip(G.offset(r.pts, side * (r.w / 2 + Math.min(fp, 4) / 2)), gridCar, r.idx, 2)) {
    const rs = G.resample(G.simplify(run, 0.5), 5); for (let i = 1; i < rs.length; i++) gEdge(rs[i - 1], rs[i]);
    runEnds.push(rs[0], rs[rs.length - 1]);
  }
}
for (const w of pathWays) { const rs = G.resample(P(w.geometry), 5); for (let i = 1; i < rs.length; i++) gEdge(rs[i - 1], rs[i]); runEnds.push(rs[0], rs[rs.length - 1]); }
for (const e of runEnds) { const ie = gNode(e); const j = gNearest(e, 7, new Set([ie, ...gAdj[ie].keys()])); if (j >= 0) gEdge(e, gNodes[j]); }
for (const { r, c, n } of zebras) {
  const off = r.w / 2 + 2, pa = [c[0] + n[0] * off, c[1] + n[1] * off], pb = [c[0] - n[0] * off, c[1] - n[1] * off];
  const ia = gNearest(pa, 8), ib = gNearest(pb, 8); if (ia < 0 || ib < 0) continue;
  const ca = [c[0] + (n[0] * r.w) / 2, c[1] + (n[1] * r.w) / 2], cb = [c[0] - (n[0] * r.w) / 2, c[1] - (n[1] * r.w) / 2];
  gEdge(gNodes[ia], ca); gEdge(ca, cb); gEdge(cb, gNodes[ib]);
}
function dijkstra(s, t) {
  const D = new Float64Array(gNodes.length).fill(Infinity), prev = new Int32Array(gNodes.length).fill(-1), h = new G.MinHeap();
  D[s] = 0; h.push([0, s]);
  while (h.size) { const [d, u] = h.pop(); if (u === t) break; if (d > D[u]) continue; for (const [v, w] of gAdj[u]) if (d + w < D[v]) { D[v] = d + w; prev[v] = u; h.push([D[v], v]); } }
  if (!isFinite(D[t])) return null;
  const path = [t]; while (path[path.length - 1] !== s) path.push(prev[path[path.length - 1]]);
  return path.reverse();
}
const heroStart = heroLocal(MODEL_INFO.hero.entrance), heroGate = heroLocal(MODEL_INFO.hero.gate);
const gateNode = gNearest(heroGate, 150);
const routes = [];
for (const lm of placements.landmarks) {
  const dn = gNearest(lm.entrance, 300); // last stretch from the nearest footpath is drawn straight
  const path = gateNode >= 0 && dn >= 0 ? dijkstra(gateNode, dn) : null;
  if (!path) { flags.push(`route to ${lm.id}: no walkable connection found`); continue; }
  const pts = G.roundCorners(G.simplify([heroStart, heroGate, ...path.map((i) => gNodes[i]), lm.entrance], 0.8), 5, 6);
  routes.push({ to: lm.id, pts });
}
log(`pedestrian graph: ${gNodes.length} nodes; routes: ${routes.length}/${placements.landmarks.length}`);

// ---------------------------------------------------------------- pack (world shift so the hero plot centre is the origin)
const O = heroPos;
const X = (p) => +(p[0] - O[0]).toFixed(2), Z = (p) => +(-(p[1] - O[1])).toFixed(2);
const views = {}, chunks = []; let byteOffset = 0;
function addView(name, arr, type, itemSize, extra = {}) {
  const ta = type === "f32" ? Float32Array.from(arr) : Uint32Array.from(arr);
  views[name] = { type, byteOffset, length: ta.length, itemSize, ...extra };
  chunks.push(Buffer.from(ta.buffer)); byteOffset += ta.byteLength;
}
const segs2D = (runs) => { const out = []; for (const r0 of runs) { const r = r0.length > 2 ? G.simplify(r0, 0.08) : r0; for (let i = 1; i < r.length; i++) out.push(X(r[i - 1]), Z(r[i - 1]), X(r[i]), Z(r[i])); } return out; };
const LAYER_Y = { kerb: 0.06, kerbMinor: 0.06, footpath: 0.05, markings: 0.05, zebra: 0.05, paths: 0.04, rail: 0.08, parks: 0.03, coast: 0.1, contours: 0.02, kerbFar: 0.06, roadsFar: 0.05 };
for (const [k, runs] of Object.entries(L)) if (runs.length) addView("lines_" + k, segs2D(runs), "f32", 2, { y: LAYER_Y[k] });
// road surface fill
{
  const pos = [], idx = [];
  for (const r of roads) if (r.core) for (const q of band(r, 0, 0)) { const b = pos.length / 3; for (const p of q) pos.push(X(p), 0.01, Z(p)); idx.push(b, b + 1, b + 2, b, b + 2, b + 3); }
  addView("fill_roads_pos", pos, "f32", 3); addView("fill_roads_idx", idx, "u32", 1);
}
// land/sea mask (run-length encoded, row 0 = north edge of rect)
if (mask) addView("mask_water", mask.runs, "u32", 2, { w: mask.w, h: mask.h });
// sea link
if (seaLink.lines.length) {
  const out = []; for (let i = 0; i < seaLink.lines.length; i += 2) { const [a, ya] = seaLink.lines[i], [b, yb] = seaLink.lines[i + 1]; out.push(X(a), ya, Z(a), X(b), yb, Z(b)); }
  addView("lines_seaLink", out, "f32", 3);
  const fp = []; for (let i = 0; i < seaLink.fillPos.length; i += 3) fp.push(X([seaLink.fillPos[i], 0]), seaLink.fillPos[i + 1], Z([0, seaLink.fillPos[i + 2]]));
  addView("fill_seaLink_pos", fp, "f32", 3); addView("fill_seaLink_idx", seaLink.fillIdx, "u32", 1);
}
// outer city buildings: plan footprints on the ground (roof outlines without walls float at low angles)
{
  const lines = [];
  const hashF = (id) => { let h = 2166136261; for (const ch of String(id)) h = Math.imul(h ^ ch.charCodeAt(0), 16777619); return ((h >>> 0) % 1000) / 1000; };
  for (const b of cityFar) {
    const ring = b.ring.filter((p, i, a) => G.dist(p, a[(i + 1) % a.length]) > 0.6);
    if (ring.length < 3) continue;
    const t = b.tags; let h = parseFloat(t.height);
    if (!isFinite(h)) { const lv = parseFloat(t["building:levels"]); h = isFinite(lv) ? lv * C.LEVEL_HEIGHT + 1.5 : C.DEFAULT_BUILDING_HEIGHT[0] + hashF(b.id) * (C.DEFAULT_BUILDING_HEIGHT[1] - C.DEFAULT_BUILDING_HEIGHT[0]); }
    h = +Math.max(3, Math.min(h, 260)).toFixed(1);
    void h; // height kept for a future low-poly LOD
    for (let i = 0; i < ring.length; i++) { const a = ring[i], c = ring[(i + 1) % ring.length]; lines.push(X(a), 0.04, Z(a), X(c), 0.04, Z(c)); }
  }
  addView("lines_buildingsFar", lines, "f32", 3);
}
// buildings: walls + roofs (fill) and outlines (lines)
{
  const pos = [], idx = [], lines = [];
  const hash = (id) => { let h = 2166136261; for (const ch of String(id)) h = Math.imul(h ^ ch.charCodeAt(0), 16777619); return ((h >>> 0) % 1000) / 1000; };
  for (const b of cityCore) {
    let ring = b.ring.filter((p, i, a) => G.dist(p, a[(i + 1) % a.length]) > 0.2);
    if (ring.length < 3) continue;
    if (G.signedArea(ring) < 0) ring = ring.reverse();
    const t = b.tags; let h = parseFloat(t.height);
    if (!isFinite(h)) { const lv = parseFloat(t["building:levels"]); h = isFinite(lv) ? lv * C.LEVEL_HEIGHT + 1.5 : C.DEFAULT_BUILDING_HEIGHT[0] + hash(b.id) * (C.DEFAULT_BUILDING_HEIGHT[1] - C.DEFAULT_BUILDING_HEIGHT[0]); }
    h = Math.max(3, Math.min(h, 180));
    const n = ring.length, base = pos.length / 3;
    for (const p of ring) pos.push(X(p), 0, Z(p));
    for (const p of ring) pos.push(X(p), +h.toFixed(2), Z(p));
    for (let i = 0; i < n; i++) { const j = (i + 1) % n; idx.push(base + i, base + j, base + n + j, base + i, base + n + j, base + n + i); }
    const roof = earcut(ring.flatMap((p) => [p[0], p[1]])); for (const v of roof) idx.push(base + n + v);
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n, a = ring[i], c = ring[j];
      lines.push(X(a), h, Z(a), X(c), h, Z(c)); // roof outline
      lines.push(X(a), 0.02, Z(a), X(c), 0.02, Z(c)); // footprint
      const prev = ring[(i - 1 + n) % n];
      const u = [a[0] - prev[0], a[1] - prev[1]], v = [c[0] - a[0], c[1] - a[1]];
      const turn = Math.acos(Math.max(-1, Math.min(1, (u[0] * v[0] + u[1] * v[1]) / ((Math.hypot(...u) * Math.hypot(...v)) || 1))));
      if (turn > (30 * Math.PI) / 180) lines.push(X(a), 0, Z(a), X(a), h, Z(a)); // corner edge
    }
  }
  addView("fill_buildings_pos", pos, "f32", 3); addView("fill_buildings_idx", idx, "u32", 1);
  addView("lines_buildings", lines, "f32", 3);
}
// graph
addView("graph_nodes", gNodes.flatMap((p) => [X(p), Z(p)]), "f32", 2);
addView("graph_edges", gAdj.flatMap((m, i) => [...m.keys()].filter((j) => j > i).flatMap((j) => [i, j])), "u32", 2);

const T = (p, y = 0) => [X(p), y, Z(p)];
const manifest = {
  version: 1, source: "openstreetmap", attribution: "© OpenStreetMap contributors (ODbL)",
  generatedAt: new Date().toISOString(), anchor: { lat: C.HERO.lat, lon: C.HERO.lon }, bbox: C.BBOX,
  rect: { x0: X([RECT.x0, 0]), x1: X([RECT.x1, 0]), z0: Z([0, RECT.y1]), z1: Z([0, RECT.y0]) },
  coords: "three.js world, metres: x = east, y = up, z = south. Origin = hero plot centre.",
  coreRadius: C.CORE_RADIUS,
  surf: surf ? (() => {
    const pack = (f) => ({ url: f.url, size: [f.W, f.H], cellMetres: f.cell, waterRange: f.waterRange, landRange: f.landRange, extent: { x0: X([f.extent.x0, 0]), x1: X([f.extent.x1, 0]), zNorth: Z([0, f.extent.yNorth]), zSouth: Z([0, f.extent.ySouth]) } });
    return { ...pack(surf), waterRange: surf.waterRange, landRange: surf.landRange, fine: surfFine ? pack(surfFine) : null };
  })() : null,
  seaLinkLabel: seaLink.label ? T(seaLink.label[0], seaLink.label[1]) : null,
  placements: {
    hero: { model: "tourlo_hero_v01.glb", position: T(heroOrigin), rotationY: heroTheta, entrance: T(heroStart), gate: T(heroGate) },
    landmarks: placements.landmarks.map((l) => ({ id: l.id, model: l.model, category: l.category, position: T(l.origin), rotationY: l.theta, entrance: T(l.entrance), placedBy: l.how, approximate: l.approx })),
  },
  routes: routes.map((r) => {
    const pts = r.pts.map((p) => T(p, 0.35)), cum = [0];
    for (let i = 1; i < pts.length; i++) cum.push(+(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][2] - pts[i - 1][2])).toFixed(2));
    return { from: "hero", to: r.to, lengthM: cum[cum.length - 1], points: pts, cumulativeM: cum };
  }),
  counts: { roads: roads.length, buildings: city.length, buildingsDetailed: cityCore.length, zebras: zebras.length, graphNodes: gNodes.length, routes: routes.length },
  flags, bin: path.basename(C.OUT_FILE).replace(/\.json$/, ".bin"), views,
};
const outJson = path.join(ROOT, C.OUT_FILE), outBin = outJson.replace(/\.json$/, ".bin");
fs.mkdirSync(path.dirname(outJson), { recursive: true });
fs.writeFileSync(outBin, Buffer.concat(chunks));
fs.writeFileSync(outJson, JSON.stringify(manifest));
log(`wrote ${path.relative(ROOT, outJson)} (${(fs.statSync(outJson).size / 1024).toFixed(0)} KB) + .bin (${(byteOffset / 1024 / 1024).toFixed(2)} MB)`);
if (flags.length) { log("CHECK THESE:"); for (const f of flags) log("  - " + f); }
