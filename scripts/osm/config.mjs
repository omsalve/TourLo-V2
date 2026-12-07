// TourLo OSM build config — everything here is safe to edit.
// Coordinates are WGS84 (lat, lon). The scene's world origin (0,0,0) is the hero anchor.

// Where the fictional hero residence stands. The script swaps out the nearest existing
// building footprint on the Marine Drive frontage and places the hero on it, facing the sea road.
// Estimate near the Marine Drive / Veer Nariman Road end of the frontage — move freely.
export const HERO = {
  lat: 18.9336,
  lon: 72.8236,
  // Name pattern of the road the hero entrance should face (Marine Drive is officially N.S. Bose Road).
  faceRoad: /marine drive|netaji subhash|subhash chandra bose/i,
  // Hero plot half-extents in metres (matches the Blender site: 62 x 50 m) used to clear OSM buildings.
  plot: { halfW: 31, halfD: 25 },
};

// Area pulled from OpenStreetMap (south, west, north, east): from Churchgate / Fort up the coast past
// Malabar Hill, Haji Ali and Worli to the Bandra-Worli Sea Link (~13 km x 5 km).
export const BBOX = { s: 18.9255, w: 72.7950, n: 19.0460, e: 72.8420 };

// Level of detail. Inside CORE_RADIUS of the hero: full detail (kerbs, markings, zebras, filled buildings,
// footpath network). Outside: major-road kerbs, minor roads as single lines, buildings as roof outlines.
export const CORE_RADIUS = 1700;      // metres
export const GRAPH_RADIUS = 2600;     // walkable network (routes) is built inside this radius
export const OUTER_MIN_BUILDING_AREA = 120; // m², smaller outer buildings are skipped
export const MASK_CELL = 8;           // metres per pixel of the land/sea mask

// Bandra-Worli Sea Link: drawn procedurally along its OSM centreline (OSM has no tower geometry).
// Towers are placed at fractions of the bridge length from its southern (Worli) end — gamified, adjust freely.
export const SEA_LINK = {
  match: /sea ?link/i,
  deckHeight: 22,
  deckHalfWidth: 14,
  towers: [
    { at: 0.36, height: 70, spanEachSide: 120 },  // Worli channel
    { at: 0.74, height: 128, spanEachSide: 240 }, // Bandra channel (the tall one)
  ],
};

export const OVERPASS_URLS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.private.coffee/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
];
// The area is downloaded in tiles of this size (degrees); one big query times out (HTTP 504).
// Tiles are cached in scripts/osm/.cache/tiles, so a failed run resumes where it stopped.
export const OVERPASS_TILE_DEG = 0.02; // ~2.2 km
export const OVERPASS_ROUNDS = 4;      // retry rounds over all mirrors per tile (with backoff)

// Landmarks: OSM name patterns to find the real footprint, plus a fallback position if not found.
// `front` = the model's front direction in its own file (east, north). `align` = how to rotate.
// fallback coords: Wankhede + Cathedral School from Wikipedia; others are estimates (flagged in output).
export const LANDMARKS = [
  { id: "bombay_hospital", model: "tourlo_poi_bombay_hospital_v01.glb", category: "hospital",
    match: /^bombay hospital/i, tags: ["amenity", "building", "healthcare"],
    fallback: { lat: 18.9419, lon: 72.8268, approx: true }, front: [0, -1], align: "front_to_road" },
  { id: "wr_hq_churchgate", model: "tourlo_poi_churchgate_wrhq_v01.glb", category: "transport",
    match: /western railway.*(head|hq)|churchgate.*(head|hq)/i, tags: ["building", "office"],
    fallback: { lat: 18.9344, lon: 72.8265, approx: true }, front: [0, -1], align: "front_to_road" },
  { id: "churchgate_station", model: "tourlo_poi_churchgate_station_v01.glb", category: "transport",
    match: /^churchgate$|churchgate (railway )?station/i, tags: ["railway", "public_transport", "building"],
    fallback: { lat: 18.9352, lon: 72.8272, approx: true }, front: [0, -1], align: "sheds_to_rail" },
  { id: "eros_cinema", model: "tourlo_poi_eros_cinema_v01.glb", category: "entertainment",
    match: /^eros/i, tags: ["amenity", "building"],
    fallback: { lat: 18.9340, lon: 72.8270, approx: true }, front: [-0.7071, -0.7071], align: "front_to_road" },
  { id: "wankhede_stadium", model: "tourlo_poi_wankhede_stadium_v01.glb", category: "entertainment",
    match: /wankhede/i, tags: ["leisure", "building"],
    fallback: { lat: 18.93889, lon: 72.82583, approx: false }, front: [0, -1], align: "major_axis_x" },
  { id: "cathedral_school", model: "tourlo_poi_cathedral_school_v01.glb", category: "education",
    match: /cathedral.*connon/i, tags: ["amenity", "building"],
    fallback: { lat: 18.936178, lon: 72.832825, approx: false }, front: [0, -1], align: "front_to_road" },
];

// Road classes -> blueprint cross-section (metres). India drives on the left: for one-way
// carriageways the footpath sits on the left (outer) side.
export const ROAD_CLASSES = {
  trunk:        { w: 21, fp: 4.5, lanes: 6, tier: "major" },
  primary:      { w: 18, fp: 4.0, lanes: 4, tier: "major" },
  secondary:    { w: 14, fp: 3.5, lanes: 4, tier: "major" },
  tertiary:     { w: 11, fp: 3.0, lanes: 2, tier: "minor" },
  unclassified: { w: 8,  fp: 2.5, lanes: 2, tier: "minor" },
  residential:  { w: 8,  fp: 2.5, lanes: 2, tier: "minor" },
  living_street:{ w: 6,  fp: 0,   lanes: 1, tier: "minor" },
};
for (const k of ["trunk", "primary", "secondary", "tertiary"]) ROAD_CLASSES[k + "_link"] = { ...ROAD_CLASSES[k], w: ROAD_CLASSES[k].w * 0.6, lanes: 2 };
export const PATH_CLASSES = new Set(["footway", "pedestrian", "path", "steps", "corridor"]);

export const DEFAULT_BUILDING_HEIGHT = [12, 26]; // metres, picked deterministically per building
export const LEVEL_HEIGHT = 3.3;
export const OUT_FILE = "public/data/osm/south-bombay.json";

// Surf (ported from CarterLabs): distance field baked from the coastline, animated by a shader.
export const SURF = {
  cell: 8, waterRange: 600, landRange: 60, out: "public/surf/south-bombay-surf.png",
  // second, sharper field around the residence for the close-up shots
  // waterRange 160: the 8-bit distance gets 0.6 m steps (600 m gives 2.4 m steps = visible stair-stepping up close)
  fine: { halfSize: 1800, cell: 2.5, waterRange: 160, out: "public/surf/residence-surf.png" },
  dryMargin: 1.5, // metres of extra dry ground beyond every drawn road/footpath edge
};
