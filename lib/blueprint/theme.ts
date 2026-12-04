// Blueprint look — one place to tune colours and line weights.
// Widths are screen pixels (LineMaterial, worldUnits = false) at devicePixelRatio 1.

export const BRAND = {
  azure: "#0068D6", // logo gradient, bottom
  cyan: "#12A8DE", // logo gradient, top
};

export const SCENE = {
  background: "#0E1116",
  fill: "#11151B", // building faces that mask hidden lines
  roadFill: "#12171E",
  seaFill: "#08121F", // water (land/sea mask): a shade bluer than land
  landFill: "#0E1116",
  ground: "#0E1116",
};

export type LineStyle = { color: string; width: number; opacity?: number; glow?: boolean };

/** Asset tiers (from the Blender files, node extras `tl_tier`). */
export const TIERS: Record<string, LineStyle> = {
  Primary: { color: "#EEF2F4", width: 1.6, glow: true },
  Secondary: { color: "#B4BEC7", width: 1.1, glow: true },
  Detail: { color: "#6F7C88", width: 0.8 },
  Annot: { color: "#3A4652", width: 0.8 },
  Xray: { color: "#39D5FF", width: 1.0 },
  Route: { color: BRAND.cyan, width: 3.2, glow: true },
};

/** Surrounding city from OpenStreetMap: quieter blue linework so the hero reads first. */
export const CITY: Record<string, LineStyle> = {
  buildings: { color: "#2D4963", width: 0.8, opacity: 0.95 },
  kerb: { color: "#58738F", width: 1.0 },
  kerbMinor: { color: "#3A526A", width: 0.8 },
  footpath: { color: "#243649", width: 0.7 },
  markings: { color: "#3B536B", width: 0.7, opacity: 0.85 },
  zebra: { color: "#4D6782", width: 0.8 },
  paths: { color: "#2A4256", width: 0.7 },
  rail: { color: "#5C7690", width: 1.0 },
  parks: { color: "#2A4A5C", width: 0.9 },
  coast: { color: "#A9C1D6", width: 1.8 },
  kerbFar: { color: "#3F5872", width: 0.8, opacity: 0.9 },
  roadsFar: { color: "#2B4257", width: 0.7, opacity: 0.85 },
  buildingsFar: { color: "#243A50", width: 0.7, opacity: 0.8 },
  seaLink: { color: "#C9D7E3", width: 1.3 },
  contours: { color: "#1D4F7C", width: 1.0, opacity: 0.9 },
  grid: { color: "#161D26", width: 0.6 },
  gridMajor: { color: "#1D2733", width: 0.8 },
};

/** Glow: lines whose style has glow:true are pushed above 1.0 (HDR) and picked up by Bloom; nothing else is. */
export const GLOW = {
  boost: 1.75, // HDR multiplier for glowing cores
  tint: 0.38, // how much of the brand gradient tints the core (0 = white)
  gradientTop: 106, // metres: the height that reaches full cyan
  bloom: { intensity: 0.85, threshold: 1.0, smoothing: 0.15, radius: 0.62 },
};
