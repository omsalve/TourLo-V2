"use client";

import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import earcut from "earcut";
import { Html } from "@react-three/drei";
import { useFrame, type ThreeEvent } from "@react-three/fiber";
import { LineSegments2 } from "three/examples/jsm/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/examples/jsm/lines/LineSegmentsGeometry.js";
import { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";
import { ftIn, STATUS_HEX, TOWER, type P2, type Unit } from "@/lib/units/inventory";
import { clamp01, easeOutCubic, smoothDamp, spring } from "@/lib/anim";

const STATUS_RGB = Object.fromEntries(Object.entries(STATUS_HEX).map(([k, v]) => [k, new THREE.Color(v)])) as Record<Unit["status"], THREE.Color>;
const SELECT = new THREE.Color("#7FDcFF");
const GHOST = new THREE.Color("#8FB4D6");

export type UnitVisual = "hidden" | "dim" | "match" | "hover" | "selected";

/** Additive translucent material: brightness is visibility, so dimming and hiding are just colour. */
function additiveLines(width: number) {
  const m = new LineMaterial({ color: 0xffffff, linewidth: width, worldUnits: false, vertexColors: true, transparent: true, depthWrite: false, toneMapped: false });
  m.blending = THREE.AdditiveBlending;
  return m;
}

/** Turns every unit into one merged volume mesh + one merged edge set (two draw calls for the whole tower). */
function buildVolumes(units: Unit[]) {
  const pos: number[] = [], triUnit: number[] = [], vertUnit: number[] = [];
  const seg: number[] = [], segUnit: number[] = [];
  for (const u of units) {
    const o = u.outline, n = o.length;
    const flat = o.flatMap((p) => p);
    const tris = earcut(flat);
    const push = (x: number, y: number, z: number) => { pos.push(x, y, z); vertUnit.push(u.index); };
    // top and bottom
    for (const [y, flip] of [[u.y1, false], [u.y0, true]] as [number, boolean][]) {
      for (let t = 0; t < tris.length; t += 3) {
        const ids = flip ? [tris[t], tris[t + 2], tris[t + 1]] : [tris[t], tris[t + 1], tris[t + 2]];
        for (const i of ids) push(o[i][0], y, o[i][1]);
        triUnit.push(u.index);
      }
    }
    // sides
    for (let i = 0; i < n; i++) {
      const a = o[i], b = o[(i + 1) % n];
      push(a[0], u.y0, a[1]); push(b[0], u.y0, b[1]); push(b[0], u.y1, b[1]);
      push(a[0], u.y0, a[1]); push(b[0], u.y1, b[1]); push(a[0], u.y1, a[1]);
      triUnit.push(u.index, u.index);
    }
    // edges: outline top + bottom, verticals only at real corners
    for (let i = 0; i < n; i++) {
      const a = o[i], b = o[(i + 1) % n], p = o[(i + n - 1) % n];
      for (const y of [u.y0, u.y1]) { seg.push(a[0], y, a[1], b[0], y, b[1]); segUnit.push(u.index); }
      const d1 = Math.atan2(a[1] - p[1], a[0] - p[0]), d2 = Math.atan2(b[1] - a[1], b[0] - a[0]);
      const turn = Math.abs(((d2 - d1 + 3 * Math.PI) % (2 * Math.PI)) - Math.PI);
      if (turn > 0.45) { seg.push(a[0], u.y0, a[1], a[0], u.y1, a[1]); segUnit.push(u.index); }
    }
  }
  const fillGeo = new THREE.BufferGeometry();
  fillGeo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  fillGeo.setAttribute("color", new THREE.Float32BufferAttribute(new Float32Array(pos.length), 3));
  fillGeo.computeBoundingSphere();
  const fill = new THREE.Mesh(fillGeo, new THREE.MeshBasicMaterial({
    vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, toneMapped: false,
  }));
  fill.renderOrder = 4;
  fill.name = "units_fill";
  // depth pre-pass: only the front-most surface of the visible units gets colour, and edges behind
  // a unit are hidden, so the tower reads as a facade of cells instead of a pile of glass
  const depthGeo = new THREE.BufferGeometry();
  depthGeo.setAttribute("position", fillGeo.getAttribute("position"));
  depthGeo.setIndex(new THREE.BufferAttribute(new Uint32Array(pos.length / 3), 1));
  depthGeo.boundingSphere = fillGeo.boundingSphere;
  const depth = new THREE.Mesh(depthGeo, new THREE.MeshBasicMaterial({ colorWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 1.5, polygonOffsetUnits: 2 }));
  depth.renderOrder = -10; // first, so city lines behind the tower are hidden too
  depth.name = "units_depth";
  depth.raycast = () => {};

  const lineGeo = new LineSegmentsGeometry();
  lineGeo.setPositions(seg);
  lineGeo.setColors(new Float32Array(seg.length));
  const lines = new LineSegments2(lineGeo, additiveLines(1.25));
  lines.renderOrder = 5;
  lines.name = "units_lines";
  return { fill, depth, lines, triUnit: Uint16Array.from(triUnit), vertUnit: Uint16Array.from(vertUnit), segUnit: Uint16Array.from(segUnit) };
}

const LEVELS: Record<UnitVisual, [number, number]> = {
  hidden: [0, 0], dim: [0.03, 0.12], match: [0.13, 0.55], hover: [0.32, 1.3], selected: [0.14, 2.4],
};

type Props = {
  units: Unit[];
  /** false = fade the whole field out (and stop picking) */
  active: boolean;
  visual: (u: Unit) => UnitVisual;
  pickable: (u: Unit) => boolean;
  selected: Unit | null;
  /** the cutaway plane; units above its (animated) height are hidden, so the cut sweeps floor by floor */
  clipPlane: THREE.Plane;
  onHover: (u: Unit | null, x: number, y: number) => void;
  onSelect: (u: Unit) => void;
  position: [number, number, number];
  rotationY: number;
};

/**
 * The tower as a field of unit volumes, coloured by availability; the selected floor opens as a plan.
 * Every change eases: cells rise in floor by floor on entry, recolour smoothly on filter changes,
 * and vanish floor by floor as the cutaway plane sweeps down to an open floor.
 */
export function UnitTower({ units, active, visual, pickable, selected, clipPlane, onHover, onSelect, position, rotationY }: Props) {
  const vol = useMemo(() => buildVolumes(units), [units]);
  const groupRef = useRef<THREE.Group>(null);
  const hoverRef = useRef<number | null>(null);
  const anim = useRef({
    cur: new Float32Array(units.length * 6), tgt: new Float32Array(units.length * 6),
    solid: new Uint8Array(units.length).fill(255), activeAt: -1, wasActive: false, moving: true, time: 0,
  });
  useEffect(() => { anim.current.moving = true; }, [visual, active, selected]);
  useEffect(() => () => { vol.fill.geometry.dispose(); (vol.fill.material as THREE.Material).dispose(); vol.depth.geometry.dispose(); (vol.depth.material as THREE.Material).dispose(); vol.lines.geometry.dispose(); vol.lines.material.dispose(); }, [vol]);

  useFrame((_, rawDt) => {
    const a = anim.current, g = groupRef.current, dt = Math.min(rawDt, 1 / 20);
    a.time += dt;
    const now = a.time;
    if (!g) return;
    if (active && !a.wasActive) { a.activeAt = now; a.moving = true; }
    a.wasActive = active;
    const cutting = clipPlane.constant < 1e5;
    if (cutting) a.moving = true; // follow the sweeping plane
    if (!a.moving) return;

    // targets
    let solidChanged = false;
    for (const u of units) {
      let st = visual(u);
      if (cutting && u.y0 > clipPlane.constant - 0.25) st = "hidden";
      const appear = active ? easeOutCubic(clamp01((now - a.activeAt - 0.25 - u.floor * 0.03) / 0.7)) : 0;
      const [kf, kl] = LEVELS[st];
      const base = st === "selected" ? SELECT : st === "dim" ? GHOST : STATUS_RGB[u.status];
      const o = u.index * 6;
      a.tgt[o] = base.r * kf * appear; a.tgt[o + 1] = base.g * kf * appear; a.tgt[o + 2] = base.b * kf * appear;
      a.tgt[o + 3] = base.r * kl * appear; a.tgt[o + 4] = base.g * kl * appear; a.tgt[o + 5] = base.b * kl * appear;
      const solid = active && appear > 0.05 && st !== "hidden" && st !== "selected" ? 1 : 0;
      if (solid !== a.solid[u.index]) { a.solid[u.index] = solid; solidChanged = true; }
    }
    // ease current colours toward targets
    const k = 1 - Math.exp(-dt * 9);
    let delta = 0, total = 0;
    for (let i = 0; i < a.cur.length; i++) {
      const d = a.tgt[i] - a.cur[i];
      a.cur[i] += Math.abs(d) < 1e-4 ? d : d * k;
      delta = Math.max(delta, Math.abs(d)); total += a.cur[i];
    }
    g.visible = total > 1e-3 || active;
    if (delta < 1e-4 && !cutting && (active ? now - a.activeAt > 2.2 : true)) a.moving = false;

    // write
    const fc = vol.fill.geometry.getAttribute("color") as THREE.BufferAttribute, fa = fc.array as Float32Array;
    for (let i = 0; i < vol.vertUnit.length; i++) { const o = vol.vertUnit[i] * 6; fa[i * 3] = a.cur[o]; fa[i * 3 + 1] = a.cur[o + 1]; fa[i * 3 + 2] = a.cur[o + 2]; }
    fc.needsUpdate = true;
    const start = vol.lines.geometry.getAttribute("instanceColorStart") as unknown as THREE.InterleavedBufferAttribute;
    const la = start.data.array as Float32Array;
    for (let i = 0; i < vol.segUnit.length; i++) {
      const o = vol.segUnit[i] * 6, j = i * 6;
      la[j] = la[j + 3] = a.cur[o + 3]; la[j + 1] = la[j + 4] = a.cur[o + 4]; la[j + 2] = la[j + 5] = a.cur[o + 5];
    }
    start.data.needsUpdate = true;
    if (solidChanged) {
      const idx = vol.depth.geometry.getIndex()!, ia = idx.array as Uint32Array;
      let n = 0;
      for (let i = 0; i < vol.vertUnit.length; i++) if (a.solid[vol.vertUnit[i]]) ia[n++] = i;
      vol.depth.geometry.setDrawRange(0, n);
      idx.needsUpdate = true;
    }
  });

  const pick = (e: ThreeEvent<PointerEvent | MouseEvent>) => {
    if (!active) return null;
    for (const hit of e.intersections) {
      if (hit.object !== vol.fill || hit.faceIndex == null) continue;
      const u = units[vol.triUnit[hit.faceIndex]];
      if (u && pickable(u)) return u;
    }
    return null;
  };
  const move = (e: ThreeEvent<PointerEvent>) => {
    const u = pick(e);
    if ((u?.index ?? null) !== hoverRef.current) {
      hoverRef.current = u?.index ?? null;
      document.body.style.cursor = u ? "pointer" : "";
    }
    onHover(u, e.nativeEvent.clientX, e.nativeEvent.clientY);
  };

  return (
    <group ref={groupRef} position={position} rotation-y={rotationY}>
      <primitive
        object={vol.fill}
        onPointerMove={move}
        onPointerOut={() => { hoverRef.current = null; document.body.style.cursor = ""; onHover(null, 0, 0); }}
        onClick={(e: ThreeEvent<MouseEvent>) => { if (e.delta > 6) return; const u = pick(e); if (u) { e.stopPropagation(); onSelect(u); } }}
      />
      <primitive object={vol.depth} />
      <primitive object={vol.lines} />
      {active && selected && <FloorPlan key={selected.id} units={units.filter((u) => u.floor === selected.floor)} selected={selected} />}
    </group>
  );
}

/* ------------------------------------------------------------------ floor plan of the open floor */

const PLATE = new THREE.Color("#10151C");
const WALL = new THREE.Color("#1A2431");

function roundedPlate(hx: number, hz: number, r: number): P2[] {
  const pts: P2[] = [];
  for (const [cx, cz, a0] of [[hx - r, hz - r, 0], [-hx + r, hz - r, 90], [-hx + r, -hz + r, 180], [hx - r, -hz + r, 270]]) {
    for (let i = 0; i <= 8; i++) { const a = ((a0 + (90 * i) / 8) * Math.PI) / 180; pts.push([TOWER.cx + cx + r * Math.cos(a), TOWER.cz + cz + r * Math.sin(a)]); }
  }
  return pts;
}

function flatMesh(poly: P2[], y: number, color: THREE.Color, order: number) {
  const tris = earcut(poly.flatMap((p) => p));
  const pos: number[] = [];
  for (const i of tris) pos.push(poly[i][0], y, poly[i][1]);
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -order, polygonOffsetUnits: -order }));
  m.renderOrder = 2;
  return m;
}

function FloorPlan({ units, selected }: { units: Unit[]; selected: Unit }) {
  const y = units[0].y0 - 0.1;
  const H = 1.15; // cut height of the walls
  const built = useMemo(() => {
    // geometry is built at height 0 inside a group placed at the floor, so the walls can rise from it
    const group = new THREE.Group();
    group.position.y = y;
    const wallsGroup = new THREE.Group();
    wallsGroup.scale.y = 0.001;
    const plates: THREE.MeshBasicMaterial[] = [];
    const addPlate = (m: THREE.Mesh) => { const mm = m.material as THREE.MeshBasicMaterial; mm.transparent = true; mm.opacity = 0; plates.push(mm); group.add(m); };
    addPlate(flatMesh(roundedPlate(9.75, 13.75, 3.75), 0, PLATE, 1));
    const wallPos: number[] = [], topSeg: number[] = [], topCol: number[] = [];
    const wall = (a: P2, b: P2, c: THREE.Color) => {
      wallPos.push(a[0], 0, a[1], b[0], 0, b[1], b[0], H, b[1], a[0], 0, a[1], b[0], H, b[1], a[0], H, a[1]);
      topSeg.push(a[0], H, a[1], b[0], H, b[1]);
      topCol.push(c.r, c.g, c.b, c.r, c.g, c.b);
    };
    for (const u of units) {
      const sel = u.id === selected.id;
      const tint = sel ? SELECT : STATUS_RGB[u.status];
      addPlate(flatMesh(u.outline, 0.02, PLATE.clone().lerp(tint, sel ? 0.16 : 0.05), 2));
      const edge = sel ? SELECT.clone().multiplyScalar(1.6) : new THREE.Color("#C9D6E2").multiplyScalar(sel ? 1 : 0.55);
      const inner = sel ? new THREE.Color("#E8F3FA") : new THREE.Color("#8EA0B2").multiplyScalar(0.6);
      u.outline.forEach((a, i) => wall(a, u.outline[(i + 1) % u.outline.length], edge));
      // interior partitions: room edges that are not on the unit's own outline
      const xs = u.outline.map((p) => p[0]), zs = u.outline.map((p) => p[1]);
      const minX = Math.min(...xs), maxX = Math.max(...xs), minZ = Math.min(...zs), maxZ = Math.max(...zs);
      const onBoundary = (a: P2, b: P2) =>
        (Math.abs(a[0] - b[0]) < 1e-3 && (Math.abs(a[0] - minX) < 0.05 || Math.abs(a[0] - maxX) < 0.05)) ||
        (Math.abs(a[1] - b[1]) < 1e-3 && (Math.abs(a[1] - minZ) < 0.05 || Math.abs(a[1] - maxZ) < 0.05));
      const seen = new Set<string>();
      for (const r of u.rooms) {
        const [x0, x1, z0, z1] = r.rect;
        const edges: [P2, P2][] = [[[x0, z0], [x1, z0]], [[x1, z0], [x1, z1]], [[x1, z1], [x0, z1]], [[x0, z1], [x0, z0]]];
        for (const [a, b] of edges) {
          const key = [a, b].map((p) => p.map((v) => v.toFixed(2)).join(",")).sort().join("|");
          if (seen.has(key) || onBoundary(a, b)) continue;
          seen.add(key);
          wall(a, b, inner);
        }
      }
    }
    // core
    const { cx, cz, core } = TOWER;
    const c: P2[] = [[cx - core.x + 0.15, cz - core.z + 0.15], [cx + core.x - 0.15, cz - core.z + 0.15], [cx + core.x - 0.15, cz + core.z - 0.15], [cx - core.x + 0.15, cz + core.z - 0.15]];
    c.forEach((a, i) => wall(a, c[(i + 1) % 4], new THREE.Color("#6B7C8E")));

    const wg = new THREE.BufferGeometry();
    wg.setAttribute("position", new THREE.Float32BufferAttribute(wallPos, 3));
    const walls = new THREE.Mesh(wg, new THREE.MeshBasicMaterial({ color: WALL, side: THREE.DoubleSide }));
    walls.renderOrder = 3;
    wallsGroup.add(walls);
    const lg = new LineSegmentsGeometry();
    lg.setPositions(topSeg);
    lg.setColors(topCol);
    const lm = new LineMaterial({ color: 0xffffff, linewidth: 1.1, worldUnits: false, vertexColors: true, toneMapped: false });
    const tops = new LineSegments2(lg, lm);
    tops.renderOrder = 3;
    wallsGroup.add(tops);
    group.add(wallsGroup);
    group.userData.tlPlan = { wallsGroup, plates };
    return { group, wallsGroup, plates };
  }, [units, selected, y]);

  // plate fades in as the cut arrives, then the walls rise
  const anim = useRef({ t: 0, rise: spring(0.001), done: false });
  const planRef = useRef<THREE.Group>(null);
  useFrame((_, rawDt) => {
    const a = anim.current, g = planRef.current;
    if (a.done || !g) return;
    const plan = g.userData.tlPlan as { wallsGroup: THREE.Group; plates: THREE.MeshBasicMaterial[] };
    a.t += Math.min(rawDt, 1 / 20);
    const t = a.t;
    const op = easeOutCubic(clamp01((t - 0.3) / 0.5));
    for (const m of plan.plates) m.opacity = op;
    const moving = smoothDamp(a.rise, t > 0.55 ? 1 : 0.001, 0.35, Math.min(rawDt, 1 / 20));
    plan.wallsGroup.scale.y = Math.max(0.001, a.rise.value);
    if (op >= 1 && !moving && t > 1) { a.done = true; for (const m of plan.plates) { m.transparent = false; m.opacity = 1; } }
  });

  useEffect(() => () => {
    built.group.traverse((o) => {
      const m = o as THREE.Mesh;
      m.geometry?.dispose();
      (Array.isArray(m.material) ? m.material : m.material ? [m.material] : []).forEach((x) => x.dispose());
    });
  }, [built]);

  return (
    <>
      <primitive ref={planRef} object={built.group} />
      {selected.rooms.map((r, i) => {
        const [x0, x1, z0, z1] = r.rect;
        const small = (x1 - x0) * (z1 - z0) < 7;
        return (
          <Html key={i} position={[(x0 + x1) / 2, y + H + 0.3, (z0 + z1) / 2]} center zIndexRange={[20, 0]} style={{ pointerEvents: "none" }}>
            <div style={{ animation: `tl-fade-up 0.7s cubic-bezier(.2,.7,.2,1) ${0.85 + i * 0.07}s both` }} className="whitespace-nowrap text-center font-mono uppercase leading-tight text-[#E8F3FA] [text-shadow:0_1px_6px_rgba(5,10,16,0.9)]">
              <div className={small ? "text-[8px] tracking-[0.14em]" : "text-[9px] tracking-[0.18em]"}>{r.name}</div>
              {!small && <div className="mt-0.5 text-[8px] tracking-[0.1em] text-[#8FD8F7]">{ftIn(x1 - x0)} × {ftIn(z1 - z0)}</div>}
            </div>
          </Html>
        );
      })}
    </>
  );
}
