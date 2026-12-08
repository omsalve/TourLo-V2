"use client";

import { useEffect, useRef, useState } from "react";
import { seq } from "@/lib/sequence/store";

/** Re-renders only when the selected (primitive) value of the damped timeline changes. */
export function useSeqValue<T extends string | number | boolean>(select: (t: number) => T, enabled = true): T {
  const sel = useRef(select);
  useEffect(() => { sel.current = select; });
  const [value, setValue] = useState<T>(() => select(seq.t));
  useEffect(() => {
    if (!enabled) return;
    let raf = 0;
    const loop = () => { const v = sel.current(seq.t); setValue((old) => (old === v ? old : v)); raf = requestAnimationFrame(loop); };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [enabled]);
  return value;
}
