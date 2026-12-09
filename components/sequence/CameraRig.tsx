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
