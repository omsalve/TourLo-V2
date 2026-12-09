"use client";

import { useEffect, useRef } from "react";
import * as THREE from "three";
import { useFrame } from "@react-three/fiber";
import { CameraControls } from "@react-three/drei";
import type CameraControlsImpl from "camera-controls";
import { TOWER, type Unit } from "@/lib/units/inventory";
import { seq } from "@/lib/sequence/store";

type Props = { heroPosition: [number, number, number]; rotationY: number; selected: Unit | null };

/** Hero-local point -> world. */
function toWorld(x: number, y: number, z: number, p: [number, number, number], r: number) {
  return new THREE.Vector3(p[0] + x * Math.cos(r) + z * Math.sin(r), p[1] + y, p[2] - x * Math.sin(r) + z * Math.cos(r));
}

/**
 * Orbit camera for unit search. Glides from wherever the story camera was to a three-quarter view of the
 * tower; selecting a unit flies to its floor from outside its facade. Idle overview drifts slowly round.
 */
export function UnitCamera({ heroPosition, rotationY, selected }: Props) {
  const ref = useRef<CameraControlsImpl>(null);
  const st = useRef({ inited: false, pending: true, idle: 0, selected: null as Unit | null });
  useEffect(() => { st.current.selected = selected; st.current.pending = true; st.current.idle = 0; }, [selected]);

  const goTo = (c: CameraControlsImpl, u: Unit | null) => {
    if (!u) {
      const t = toWorld(TOWER.cx, 40, TOWER.cz, heroPosition, rotationY);
      const p = toWorld(TOWER.cx - 150, 120, TOWER.cz + 165, heroPosition, rotationY);
      c.setLookAt(p.x, p.y, p.z, t.x, t.y, t.z, true);
      return;
    }
    const [ux, uz] = u.centroid;
    const out = new THREE.Vector2(ux - TOWER.cx, uz - TOWER.cz).normalize();
    const t = toWorld(ux, u.y0 + 0.6, uz, heroPosition, rotationY);
    const p = toWorld(ux + out.x * 44, u.y0 + 50, uz + out.y * 44, heroPosition, rotationY);
    c.setLookAt(p.x, p.y, p.z, t.x, t.y, t.z, true);
  };

  useFrame((three, dt) => {
    const c = ref.current, s = st.current;
    if (!c) return;
    const cam = three.camera as THREE.PerspectiveCamera;
    if (!s.inited) {
      // take over from the story camera: clear its lens shift, start from the current pose
      s.inited = true;
      cam.fov = 34; cam.near = 0.5; cam.far = 40000; cam.updateProjectionMatrix();
      const look = cam.position.clone().addScaledVector(cam.getWorldDirection(new THREE.Vector3()), 200);
      c.setLookAt(cam.position.x, cam.position.y, cam.position.z, look.x, look.y, look.z, false);
    }
    if (s.pending) { s.pending = false; goTo(c, s.selected); }
    s.idle += dt;
    if (!s.selected && s.idle > 5) c.rotate(dt * 0.035, 0, false);
    const dir = cam.getWorldDirection(new THREE.Vector3());
    seq.heading = ((Math.atan2(dir.x, -dir.z) * 180) / Math.PI + 360) % 360;
    seq.altitude = cam.position.y;
  });

  return (
    <CameraControls
      ref={ref}
      makeDefault
      smoothTime={0.55}
      draggingSmoothTime={0.18}
      minDistance={25}
      maxDistance={900}
      maxPolarAngle={Math.PI * 0.47}
      onStart={() => { st.current.idle = -1e9; }}
      onEnd={() => { st.current.idle = 0; }}
    />
  );
}
