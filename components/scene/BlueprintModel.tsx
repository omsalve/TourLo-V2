"use client";

import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { useGLTF } from "@react-three/drei";
import { useFrame } from "@react-three/fiber";
import { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";
import { patchRevealDeep } from "@/lib/blueprint/reveal";
import { smoothDamp, spring } from "@/lib/anim";
import { makeSegments } from "@/lib/blueprint/lines";
import { SCENE, TIERS } from "@/lib/blueprint/theme";

const FILL_COLORS: Record<string, string> = {
  TL_Fill: SCENE.fill,
  TL_Ground: SCENE.background,
  TL_Road: SCENE.roadFill,
};

/**
 * Converts a TourLo blueprint GLB into render-ready objects:
 * - LINES primitives -> LineSegments2 with screen-space widths per tier (node extras `tl_tier`)
 * - fill meshes      -> flat MeshBasicMaterial with polygonOffset so lines sit on top and hidden edges are masked
 */
function toBlueprint(root: THREE.Object3D, glow: boolean) {
  const lines: THREE.LineSegments[] = [];
  root.traverse((o) => { if ((o as THREE.LineSegments).isLineSegments) lines.push(o as THREE.LineSegments); });
  for (const src of lines) {
    const tier = (src.userData.tl_tier as string) || (src.userData.tl_role === "route" ? "Route" : "Detail");
    const style = TIERS[tier] ?? TIERS.Detail;
    const geo = src.geometry.index ? src.geometry.toNonIndexed() : src.geometry;
    const pos = geo.getAttribute("position").array as Float32Array;
    const seg = makeSegments(new Float32Array(pos), style, { glow: glow && !!style.glow });
    seg.name = src.name;
    seg.userData = { ...src.userData };
    seg.position.copy(src.position); seg.quaternion.copy(src.quaternion); seg.scale.copy(src.scale);
    seg.visible = tier !== "Xray";
    seg.renderOrder = 2;
    src.parent?.add(seg);
    src.parent?.remove(src);
  }
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || (mesh as unknown as { isLineSegments2?: boolean }).isLineSegments2) return;
    const srcMat = mesh.material as THREE.Material;
    mesh.material = new THREE.MeshBasicMaterial({
      color: FILL_COLORS[srcMat?.name] ?? SCENE.fill,
      polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1,
    });
    mesh.renderOrder = 1;
  });
  return root;
}

type Props = {
  url: string;
  position?: [number, number, number];
  rotationY?: number;
  /** Glow on the main linework; changes ease in and out instead of switching. */
  glow?: boolean;
  /** Fades the whole model in and out. */
  visible?: boolean;
  xray?: boolean;
  name?: string;
  /** Unit-search mode: tower fill hidden, tower lines faded, so the unit volumes read as the building. */
  ghost?: boolean;
  /** Clips everything above this plane (cutaway to an open floor). */
  clipPlane?: THREE.Plane;
  /** Draw-in on load: "height" builds up from the ground, "radial" arrives with the city wave. */
  reveal?: "radial" | "height";
};

type Built = {
  root: THREE.Object3D;
  glowMats: LineMaterial[];
  lines: { mat: LineMaterial; tower: boolean }[];
  fills: { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; tower: boolean }[];
};

function build(scene: THREE.Object3D, reveal?: "radial" | "height"): Built {
  const root = toBlueprint(scene.clone(true), true);
  if (reveal) patchRevealDeep(root, reveal);
  const out: Built = { root, glowMats: [], lines: [], fills: [] };
  root.userData.tlBuilt = out;
  root.traverse((o) => {
    const tower = typeof o.userData.tl_part === "string" && o.userData.tl_part.endsWith("_Tower");
    const mat = (o as THREE.Mesh).material;
    if (mat instanceof LineMaterial) {
      if (o.userData.tl_tier === "Xray") return;
      out.lines.push({ mat, tower });
      if (mat.vertexColors) out.glowMats.push(mat);
    } else if (mat instanceof THREE.MeshBasicMaterial) {
      out.fills.push({ mesh: o as THREE.Mesh, mat, tower });
    }
  });
  return out;
}

export function BlueprintModel({ url, position = [0, 0, 0], rotationY = 0, glow = false, visible = true, xray = false, name, ghost = false, clipPlane, reveal }: Props) {
  const { scene } = useGLTF(url, false, true);
  const built = useMemo(() => build(scene, reveal), [scene, reveal]);
  const anim = useRef({ glow: spring(glow ? 1 : 0), fade: spring(visible ? 1 : 0), ghost: spring(ghost ? 1 : 0), dirty: true });

  useEffect(() => {
    built.root.traverse((o) => { if (o.userData.tl_tier === "Xray") o.visible = xray; });
  }, [built, xray]);
  useEffect(() => {
    built.root.traverse((o) => {
      const mat = (o as THREE.Mesh).material as THREE.Material | undefined;
      if (mat) mat.clippingPlanes = clipPlane ? [clipPlane] : null;
    });
  }, [built, clipPlane]);
  useEffect(() => { anim.current.dirty = true; }, [built, glow, visible, ghost]);

  const rootRef = useRef<THREE.Object3D>(null);
  useFrame((_, rawDt) => {
    const a = anim.current, dt = Math.min(rawDt, 1 / 20), root = rootRef.current;
    if (!a.dirty || !root) return;
    const b = root.userData.tlBuilt as Built;
    const m1 = smoothDamp(a.glow, glow ? 1 : 0, 0.45, dt);
    const m2 = smoothDamp(a.fade, visible ? 1 : 0, 0.35, dt);
    const m3 = smoothDamp(a.ghost, ghost ? 1 : 0, 0.5, dt);
    a.dirty = m1 || m2 || m3;
    const g = a.glow.value, f = a.fade.value, gh = a.ghost.value;
    root.visible = f > 0.003;
    for (const m of b.glowMats) m.color.setScalar(0.45 + 0.55 * g);
    for (const { mat, tower } of b.lines) {
      const op = f * (tower ? 1 - 0.84 * gh : 1);
      mat.opacity = op;
      mat.transparent = op < 0.999;
      mat.depthWrite = op >= 0.999;
    }
    for (const { mesh, mat, tower } of b.fills) {
      const op = f * (tower ? 1 - gh : 1);
      mat.opacity = op;
      mat.transparent = op < 0.999;
      mat.depthWrite = op >= 0.999;
      mesh.visible = op > 0.003;
    }
  });

  return <primitive ref={rootRef} object={built.root} position={position} rotation-y={rotationY} name={name} />;
}

export const MODEL_BASE = "/models/";
