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
export type Chapter = { id: ChapterId; vh: number; kicker: string; title: string; body: string; show: [number, number, number, number]; nav: string };

// Placeholder copy: the layout leaves room for it; final words come later.
export const CHAPTERS: Chapter[] = [
  { id: "opening", vh: 340, kicker: "TourLo", title: "South Bombay, drawn to scale.", body: "From the Sea Link to Churchgate, every street, every seawall, every block.", show: [-1, -0.5, 0.05, 0.14], nav: "Opening" },
  { id: "intro-approach", vh: 120, kicker: "The residence", title: "A tower on Marine Drive.", body: "Twenty-four floors facing the Arabian Sea, wrapped in continuous balconies.", show: [0.28, 0.45, 0.8, 0.94], nav: "Residence" },
  { id: "intro-entrance", vh: 120, kicker: "Arrival", title: "Off the promenade, into the porch.", body: "A drop-off canopy and a gated court between the sea road and the lobby.", show: [0.3, 0.47, 0.8, 0.94], nav: "Arrival" },
  { id: "intro-podium", vh: 120, kicker: "The plan", title: "One building, read like a drawing.", body: "Podium, tower and crown: every line on this page is the real building.", show: [0.3, 0.47, 0.8, 0.94], nav: "Plan" },
  { id: "flat-search", vh: 150, kicker: "Find a home", title: "Choose by block, not by number.", body: "Select a part of the building to see what it holds.", show: [0.32, 0.5, 0.86, 0.97], nav: "Find a home" },
  { id: "neighbourhood", vh: 160, kicker: "Around you", title: "The city at walking distance.", body: "Hospitals, stations, schools and the waterfront, placed where they really are.", show: [0.4, 0.56, 0.9, 0.99], nav: "Neighbourhood" },
  { id: "connectivity", vh: 220, kicker: "Connectivity", title: "From your door to the station.", body: "Walk the actual route: footpaths, crossings and corners, measured on the map.", show: [0.22, 0.38, 2, 3], nav: "Connectivity" },
];

const D = (deg: number) => deg;
