"use client";

import { useEffect, useMemo } from "react";
import * as THREE from "three";
import { useGLTF } from "@react-three/drei";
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
  glow?: boolean;
  xray?: boolean;
  name?: string;
  /** Unit-search mode: tower fill hidden, tower lines faded, so the unit volumes read as the building. */
  ghost?: boolean;
  /** Clips everything above this plane (cutaway to an open floor). */
  clipPlane?: THREE.Plane;
};

export function BlueprintModel({ url, position = [0, 0, 0], rotationY = 0, glow = false, xray = false, name, ghost = false, clipPlane }: Props) {
  const { scene } = useGLTF(url, false, true);
  const object = useMemo(() => toBlueprint(scene.clone(true), glow), [scene, glow]);
  useEffect(() => {
    object.traverse((o) => { if (o.userData.tl_tier === "Xray") o.visible = xray; });
  }, [object, xray]);
  useEffect(() => {
    object.traverse((o) => {
      const mat = (o as THREE.Mesh).material as THREE.Material | undefined;
      if (!mat) return;
      mat.clippingPlanes = clipPlane ? [clipPlane] : null;
      const tower = typeof o.userData.tl_part === "string" && o.userData.tl_part.endsWith("_Tower");
      if (!tower) return;
      if (o.userData.tl_role === "fill") o.visible = !ghost;
      else if (o.userData.tl_tier !== "Xray") {
        const lm = mat as THREE.Material & { opacity: number };
        lm.transparent = ghost;
        lm.opacity = ghost ? 0.16 : 1;
        lm.depthWrite = !ghost;
        lm.needsUpdate = true;
      }
    });
  }, [object, ghost, clipPlane]);
  return <primitive object={object} position={position} rotation-y={rotationY} name={name} />;
}

export const MODEL_BASE = "/models/";
