// Shared scroll state for the sequence, outside React so the camera and the copy can read it
// every frame without re-rendering.
import { CHAPTERS } from "./timeline";

export const TOTAL_VH = CHAPTERS.reduce((s, c) => s + c.vh, 0);
const CUM = CHAPTERS.reduce<number[]>((a, c) => (a.push(a[a.length - 1] + c.vh), a), [0]);

export const seq = {
  raw: 0,       // timeline position from the scroll (chapter units, 0..CHAPTERS.length)
  t: 0,         // damped position the camera is at
  velocity: 0,  // chapters per second, smoothed
  altitude: 0,  // camera height, metres (HUD readout)
  heading: 0,   // camera heading, degrees from north (HUD readout)
};

/** Maps a page scroll (px) to the timeline: chapter i spans its share of the page. */
export function scrollToTimeline(scrollY: number, viewportH: number) {
  const scrollable = Math.max(1, (TOTAL_VH / 100 - 1) * viewportH);
  const vh = Math.min(1, Math.max(0, scrollY / scrollable)) * TOTAL_VH;
  for (let i = 0; i < CHAPTERS.length; i++) {
    if (vh <= CUM[i + 1]) return i + (vh - CUM[i]) / CHAPTERS[i].vh;
  }
  return CHAPTERS.length;
}

/** Scroll position (px) for a timeline position: used by the chapter nav. */
export function timelineToScroll(t: number, viewportH: number) {
  const i = Math.min(CHAPTERS.length - 1, Math.max(0, Math.floor(t)));
  const vh = CUM[i] + (t - i) * CHAPTERS[i].vh;
  return (vh / TOTAL_VH) * (TOTAL_VH / 100 - 1) * viewportH;
}

export const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
export const smooth = (a: number, b: number, x: number) => { const u = clamp01((x - a) / (b - a)); return u * u * (3 - 2 * u); };

/** Lenis instance, set by SmoothScroll; the chapter nav uses it to jump. */
export const scroller: { current: { scrollTo: (y: number, o?: { duration?: number; easing?: (t: number) => number }) => void; stop: () => void; start: () => void } | null } = { current: null };
