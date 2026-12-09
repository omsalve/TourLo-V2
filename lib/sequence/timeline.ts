// The scroll sequence: chapters (HTML sections) and camera keyframes on one timeline.
// Timeline unit = one chapter index: chapter i spans t in [i, i+1].
// Every shot is an orbit around a target, built from the real geography in the OSM data,
// so the sequence follows the map if the hero or a landmark moves.
import type { OsmScene, Vec3 } from "@/lib/blueprint/osmData";

export type Shot = {
  target: Vec3;
  dist: number;       // metres from target
  az: number;         // degrees; 0 = camera south of the target looking north, 90 = camera east
  el: number;         // degrees above the horizon (negative = looking up from below)
  fov: number;        // vertical fov, degrees
  roll?: number;      // degrees, banking
  shiftX?: number;    // lens shift, fraction of the viewport (+ moves the subject right)
  shiftY?: number;    // + moves the subject up
};
export type Ease = "inOutCubic" | "inOutQuart" | "outCubic" | "inOutSine" | "linear";
export type Key = { t: number; shot: Shot; ease?: Ease; arc?: number }; // ease/arc apply to the segment that ENDS at this key

export type ChapterId = "opening" | "intro-approach" | "intro-entrance" | "intro-podium" | "flat-search" | "neighbourhood" | "connectivity";
/** show: local chapter fractions [fade-in start, in end, fade-out start, out end] for the copy. */
export type Chapter = { id: ChapterId; vh: number; kicker: string; title: string; body: string; show: [number, number, number, number]; nav: string; feature?: { slug: string; cta: string } };

// Narrative: pitched to real estate developers. Every chapter shows a TourLo capability on the demo
// tower and says what it does for their sales. The tower is an illustrative demo project.
export const CHAPTERS: Chapter[] = [
  { id: "opening", vh: 340, kicker: "TourLo for real estate developers",
    title: "Sell it before the first slab is poured.",
    body: "TourLo turns your drawings into a real-time, photoreal world on Unreal Engine 5, set inside the real city around your site.",
    show: [-1, -0.5, 0.05, 0.14], nav: "Opening" },
  { id: "intro-approach", vh: 120, kicker: "The platform",
    title: "This page is the drawing. TourLo is the building.",
    body: "Everything here is linework. In TourLo the same tower is photoreal, lit and explorable, running live rather than playing back a rendered film.",
    show: [0.28, 0.45, 0.8, 0.94], nav: "Platform", feature: { slug: "photoreal", cta: "See it photoreal" } },
  { id: "intro-entrance", vh: 120, kicker: "The experience",
    title: "Let buyers arrive before it exists.",
    body: "From the street, through the drop-off and into the lobby, at the buyer's own pace, with your sales team guiding the walk.",
    show: [0.3, 0.47, 0.8, 0.94], nav: "Experience", feature: { slug: "walkthrough", cta: "Take the walkthrough" } },
  { id: "intro-podium", vh: 120, kicker: "Built from your plans",
    title: "From your architect's files to true scale.",
    body: "We build the project from your drawings, podium to crown, so what buyers explore is the building you will actually deliver.",
    show: [0.3, 0.47, 0.8, 0.94], nav: "Your plans", feature: { slug: "build", cta: "See how we build it" } },
  { id: "flat-search", vh: 150, kicker: "Inventory",
    title: "Put your inventory on the building itself.",
    body: "Buyers choose by block and see where it sits, what it faces and what is still open, instead of decoding a price sheet.",
    show: [0.32, 0.5, 0.86, 0.97], nav: "Inventory", feature: { slug: "inventory", cta: "Explore the inventory" } },
  { id: "neighbourhood", vh: 160, kicker: "Location",
    title: "Sell the address, not just the floor plan.",
    body: "Hospitals, stations, schools and the seafront, mapped where they really are, so the location makes its own case.",
    show: [0.4, 0.56, 0.9, 0.99], nav: "Location", feature: { slug: "location", cta: "Explore the neighbourhood" } },
  { id: "connectivity", vh: 220, kicker: "Connectivity",
    title: "Show every minute you promise.",
    body: "Routes drawn from your actual gate along real streets and crossings, so a claim in the brochure becomes something buyers can see.",
    show: [0.22, 0.38, 2, 3], nav: "Connectivity", feature: { slug: "connectivity", cta: "Trace every route" } },
];

const D = (deg: number) => deg;

/** Builds the camera keys from the scene data (falls back to the schematic layout without OSM). */
export function buildKeys(osm: OsmScene | null) {
  const hero = osm?.placements.hero;
  const heroPos: Vec3 = hero?.position ?? [0, 0, 0];
  const rotY = hero?.rotationY ?? 0;
  // the residence faces its sea road: model front is -x, rotated by rotY (CCW from above)
  const front: [number, number] = [-Math.cos(rotY), Math.sin(rotY)]; // in three.js x/z
  const frontAz = (Math.atan2(front[0], front[1]) * 180) / Math.PI;    // camera on the sea side
  const ent = hero?.entrance ?? [-21.6, 0, 0];
  const rect = osm?.rect ?? { x0: -1500, x1: 1500, z0: -12000, z1: 900 };
  const mid: Vec3 = [(rect.x0 + rect.x1) / 2, 0, (rect.z0 + rect.z1) / 2];
  const seaLink: Vec3 = osm?.seaLinkLabel ? [osm.seaLinkLabel[0], 30, osm.seaLinkLabel[2]] : [-700, 30, -11600];
  const lms = osm?.placements.landmarks ?? [];
  const lmCentre: Vec3 = lms.length
    ? [lms.reduce((s, l) => s + l.position[0], heroPos[0]) / (lms.length + 1), 0, lms.reduce((s, l) => s + l.position[2], heroPos[2]) / (lms.length + 1)]
    : [300, 0, -300];
  const route = osm?.routes.find((r) => r.to === "churchgate_station") ?? osm?.routes[0] ?? null;
  const rp = route?.points ?? [ent, [640, 0, 30]];
  const rx = rp.map((p) => p[0]), rz = rp.map((p) => p[2]);
  const routeCentre: Vec3 = [(Math.min(...rx) + Math.max(...rx)) / 2, 0, (Math.min(...rz) + Math.max(...rz)) / 2];
  const routeSpan = Math.max(Math.max(...rx) - Math.min(...rx), Math.max(...rz) - Math.min(...rz), 200);
  const routeAt = (f: number): Vec3 => { const q = rp[Math.min(rp.length - 1, Math.floor(rp.length * f))]; return [q[0], 0, q[2]]; };
  const coastMid: Vec3 = [mid[0] - 400, 0, rect.z0 * 0.5]; // Worli / Haji Ali stretch
  const H = (y: number): Vec3 => [heroPos[0], y, heroPos[2]];

  const S = {
    // the whole strip, coastline running across the frame, sea at the bottom, north on the left
    overhead: { target: [-950, 0, mid[2] - 300] as Vec3, dist: 15400, az: D(268), el: D(70), fov: 34 },
    // low over the water north of the Sea Link, its towers against the city
    seaLinkLow: { target: seaLink, dist: 1350, az: D(205), el: D(9), fov: 30, roll: -3 },
    // banked sweep south along Worli and Haji Ali, camera over the sea
    coastSweep: { target: coastMid, dist: 4600, az: D(250), el: D(26), fov: 38, roll: -7 },
    // from Malabar Hill across Back Bay to the necklace and the residence
    backBay: { target: [heroPos[0] - 450, 0, heroPos[2] - 350] as Vec3, dist: 2800, az: D(222), el: D(32), fov: 34, roll: -2 },
    // push in wide, then settle long: a reverse dolly-zoom, the city swells behind the tower
    push: { target: H(46), dist: 340, az: frontAz + 20, el: D(14), fov: 46 },
    settle: { target: H(46), dist: 470, az: frontAz + 8, el: D(10), fov: 30 },
    // intro: subject framed right (desktop copy sits left)
    approach: { target: H(46), dist: 360, az: frontAz - 24, el: D(9), fov: 30, shiftX: 0.3 },
    entrance: { target: [ent[0], 9, ent[2]] as Vec3, dist: 140, az: frontAz + 36, el: D(10), fov: 34, shiftX: 0.28 },
    podium: { target: H(30), dist: 360, az: frontAz - 60, el: D(40), fov: 30, shiftX: 0.26 },
    // flat search: eye level on the promenade, then a slow tilt up the tower
    streetLow: { target: H(20), dist: 110, az: frontAz - 10, el: D(-9), fov: 44, shiftX: 0.24 },
    streetTilt: { target: H(78), dist: 130, az: frontAz + 6, el: D(-33), fov: 46, shiftX: 0.24 },
    // neighbourhood: pull back over the city, slow orbit
    hoodA: { target: lmCentre, dist: 2500, az: frontAz - 40, el: D(40), fov: 34, shiftX: 0.2 },
    hoodB: { target: lmCentre, dist: 2200, az: frontAz - 85, el: D(47), fov: 34, shiftX: 0.2 },
    // connectivity: low at the door, follow the line as it draws, widen to the whole route
    door: { target: [ent[0], 2, ent[2]] as Vec3, dist: 80, az: frontAz + 40, el: D(24), fov: 38, shiftX: 0.2 },
    follow: { target: routeAt(0.55), dist: 560, az: frontAz + 70, el: D(42), fov: 36, shiftX: 0.2 },
    widen: { target: routeCentre, dist: Math.max(900, routeSpan * 2.2), az: frontAz + 100, el: D(58), fov: 34, shiftX: 0.2 },
  } satisfies Record<string, Shot>;

  const keys: Key[] = [
    { t: 0.0, shot: S.overhead },
    { t: 0.07, shot: S.overhead },                                   // hold: read the whole city
    { t: 0.33, shot: S.seaLinkLow, ease: "inOutQuart", arc: 0.15 },  // dive to the Sea Link towers
    { t: 0.56, shot: S.coastSweep, ease: "inOutCubic", arc: 0.2 },   // banked sweep down the coast
    { t: 0.75, shot: S.backBay, ease: "inOutCubic" },               // across Back Bay
    { t: 0.92, shot: S.push, ease: "inOutQuart" },                  // push to the residence
    { t: 1.0, shot: S.settle, ease: "outCubic" },                   // reverse dolly-zoom settle (ripple fires here)
    { t: 1.45, shot: S.approach, ease: "inOutCubic" },
    { t: 1.75, shot: S.approach },
    { t: 2.45, shot: S.entrance, ease: "inOutCubic", arc: 0.1 },    // small orbit to the entrance
    { t: 2.75, shot: S.entrance },
    { t: 3.45, shot: S.podium, ease: "inOutCubic", arc: 0.12 },
    { t: 3.75, shot: S.podium },
    { t: 4.4, shot: S.streetLow, ease: "inOutQuart" },              // drop to street level
    { t: 4.95, shot: S.streetTilt, ease: "inOutSine" },             // slow tilt up the tower
    { t: 5.55, shot: S.hoodA, ease: "inOutQuart", arc: 0.15 },      // pull back to reveal the neighbourhood
    { t: 6.0, shot: S.hoodB, ease: "inOutSine" },                   // slow orbit
    { t: 6.25, shot: S.door, ease: "inOutQuart" },                  // down to the actual door
    { t: 6.72, shot: S.follow, ease: "inOutSine" },                 // follow the route as it draws
    { t: 7.0, shot: S.widen, ease: "inOutCubic" },                  // the whole connection reads
  ];
  return { keys, routeId: route?.to ?? null };
}

/** Story cues read by the scene. */
export const CUES = {
  ripple: 0.965,                 // ripple fires once when the opening settles
  hoodGlow: [5.15, 6.1] as const, // landmarks light up
  route: [6.28, 6.85] as const,   // route draws from the door to the destination
};
