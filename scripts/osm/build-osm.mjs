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
