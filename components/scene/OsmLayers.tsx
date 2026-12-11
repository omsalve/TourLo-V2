"use client";

import { useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import type { OsmScene, Route } from "@/lib/blueprint/osmData";
import { lift2D, makeSegments } from "@/lib/blueprint/lines";
import { patchRevealDeep } from "@/lib/blueprint/reveal";
import { CITY, SCENE, TIERS } from "@/lib/blueprint/theme";

export type LayerToggles = { buildings: boolean; roads: boolean; sea: boolean; rail: boolean; grid: boolean };

function fillMesh(position: Float32Array, index: Uint32Array, color: string, offset = 1) {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(position, 3));
  g.setIndex(new THREE.BufferAttribute(index, 1));
  const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color, polygonOffset: true, polygonOffsetFactor: offset, polygonOffsetUnits: offset, side: THREE.DoubleSide }));
  m.renderOrder = 0;
  return m;
}

/** Ground plane coloured by the land/sea mask (sea slightly deeper than land). */
function waterPlane(osm: OsmScene) {
  const m = osm.waterMask; if (!m) return null;
  const land = new THREE.Color(SCENE.landFill), sea = new THREE.Color(SCENE.seaFill);
  const toByte = (c: THREE.Color, k: "r" | "g" | "b") => Math.round(c.clone().convertLinearToSRGB()[k] * 255);
  const L = [toByte(land, "r"), toByte(land, "g"), toByte(land, "b")], S = [toByte(sea, "r"), toByte(sea, "g"), toByte(sea, "b")];
  const rgba = new Uint8Array(m.w * m.h * 4);
  for (let j = 0; j < m.h; j++) {
    const dst = (m.h - 1 - j) * m.w; // texture row 0 = south (v = 0)
    for (let i = 0; i < m.w; i++) {
      const c = m.data[j * m.w + i] ? S : L, o = (dst + i) * 4;
      rgba[o] = c[0]; rgba[o + 1] = c[1]; rgba[o + 2] = c[2]; rgba[o + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(rgba, m.w, m.h, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace; tex.magFilter = THREE.LinearFilter; tex.minFilter = THREE.LinearFilter; tex.needsUpdate = true;
  const { x0, x1, z0, z1 } = osm.rect;
  const plane = new THREE.Mesh(new THREE.PlaneGeometry(x1 - x0, z1 - z0), new THREE.MeshBasicMaterial({ map: tex, depthWrite: false }));
  plane.rotation.x = -Math.PI / 2;
  plane.position.set((x0 + x1) / 2, -0.08, (z0 + z1) / 2);
  plane.renderOrder = -1;
  return plane;
}

/** Outer-city buildings are drawn as plan footprints on the ground: roof outlines with no walls
 *  read as stray lines floating above the horizon at low camera angles. */
function flatten(lines: Float32Array, y: number) {
  const out = new Float32Array(lines);
  for (let i = 1; i < out.length; i += 3) out[i] = y;
  return out;
}

/** Blueprint grid over the map rectangle. */
function gridLines(rect: OsmScene["rect"], step: number, y: number) {
  const pts: number[] = [];
  const x0 = Math.floor(rect.x0 / step) * step, x1 = Math.ceil(rect.x1 / step) * step;
  const z0 = Math.floor(rect.z0 / step) * step, z1 = Math.ceil(rect.z1 / step) * step;
  for (let x = x0; x <= x1; x += step) pts.push(x, y, z0, x, y, z1);
  for (let z = z0; z <= z1; z += step) pts.push(x0, y, z, x1, y, z);
  return new Float32Array(pts);
}

export function OsmLayers({ osm, layers }: { osm: OsmScene; layers: LayerToggles }) {
  const objs = useMemo(() => {
    const g = (name: string, o: THREE.Object3D) => { o.name = name; return o; };
    const L = osm.lines2D;
    const line = (key: string) => (L[key] ? g(`osm_${key}`, makeSegments(lift2D(L[key].data, L[key].y), CITY[key])) : null);
    const water = osm.surf ? null : waterPlane(osm); // the surf plane paints land/sea when present
    const out = {
      grid: [g("grid_minor", makeSegments(gridLines(osm.rect, 100, -0.05), CITY.grid)), g("grid_major", makeSegments(gridLines(osm.rect, 500, -0.04), CITY.gridMajor))],
      sea: [water && g("water", water), line("coast"),
        osm.seaLinkLines && g("sea_link_lines", makeSegments(osm.seaLinkLines, CITY.seaLink)),
        osm.fills.seaLink && g("sea_link_deck", fillMesh(osm.fills.seaLink.position, osm.fills.seaLink.index, SCENE.fill, 1))],
      roads: [osm.fills.roads && g("road_fill", fillMesh(osm.fills.roads.position, osm.fills.roads.index, SCENE.roadFill, 2)),
        line("kerb"), line("kerbMinor"), line("footpath"), line("markings"), line("zebra"), line("paths"), line("parks"), line("kerbFar"), line("roadsFar")],
      rail: [line("rail")],
      buildings: [osm.fills.buildings && g("buildings_fill", fillMesh(osm.fills.buildings.position, osm.fills.buildings.index, SCENE.fill, 1)),
        osm.buildingLines && g("buildings_lines", makeSegments(osm.buildingLines, CITY.buildings)),
        osm.buildingLinesFar && g("buildings_far", makeSegments(flatten(osm.buildingLinesFar, 0.04), CITY.buildingsFar))],
    };
    // everything in the city draws in with the radial wave from the residence
    for (const list of Object.values(out)) for (const o of list) if (o) patchRevealDeep(o as THREE.Object3D, "radial");
    return out;
  }, [osm]);
  return (
    <group name="osm">
      {(Object.keys(objs) as (keyof typeof objs)[]).map((k) => (
        <group key={k} name={`layer_${k}`} visible={layers[k]}>
          {objs[k].filter(Boolean).map((o) => <primitive key={(o as THREE.Object3D).uuid} object={o as THREE.Object3D} />)}
        </group>
      ))}
    </group>
  );
}

/**
 * A route as a glowing polyline that draws on from the entrance at an even speed, led by a small
 * glowing head. `progress` (0..1, read per frame) drives it; without it the route draws itself in
 * over ~2 s when it mounts (key it by route to replay on change).
 */
export function RouteLine({ route, progress }: { route: Route; progress?: () => number }) {
  const obj = useMemo(() => {
    const p = route.points, seg: number[] = [];
    for (let i = 1; i < p.length; i++) seg.push(...p[i - 1], ...p[i]);
    const s = makeSegments(new Float32Array(seg), TIERS.Route, { glow: true });
    s.name = `route_${route.to}`;
    s.renderOrder = 3;
    return s;
  }, [route]);
  const head = useMemo(() => {
    const g = new THREE.Group();
    const mat = (o: number) => new THREE.MeshBasicMaterial({ color: new THREE.Color(0.25, 1.4, 2.2), transparent: true, opacity: o, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false, side: THREE.DoubleSide });
    const dot = new THREE.Mesh(new THREE.CircleGeometry(1, 24), mat(1));
    const ring = new THREE.Mesh(new THREE.RingGeometry(1.7, 2.0, 40), mat(0.6));
    for (const m of [dot, ring]) { m.rotation.x = -Math.PI / 2; m.renderOrder = 6; g.add(m); }
    g.visible = false;
    return g;
  }, []);
  const lineRef = useRef<THREE.Mesh>(null), headRef = useRef<THREE.Group>(null);
  const clockT = useRef(0);
  const tmp = useMemo(() => new THREE.Vector3(), []);

  useFrame(({ clock, camera }, delta) => {
    const o = lineRef.current, h = headRef.current;
    if (!o || !h) return;
    clockT.current += Math.min(delta, 1 / 20);
    const raw = progress ? progress() : (clockT.current - 0.15) / 2.1;
    const u = Math.min(1, Math.max(0, raw));
    const k = progress ? u : (u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2);
    // even speed along the walk: find the segment by distance
    const cum = route.cumulativeM, D = k * route.lengthM;
    let i = 1;
    while (i < cum.length - 1 && cum[i] < D) i++;
    o.visible = k > 0.001;
    (o.geometry as unknown as { instanceCount: number }).instanceCount = Math.max(1, i);
    const a = route.points[i - 1], b = route.points[i];
    const f = Math.min(1, Math.max(0, (D - cum[i - 1]) / Math.max(1e-3, cum[i] - cum[i - 1])));
    tmp.set(a[0] + (b[0] - a[0]) * f, 0.6, a[2] + (b[2] - a[2]) * f);
    const fade = Math.min(1, k / 0.03) * Math.min(1, (1 - k) / 0.04);
    h.visible = fade > 0.01;
    h.position.copy(tmp);
    const size = camera.position.distanceTo(tmp) * 0.0045 * (0.85 + 0.15 * Math.sin(clock.elapsedTime * 6));
    h.scale.setScalar(Math.max(0.6, size) * fade);
  });
  return (
    <>
      <primitive ref={lineRef} object={obj} />
      <primitive ref={headRef} object={head} />
    </>
  );
}
