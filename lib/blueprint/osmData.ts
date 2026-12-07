// Loads the OSM scene data written by `npm run osm` (manifest JSON + one binary buffer).

export type Vec3 = [number, number, number];
export type Placement = { model: string; position: Vec3; rotationY: number; entrance: Vec3 };
export type LandmarkPlacement = Placement & { id: string; category: string; placedBy: string; approximate: boolean };
export type SurfField = { url: string; size: [number, number]; cellMetres: number; waterRange?: number; landRange?: number; extent: { x0: number; x1: number; zNorth: number; zSouth: number } };
export type Route = { from: string; to: string; lengthM: number; points: Vec3[]; cumulativeM: number[] };

type View = { type: "f32" | "u32"; byteOffset: number; length: number; itemSize: number; y?: number; w?: number; h?: number };
type Manifest = {
  version: number;
  attribution: string;
  generatedAt: string;
  rect: { x0: number; x1: number; z0: number; z1: number };
  coreRadius: number;
  surf: (SurfField & { waterRange: number; landRange: number; fine: SurfField | null }) | null;
  seaLinkLabel: Vec3 | null;
  placements: { hero: Placement & { gate: Vec3 }; landmarks: LandmarkPlacement[] };
  routes: Route[];
  counts: Record<string, number>;
  flags: string[];
  bin: string;
  views: Record<string, View>;
};

export type OsmScene = Omit<Manifest, "views"> & {
  lines2D: Record<string, { data: Float32Array; y: number }>;
  buildingLines: Float32Array | null;
  buildingLinesFar: Float32Array | null;
  seaLinkLines: Float32Array | null;
  /** Land/sea mask, 1 byte per pixel (255 = sea), row 0 = north edge of rect. */
  waterMask: { data: Uint8Array; w: number; h: number } | null;
  fills: Record<string, { position: Float32Array; index: Uint32Array }>;
  graph: { nodes: Float32Array; edges: Uint32Array } | null;
};

export const OSM_MANIFEST_URL = "/data/osm/south-bombay.json";

export async function loadOsmScene(url = OSM_MANIFEST_URL): Promise<OsmScene | null> {
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) return null;
  const m = (await res.json()) as Manifest;
  const binRes = await fetch(url.replace(/[^/]+$/, m.bin), { cache: "no-store" });
  if (!binRes.ok) return null;
  const buf = await binRes.arrayBuffer();
  const get = (name: string) => {
    const v = m.views[name];
    if (!v || !v.length) return null;
    return v.type === "f32" ? new Float32Array(buf, v.byteOffset, v.length) : new Uint32Array(buf, v.byteOffset, v.length);
  };
  const lines2D: OsmScene["lines2D"] = {};
  for (const [name, v] of Object.entries(m.views)) {
    if (name.startsWith("lines_") && v.itemSize === 2 && v.length) lines2D[name.slice(6)] = { data: get(name) as Float32Array, y: v.y ?? 0 };
  }
  const fills: OsmScene["fills"] = {};
  for (const key of ["roads", "buildings", "seaLink"]) {
    const position = get(`fill_${key}_pos`) as Float32Array | null;
    const index = get(`fill_${key}_idx`) as Uint32Array | null;
    if (position && index) fills[key] = { position, index };
  }
  let waterMask: OsmScene["waterMask"] = null;
  const mv = m.views.mask_water, runs = get("mask_water") as Uint32Array | null;
  if (mv && runs && mv.w && mv.h) {
    const data = new Uint8Array(mv.w * mv.h);
    for (let i = 0, o = 0; i < runs.length; i += 2) { if (runs[i]) data.fill(255, o, o + runs[i + 1]); o += runs[i + 1]; }
    waterMask = { data, w: mv.w, h: mv.h };
  }
  const nodes = get("graph_nodes") as Float32Array | null;
  const edges = get("graph_edges") as Uint32Array | null;
  const { views: _views, ...rest } = m;
  void _views;
  return {
    ...rest, lines2D, fills, waterMask,
    buildingLines: get("lines_buildings") as Float32Array | null,
    buildingLinesFar: get("lines_buildingsFar") as Float32Array | null,
    seaLinkLines: get("lines_seaLink") as Float32Array | null,
    graph: nodes && edges ? { nodes, edges } : null,
  };
}
