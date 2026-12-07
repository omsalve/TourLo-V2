"use client";

/**
 * Surf + ground plane, ported from CarterLabs (components/hero/surf-layer.ts).
 *
 * The textures are distance fields baked from the OSM coastline by `npm run osm`
 * (scripts/osm/surf-field.mjs): metres offshore, swell exposure, metres inland. Every road,
 * footpath and plot we draw was baked in as dry ground, so surf never runs onto them.
 * Two fields: the whole city at 8 m, and a sharp 2.5 m one around the residence for close-ups.
 * The shader turns it into swell lines travelling shoreward, whitewater where they
 * break and a swash line that breathes on the shore. Sheltered water stays flat
 * because the field says so. Same maths and constants as CarterLabs; TourLo's
 * blueprint palette, and the plane also paints land/sea so it replaces the flat mask.
 *
 * Ripple: a wave of light runs out from a point (the hero entrance). Where its ring
 * crosses the shore the surf catches it; on land it only lifts the blueprint a touch,
 * then fades with distance.
 */
import { useEffect, useMemo, useRef, type MutableRefObject } from "react";
import * as THREE from "three";
import { useFrame, useLoader } from "@react-three/fiber";
import type { OsmScene } from "@/lib/blueprint/osmData";
import { BRAND, SCENE } from "@/lib/blueprint/theme";

export type RippleState = { start: number | null; origin: [number, number]; reach: number; duration: number };

const VERT = /* glsl */ `
varying vec3 vWorld;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vWorld = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

const FRAG = /* glsl */ `
precision highp float;
uniform sampler2D uField;      // whole city
uniform sampler2D uFieldFine;  // around the residence
uniform vec4 uExt;             // x0, x1, zNorth, zSouth (world) of uField
uniform vec4 uExtFine;
uniform float uHasFine;
uniform float uTime;
uniform float uWaterRange;
uniform float uLandRange;
uniform float uWaterRangeFine;
uniform float uLandRangeFine;
uniform vec3 uWave;        // wave of light: origin (world x, north) + radius
uniform float uWaveGain;
uniform float uWaveWidth;
uniform float uSurf;       // overall surf strength
uniform vec3 uLand;
uniform vec3 uSea;
uniform vec3 uSwellCol;
uniform vec3 uFoamCol;
varying vec3 vWorld;

vec2 fieldUv(vec4 e) { return vec2((vWorld.x - e.x) / (e.y - e.x), (e.w - vWorld.z) / (e.w - e.z)); }

vec3 permute(vec3 x) { return mod(((x * 34.0) + 1.0) * x, 289.0); }
float snoise(vec2 v) {
  const vec4 C = vec4(0.211324865405187, 0.366025403784439, -0.577350269189626, 0.024390243902439);
  vec2 i = floor(v + dot(v, C.yy));
  vec2 x0 = v - i + dot(i, C.xx);
  vec2 i1 = (x0.x > x0.y) ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
  vec4 x12 = x0.xyxy + C.xxzz;
  x12.xy -= i1;
  i = mod(i, 289.0);
  vec3 p = permute(permute(i.y + vec3(0.0, i1.y, 1.0)) + i.x + vec3(0.0, i1.x, 1.0));
  vec3 m = max(0.5 - vec3(dot(x0, x0), dot(x12.xy, x12.xy), dot(x12.zw, x12.zw)), 0.0);
  m = m * m; m = m * m;
  vec3 x = 2.0 * fract(p * C.www) - 1.0;
  vec3 h = abs(x) - 0.5;
  vec3 ox = floor(x + 0.5);
  vec3 a0 = x - ox;
  m *= 1.79284291400159 - 0.85373472095314 * (a0 * a0 + h * h);
  vec3 g;
  g.x = a0.x * x0.x + h.x * x0.y;
  g.yz = a0.yz * x12.xz + h.yz * x12.yw;
  return 130.0 * dot(m, g);
}

void main() {
  vec2 uvC = fieldUv(uExt), uvF = fieldUv(uExtFine);
  // decode each field with its own range; the fine one saturates at uWaterRangeFine, beyond that the city field takes over
  vec3 fc = texture2D(uField, uvC).rgb;
  float dw = fc.r * uWaterRange;   // metres offshore
  float dl = fc.b * uLandRange;    // metres inland
  float expo = fc.g;
  if (uHasFine > 0.5) {
    vec2 k = smoothstep(0.0, 0.04, uvF) * smoothstep(0.0, 0.04, 1.0 - uvF);
    float wf = k.x * k.y;
    if (wf > 0.0) {
      vec3 ff = texture2D(uFieldFine, clamp(uvF, 0.0, 1.0)).rgb;
      float dwF = ff.r * uWaterRangeFine;
      dwF = dwF < uWaterRangeFine * 0.97 ? dwF : max(dwF, dw);
      dw = mix(dw, dwF, wf);
      dl = mix(dl, ff.b * uLandRangeFine, wf);
      expo = mix(expo, ff.g, wf);
    }
  }
  float sd = dw - dl;
  vec2 p = vec2(vWorld.x, -vWorld.z); // world metres, y = north
  float t = uTime;

  // the ring of the wave of light (shared by land and sea)
  float ring = (distance(p, uWave.xy) - uWave.z) / uWaveWidth;
  float ringK = uWaveGain * exp(-ring * ring);

  if (sd < 0.0) {
    // land: the blueprint lifts a touch as the ring passes, fading with distance
    float lift = ringK * 0.16 * exp(-uWave.z / 1300.0);
    gl_FragColor = vec4(uLand + uFoamCol * lift, 1.0);
    return;
  }

  // Swell: long crests travelling shoreward, bent gently by slow large-scale noise.
  float bend = snoise(p * 0.0017 + vec2(0.0, t * 0.01));
  float ripple = snoise(p * 0.0068 - vec2(t * 0.024, 0.0));
  float phase = dw / 92.0 + bend * 0.26 + ripple * 0.05 + t * 0.12;
  float s = fract(phase);
  float wave = floor(phase);

  // steep shoreward face, long soft back
  float crest = smoothstep(0.0, 0.045, s) * (1.0 - smoothstep(0.045, 0.34, s));
  crest *= crest;
  // each wave breaks in its own places along the shore
  float sets = smoothstep(-0.35, 0.55, snoise(p * 0.0048 + vec2(wave * 1.73, wave * 0.61 + t * 0.008)));
  // dissolve crests that get finer than a pixel toward the horizon
  float aa = 1.0 - smoothstep(0.06, 0.24, fwidth(phase));

  float swellZone = smoothstep(560.0, 180.0, dw);
  // narrower than CarterLabs (115 m, beaches): Marine Drive is deep water against a seawall
  float surfZone = smoothstep(42.0, 5.0, dw);
  float swell = crest * sets * aa * expo * swellZone * (0.3 + 0.7 * surfZone);

  // Whitewater: foam streaks lying along the shore, dragged in behind each breaker.
  float streak = snoise(vec2(dw * 0.11 - t * 0.55, 0.0) + p * 0.009);
  float churn = snoise(p * 0.045 + vec2(t * 0.12, -t * 0.05));
  float trail = smoothstep(0.0, 0.04, s) * (1.0 - smoothstep(0.04, 0.62, s));
  // extra fine breakup so the whitewater reads as streaks, not a sheet, at street-level distances
  float lace = 0.55 + 0.45 * snoise(p * 0.11 + vec2(-t * 0.35, t * 0.18));
  float foam = smoothstep(0.25, 0.9, streak * 0.55 + churn * 0.25 + 0.5) * lace * trail * surfZone * expo * aa;

  // Swash: the waterline breathing up and down the shore.
  // CarterLabs: a 10-15 m band of wet sand breathing up a beach. Marine Drive is a seawall, so this is
  // a thin slap line at the wall instead: it brightens as each wave arrives and slides 1-4 m off the wall.
  float reach = 1.0 + 3.0 * (0.5 + 0.5 * sin(t * 0.8 + bend * 3.0 + p.y * 0.0031));
  float swash = smoothstep(reach + 2.5, reach, sd) * smoothstep(0.0, 0.8, sd);
  swash *= (0.25 + 0.75 * smoothstep(0.55, 1.0, fract(dw / 92.0 + bend * 0.26 + t * 0.12)));
  swash *= (0.2 + 0.8 * expo) * (0.75 + 0.25 * churn);

  // Shallow water carries a little light.
  float shallow = smoothstep(260.0, 0.0, dw) * (0.25 + 0.75 * expo) * step(0.0, sd);

  // The wave of light where its ring crosses the nearshore water.
  float glint = ringK * (1.0 - smoothstep(10.0, 240.0, dw)) * (0.4 + 0.6 * expo);

  // foam/swash weights reduced from CarterLabs (0.34/0.52): the camera gets much closer here
  float a = swell * 0.58 + foam * 0.2 + swash * 0.32 + shallow * 0.03;
  a += glint * (0.2 + 0.9 * swash + 0.7 * foam + 0.5 * crest * surfZone);
  vec2 edge = smoothstep(0.0, 0.012, uvC) * smoothstep(0.0, 0.012, 1.0 - uvC);
  a = clamp(a, 0.0, 0.85 + 0.1 * glint) * uSurf * edge.x * edge.y;

  // foam near the shore, the long swell lines far out carry the brand azure
  vec3 col = mix(uSwellCol, uFoamCol, clamp(surfZone + foam + swash + glint, 0.0, 1.0));
  vec3 base = mix(uLand, uSea, smoothstep(0.0, 2.0, sd));
  gl_FragColor = vec4(base * (1.0 - a) + col * a, 1.0);
}`;

const smooth = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const easeOutCubic = (x: number) => 1 - Math.pow(1 - x, 3);

type Surf = NonNullable<OsmScene["surf"]>;
const prepTexture = (source: THREE.Texture) => {
  const tex = source.clone();
  tex.colorSpace = THREE.NoColorSpace; // data, not colour
  tex.minFilter = THREE.LinearFilter; tex.magFilter = THREE.LinearFilter; tex.generateMipmaps = false;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping; tex.needsUpdate = true;
  return tex;
};
const ext = (e: Surf["extent"]) => new THREE.Vector4(e.x0, e.x1, e.zNorth, e.zSouth);

function createSurfMesh(city: THREE.Texture, fine: THREE.Texture | null, surf: Surf) {
  const { x0, x1, zNorth, zSouth } = surf.extent;
  const material = new THREE.ShaderMaterial({
    vertexShader: VERT, fragmentShader: FRAG, depthWrite: false, toneMapped: false,
    uniforms: {
      uField: { value: prepTexture(city) }, uFieldFine: { value: fine ? prepTexture(fine) : prepTexture(city) },
      uExt: { value: ext(surf.extent) }, uExtFine: { value: surf.fine ? ext(surf.fine.extent) : new THREE.Vector4(0, 1, 0, 1) },
      uHasFine: { value: fine && surf.fine ? 1 : 0 }, uTime: { value: 0 },
      uWaterRange: { value: surf.waterRange }, uLandRange: { value: surf.landRange },
      uWaterRangeFine: { value: surf.fine?.waterRange ?? surf.waterRange }, uLandRangeFine: { value: surf.fine?.landRange ?? surf.landRange },
      uWave: { value: new THREE.Vector3() }, uWaveGain: { value: 0 }, uWaveWidth: { value: 110 },
      uSurf: { value: 0.62 },
      uLand: { value: new THREE.Color(SCENE.landFill) }, uSea: { value: new THREE.Color(SCENE.seaFill) },
      uSwellCol: { value: new THREE.Color(BRAND.azure).multiplyScalar(0.75) },
      uFoamCol: { value: new THREE.Color("#CFEAF6") },
    },
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(x1 - x0, zSouth - zNorth), material);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.set((x0 + x1) / 2, -0.08, (zNorth + zSouth) / 2);
  mesh.renderOrder = -1;
  mesh.name = "surf_ground";
  return mesh;
}

export function SurfGround({ osm, ripple, visible = true }: { osm: OsmScene; ripple: MutableRefObject<RippleState>; visible?: boolean }) {
  const surf = osm.surf!;
  const urls = surf.fine ? [surf.url, surf.fine.url] : [surf.url];
  const tex = useLoader(THREE.TextureLoader, urls);
  const mesh = useMemo(() => createSurfMesh(tex[0], tex[1] ?? null, surf), [tex, surf]);
  const mat = useRef<THREE.ShaderMaterial | null>(null);
  const reduced = useRef(false);
  useEffect(() => { mat.current = mesh.material as THREE.ShaderMaterial; }, [mesh]);
  useEffect(() => { reduced.current = window.matchMedia("(prefers-reduced-motion: reduce)").matches; }, []);

  useFrame(({ clock }) => {
    const m = mat.current; if (!m) return;
    const u = m.uniforms;
    u.uTime.value = reduced.current ? 21.5 : clock.elapsedTime;
    const r = ripple.current;
    const w = r.start === null ? 1 : (performance.now() - r.start) / (r.duration * 1000);
    if (w >= 1) { u.uWaveGain.value = 0; return; }
    (u.uWave.value as THREE.Vector3).set(r.origin[0], -r.origin[1], r.reach * easeOutCubic(w)); // origin is (x, z)
    u.uWaveGain.value = smooth(0, 0.05, w) * (1 - smooth(0.35, 1, w));
  });

  return <primitive object={mesh} visible={visible} />;
}
