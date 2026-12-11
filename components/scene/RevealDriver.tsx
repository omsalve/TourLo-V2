"use client";

import { useEffect, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import { REVEAL } from "@/lib/blueprint/reveal";

const outCubic = (u: number) => 1 - Math.pow(1 - u, 3);
// fast start, long soft landing: the wave bursts out of the residence and settles at the edges
const outQuart = (u: number) => 1 - Math.pow(1 - u, 4);

/**
 * Plays the draw-in once the map is ready (under 2 s): the tower draws itself up while the city
 * draws outward from the residence to the Sea Link. Instant with reduced motion.
 */
export function RevealDriver({ center, maxRadius }: { center: [number, number]; maxRadius: number }) {
  const st = useRef({ t: 0, frames: 0, done: false, reduced: false });
  useEffect(() => {
    st.current.reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    REVEAL.radial.uRevealC.value.set(center[0], center[1]);
    REVEAL.radial.uRevealR.value = 0;
    REVEAL.height.uRevealR.value = 0;
    return () => { REVEAL.radial.uRevealR.value = 1e9; REVEAL.height.uRevealR.value = 1e9; REVEAL.radial.uRevealEdge.value = 420; };
  }, [center]);

  useFrame((_, dt) => {
    const s = st.current;
    if (s.done) return;
    // animation time, not wall time: a slow first frame (shader compile) must not skip the reveal
    if (++s.frames > 2) s.t += Math.min(dt, 1 / 20);
    const t = s.reduced ? 99 : s.t;
    const h = Math.min(1, Math.max(0, (t - 0.05) / 0.95));
    const r = Math.min(1, Math.max(0, (t - 0.3) / 1.6));
    REVEAL.height.uRevealR.value = h >= 1 ? 1e9 : -2 + 118 * outCubic(h);
    REVEAL.radial.uRevealR.value = r >= 1 ? 1e9 : 40 + (maxRadius + 900) * outQuart(r);
    // a wider glowing front while the wave is fast, tightening as it lands
    REVEAL.radial.uRevealEdge.value = 260 + 1100 * (1 - r);
    if (h >= 1 && r >= 1) s.done = true;
  });
  return null;
}
