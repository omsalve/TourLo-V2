import * as THREE from "three";
import { LineSegments2 } from "three/examples/jsm/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/examples/jsm/lines/LineSegmentsGeometry.js";
import { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";
import { BRAND, GLOW, type LineStyle } from "./theme";

const azure = new THREE.Color(BRAND.azure);
const cyan = new THREE.Color(BRAND.cyan);
const white = new THREE.Color("#ffffff");

/** [x,z, x,z, ...] segment pairs -> [x,y,z, x,y,z, ...]. */
export function lift2D(data: Float32Array, y: number): Float32Array {
  const out = new Float32Array((data.length / 2) * 3);
  for (let i = 0, j = 0; i < data.length; i += 2, j += 3) { out[j] = data[i]; out[j + 1] = y; out[j + 2] = data[i + 1]; }
  return out;
}

/**
 * Per-vertex colours for glowing lines: a near-white core tinted by the brand gradient by height
 * (azure at grade -> cyan at the crown), pushed into HDR so only these lines pass the Bloom threshold.
 */
export function glowColors(positions: Float32Array, base: string, worldYOffset = 0): Float32Array {
  const out = new Float32Array(positions.length);
  const baseC = new THREE.Color(base), g = new THREE.Color(), c = new THREE.Color();
  for (let i = 0; i < positions.length; i += 3) {
    const t = THREE.MathUtils.clamp((positions[i + 1] + worldYOffset) / GLOW.gradientTop, 0, 1);
    g.copy(azure).lerp(cyan, THREE.MathUtils.smoothstep(t, 0, 1));
    c.copy(baseC).lerp(white, 0.15).lerp(g, GLOW.tint).multiplyScalar(GLOW.boost);
    out[i] = c.r; out[i + 1] = c.g; out[i + 2] = c.b;
  }
  return out;
}

export function makeLineMaterial(style: LineStyle, vertexColors = false): LineMaterial {
  const m = new LineMaterial({
    color: vertexColors ? 0xffffff : new THREE.Color(style.color).getHex(),
    linewidth: style.width,
    worldUnits: false,
    vertexColors,
    transparent: (style.opacity ?? 1) < 1,
    opacity: style.opacity ?? 1,
    toneMapped: false,
  });
  m.resolution.set(typeof window !== "undefined" ? window.innerWidth : 1920, typeof window !== "undefined" ? window.innerHeight : 1080);
  return m;
}

export function makeSegments(positions: Float32Array, style: LineStyle, opts: { glow?: boolean; worldYOffset?: number } = {}): LineSegments2 {
  const geo = new LineSegmentsGeometry();
  geo.setPositions(positions);
  const glow = !!opts.glow;
  if (glow) geo.setColors(glowColors(positions, style.color, opts.worldYOffset ?? 0));
  const line = new LineSegments2(geo, makeLineMaterial(style, glow));
  line.frustumCulled = true;
  return line;
}

/** Keep every LineMaterial's resolution in sync with the canvas (required for screen-space widths). */
export function syncLineResolution(root: THREE.Object3D, width: number, height: number) {
  root.traverse((o) => {
    const mat = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
    const mats = Array.isArray(mat) ? mat : mat ? [mat] : [];
    for (const m of mats) if (m instanceof LineMaterial) m.resolution.set(width, height);
  });
}
