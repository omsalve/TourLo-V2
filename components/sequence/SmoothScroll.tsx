"use client";

import { useEffect } from "react";
import Lenis from "lenis";
import "lenis/dist/lenis.css";
import { scroller, scrollToTimeline, seq } from "@/lib/sequence/store";

/** Lenis on the window; every scroll updates the sequence timeline. */
export function SmoothScroll() {
  useEffect(() => {
    // ?t=3.5 freezes the camera on that point of the timeline (shot review)
    const pinned = new URLSearchParams(window.location.search).get("t");
    if (pinned !== null && !Number.isNaN(parseFloat(pinned))) { seq.raw = seq.t = parseFloat(pinned); return; }
    if ("scrollRestoration" in history) history.scrollRestoration = "manual";
    window.scrollTo(0, 0);
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const lenis = new Lenis({ lerp: reduced ? 1 : 0.075, smoothWheel: !reduced, wheelMultiplier: 0.85, touchMultiplier: 1.4 });
    const update = () => { seq.raw = scrollToTimeline(lenis.scroll, window.innerHeight); };
    lenis.on("scroll", update);
    window.addEventListener("resize", update);
    update();
    scroller.current = lenis;
    let raf = 0;
    const loop = (time: number) => { lenis.raf(time); raf = requestAnimationFrame(loop); };
    raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", update);
      lenis.destroy();
      scroller.current = null;
    };
  }, []);
  return null;
}
