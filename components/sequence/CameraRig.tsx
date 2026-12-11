"use client";

import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { useFrame, useThree } from "@react-three/fiber";
import type { OsmScene } from "@/lib/blueprint/osmData";
import { buildKeys, CUES, type Ease, type Key, type Shot } from "@/lib/sequence/timeline";
import { seq, smooth } from "@/lib/sequence/store";

const EASE: Record<Ease, (u: number) => number> = {
  linear: (u) => u,
  inOutSine: (u) => -(Math.cos(Math.PI * u) - 1) / 2,
  inOutCubic: (u) => (u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2),
  inOutQuart: (u) => (u < 0.5 ? 8 * u ** 4 : 1 - Math.pow(-2 * u + 2, 4) / 2),
  outCubic: (u) => 1 - Math.pow(1 - u, 3),
};
const wrap = (d: number) => ((((d + 180) % 360) + 360) % 360) - 180;
const lerp = (a: number, b: number, k: number) => a + (b - a) * k;
const DEG = Math.PI / 180;
const introState = { played: false }; // the establishing move runs once per page load

type Pose = Required<Shot>;
const full = (s: Shot): Pose => ({ roll: 0, shiftX: 0, shiftY: 0, ...s });

/** Samples the keyed timeline: per-segment easing, distance in log space, shortest-way azimuth, crane arcs. */
function sample(keys: Key[], t: number): Pose {
  if (t <= keys[0].t) return full(keys[0].shot);
  const last = keys[keys.length - 1];
  if (t >= last.t) return full(last.shot);
  let i = 0;
  while (keys[i + 1].t < t) i++;
  const a = full(keys[i].shot), bk = keys[i + 1], b = full(bk.shot);
  const e = EASE[bk.ease ?? "inOutCubic"]((t - keys[i].t) / (bk.t - keys[i].t));
  const arc = (bk.arc ?? 0) * Math.sin(Math.PI * e);
  return {
    target: [lerp(a.target[0], b.target[0], e), lerp(a.target[1], b.target[1], e), lerp(a.target[2], b.target[2], e)],
    dist: Math.exp(lerp(Math.log(a.dist), Math.log(b.dist), e)) * (1 + arc),
    az: a.az + wrap(b.az - a.az) * e,
    el: lerp(a.el, b.el, e) + arc * 18,
    fov: lerp(a.fov, b.fov, e),
    roll: lerp(a.roll, b.roll, e),
    shiftX: lerp(a.shiftX, b.shiftX, e),
    shiftY: lerp(a.shiftY, b.shiftY, e),
  };
}

/**
 * Scroll-driven camera. The scroll gives a timeline position; the camera chases it with exponential
 * damping (on top of Lenis), so a flick glides and a stop settles. Small handheld drift, pointer
 * parallax and a speed-linked lens breathe sit on top; all are off with reduced motion.
 */
export function CameraRig({ osm, onRipple }: { osm: OsmScene | null; onRipple: () => void }) {
  const size = useThree((st) => st.size);
  const { keys } = useMemo(() => buildKeys(osm), [osm]);
  const pointer = useRef({ x: 0, y: 0, sx: 0, sy: 0 });
  const state = useRef({ start: -1, armed: true, fovKick: 0, reduced: false, intro: !introState.played, from: false });
  const tmp = useMemo(() => ({ target: new THREE.Vector3(), pos: new THREE.Vector3(), fromPos: new THREE.Vector3(), fromQuat: new THREE.Quaternion() }), []);
  useEffect(() => { introState.played = true; }, []);

  useEffect(() => {
    state.current.reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const move = (e: PointerEvent) => {
      pointer.current.x = (e.clientX / window.innerWidth) * 2 - 1;
      pointer.current.y = (e.clientY / window.innerHeight) * 2 - 1;
    };
    window.addEventListener("pointermove", move, { passive: true });
    return () => window.removeEventListener("pointermove", move);
  }, []);

  useFrame((three, rawDt) => {
    const dt = Math.min(rawDt, 1 / 20);
    const cam = three.camera as THREE.PerspectiveCamera;
    const s = state.current, now = three.clock.elapsedTime;
    if (s.start < 0) {
      s.start = now;
      // coming back from a feature view: glide from the current pose instead of cutting
      if (!s.intro) { tmp.fromPos.copy(cam.position); tmp.fromQuat.copy(cam.quaternion); s.from = true; }
    }

    // chase the scroll
    const prev = seq.t;
    seq.t += (seq.raw - seq.t) * (1 - Math.exp(-dt * (s.reduced ? 12 : 3.6)));
    if (Math.abs(seq.raw - seq.t) < 1e-5) seq.t = seq.raw;
    seq.velocity += ((seq.t - prev) / Math.max(dt, 1e-4) - seq.velocity) * (1 - Math.exp(-dt * 6));
    const t = seq.t;
    const p = sample(keys, t);

    // establishing move on load: settle down into the opening frame
    const intro = s.reduced || !s.intro ? 1 : 1 - Math.pow(1 - Math.min(1, (now - s.start) / 3.6), 3);
    const iw = (1 - intro) * (1 - smooth(0, 0.06, t));
    p.dist *= 1 + 0.85 * iw; p.el += 9 * iw; p.az -= 28 * iw;

    // portrait: no side framing, pull back, lift the subject
    const aspect = size.width / size.height;
    if (aspect < 1) {
      const k = Math.min(1.8, Math.max(1, 0.8 / aspect));
      p.dist *= k; p.shiftY += p.shiftX ? 0.32 : 0; p.shiftX = 0;
    }

    // pointer parallax and handheld drift
    const pt = pointer.current, pk = 1 - Math.exp(-dt * 2.5);
    pt.sx += ((s.reduced ? 0 : pt.x) - pt.sx) * pk; pt.sy += ((s.reduced ? 0 : pt.y) - pt.sy) * pk;
    p.az += pt.sx * 1.6; p.el -= pt.sy * 1.0;
    const hh = s.reduced ? 0 : 1, amp = p.dist * 0.0016 * hh;
    const nx = Math.sin(now * 0.31) * 0.6 + Math.sin(now * 0.73 + 1.3) * 0.4;
    const ny = Math.sin(now * 0.27 + 2.1) * 0.6 + Math.sin(now * 0.61) * 0.4;
    const nr = Math.sin(now * 0.19 + 0.7) * 0.18 * hh;

    // speed breathes the lens a little: fast scroll widens, stopping settles
    const kick = s.reduced ? 0 : Math.max(-1, Math.min(1.5, seq.velocity)) * 3.2;
    s.fovKick += (kick - s.fovKick) * (1 - Math.exp(-dt * 4));

    const az = p.az * DEG, el = p.el * DEG;
    tmp.target.set(p.target[0] + nx * amp, p.target[1] + ny * amp * 0.6, p.target[2]);
    tmp.pos.set(
      tmp.target.x + p.dist * Math.cos(el) * Math.sin(az),
      tmp.target.y + p.dist * Math.sin(el),
      tmp.target.z + p.dist * Math.cos(el) * Math.cos(az),
    );
    cam.position.copy(tmp.pos);
    seq.altitude = tmp.pos.y;
    seq.heading = (((-p.az) % 360) + 360) % 360;
    cam.up.set(0, 1, 0);
    cam.lookAt(tmp.target);
    cam.rotateZ((p.roll + nr) * DEG);
    const back = s.from ? Math.min(1, (now - s.start) / 1.8) : 1;
    if (back < 1) {
      const k = back < 0.5 ? 4 * back ** 3 : 1 - Math.pow(-2 * back + 2, 3) / 2;
      cam.position.lerpVectors(tmp.fromPos, cam.position, k);
      cam.quaternion.slerpQuaternions(tmp.fromQuat, cam.quaternion.clone(), k);
      p.shiftX *= k; p.shiftY *= k;
    } else s.from = false;
    cam.fov = p.fov + s.fovKick;
    cam.near = Math.min(30, Math.max(0.5, p.dist * 0.004));
    cam.far = 40000;
    cam.updateProjectionMatrix();
    // lens shift: frames the subject off-centre without turning the camera
    cam.projectionMatrix.elements[8] = -p.shiftX;
    cam.projectionMatrix.elements[9] = -p.shiftY;
    cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();

    // the one ripple from the entrance, as the opening lands
    if (s.armed && t >= CUES.ripple) {
      onRipple();
      s.armed = false;
    } else if (!s.armed && t < CUES.ripple - 0.2) s.armed = true;
  });
  return null;
}
