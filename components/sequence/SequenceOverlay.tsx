"use client";

import { useEffect, useRef } from "react";
import { CHAPTERS } from "@/lib/sequence/timeline";
import { clamp01, scroller, seq, smooth, timelineToScroll } from "@/lib/sequence/store";

export const CATEGORY_LABELS: Record<string, string> = {
  all: "All", hospital: "Hospitals", transport: "Transport", education: "Schools", entertainment: "Leisure",
};

type Props = {
  ready: boolean;
  hidden?: boolean;
  categories: string[];
  category: string;
  setCategory: (c: string) => void;
  routeLabel: string;
  routeLengthM: number | null;
};

const pad = (n: number) => String(n).padStart(2, "0");

/** Link into a feature's own page; the feature tab is built later, so for now it sets the hash. */
function FeatureLink({ slug, cta }: { slug: string; cta: string }) {
  return (
    <a
      href={`#feature-${slug}`}
      data-feature={slug}
      className="group inline-flex items-center gap-3 border-b border-white/25 pb-1.5 font-mono text-[11px] uppercase tracking-[0.22em] text-white/85 transition-colors hover:border-[#12A8DE] hover:text-white"
    >
      {cta}
      <span aria-hidden className="text-[#12A8DE] transition-transform duration-300 group-hover:translate-x-1">→</span>
    </a>
  );
}

/**
 * The HTML layer over the canvas. All motion is driven from the damped timeline in one rAF loop
 * (direct style writes), so the copy moves in step with the camera.
 */
export function SequenceOverlay({ ready, hidden = false, categories, category, setCategory, routeLabel, routeLengthM }: Props) {
  const copy = useRef<(HTMLDivElement | null)[]>([]);
  const ticks = useRef<(HTMLButtonElement | null)[]>([]);
  const counter = useRef<HTMLSpanElement>(null);
  const hud = useRef<HTMLDivElement>(null);
  const hint = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const meter = useRef<HTMLSpanElement>(null);
  const scrim = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let raf = 0, lastChapter = -1;
    const loop = () => {
      const t = seq.t;
      let side = 0;
      CHAPTERS.forEach((c, i) => {
        const el = copy.current[i];
        if (!el) return;
        const [a, b, d, e] = c.show;
        const vis = (u: number) => (a < 0 ? 1 : smooth(a, b, u)) * (1 - smooth(d, e, u)) * (u > -0.2 && u < 1.6 ? 1 : 0);
        const u0 = t - i, v = vis(u0);
        // lines arrive one after another (kicker, title, body, actions) and leave in the same order
        const kids = el.children;
        let any = 0;
        for (let k = 0; k < kids.length; k++) {
          const uk = u0 - k * 0.022, vk = vis(uk), child = kids[k] as HTMLElement;
          const dir = uk < (b + d) / 2 ? 1 : -1;
          child.style.opacity = vk.toFixed(3);
          child.style.transform = `translate3d(0, ${((1 - vk) * dir * (k === 1 ? 26 : 16)).toFixed(1)}px, 0)`;
          any = Math.max(any, vk);
        }
        el.style.opacity = "1";
        el.style.pointerEvents = v > 0.6 ? "auto" : "none";
        el.style.visibility = any < 0.002 ? "hidden" : "visible";
        side = Math.max(side, c.id === "opening" ? v * 0.9 : v);
      });
      if (scrim.current) scrim.current.style.opacity = side.toFixed(3);
      const ch = Math.min(CHAPTERS.length - 1, Math.floor(t + 0.02));
      if (ch !== lastChapter) {
        lastChapter = ch;
        if (counter.current) counter.current.textContent = `${pad(ch + 1)} / ${pad(CHAPTERS.length)}`;
        ticks.current.forEach((b, i) => b?.setAttribute("data-active", String(i === ch)));
      }
      if (hud.current) hud.current.textContent = `ALT ${Math.round(seq.altitude).toLocaleString("en-IN")} M · HDG ${pad(Math.round(seq.heading) % 360).padStart(3, "0")}°`;
      if (hint.current) hint.current.style.opacity = String(1 - smooth(0.005, 0.04, t));
      if (bar.current) bar.current.style.transform = `scaleX(${clamp01(t / CHAPTERS.length).toFixed(4)})`;
      if (meter.current && routeLengthM) meter.current.textContent = `${Math.round(routeLengthM * smooth(6.28, 6.85, t))} m`;
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [routeLengthM]);

  const jump = (i: number) => {
    const target = i === 0 ? 0 : i + Math.max(0.5, CHAPTERS[i].show[1]);
    scroller.current?.scrollTo(timelineToScroll(target, window.innerHeight), { duration: 2.4, easing: (u) => (u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2) });
  };

  return (
    <div className={`pointer-events-none fixed inset-0 z-10 select-none text-[#E6EDF3] transition-opacity duration-700 ${hidden ? "opacity-0 [&_*]:!pointer-events-none" : "opacity-100"}`}>
      {/* veil until the map is in */}
      <div className={`absolute inset-0 bg-[#0E1116] transition-opacity duration-[1600ms] ease-out ${ready ? "opacity-0" : "opacity-100"}`} />

      {/* keeps the copy legible over busy linework */}
      <div ref={scrim} className="absolute inset-y-0 left-0 hidden w-[52vw] bg-gradient-to-r from-[#0E1116]/85 via-[#0E1116]/45 to-transparent md:block" style={{ opacity: 0 }} />
      <div className="absolute inset-x-0 bottom-0 h-[38vh] bg-gradient-to-t from-[#0E1116]/80 to-transparent md:hidden" />

      {/* frame */}
      <div className="absolute inset-x-6 top-5 flex items-center justify-between font-mono text-[10px] uppercase tracking-[0.3em] text-white/55 md:inset-x-10 md:top-7">
        <span className="text-white/85">TourLo</span>
        <div className="flex items-center gap-5">
          <span ref={counter}>01 / {pad(CHAPTERS.length)}</span>
          <a href="#demo" className="pointer-events-auto rounded-full border border-white/20 px-3.5 py-1.5 text-white/80 transition-colors hover:border-[#12A8DE] hover:text-white">Book a demo</a>
        </div>
      </div>
      <div className="absolute inset-x-6 bottom-5 flex items-end justify-between font-mono text-[10px] uppercase tracking-[0.24em] text-white/35 md:inset-x-10 md:bottom-7">
        <div ref={hud} className="tabular-nums">ALT — · HDG —</div>
        <div className="hidden md:block">© OpenStreetMap contributors (ODbL)</div>
      </div>
      <div className="absolute inset-x-0 top-0 h-px origin-left bg-gradient-to-r from-[#0068D6] to-[#12A8DE]" ref={bar} style={{ transform: "scaleX(0)" }} />

      {/* chapter nav */}
      <nav className="pointer-events-auto absolute right-5 top-1/2 hidden -translate-y-1/2 flex-col items-end gap-3 md:flex">
        {CHAPTERS.map((c, i) => (
          <button
            key={c.id}
            ref={(el) => { ticks.current[i] = el; }}
            onClick={() => jump(i)}
            className="group flex items-center gap-3 py-1 font-mono text-[10px] uppercase tracking-[0.24em] text-white/0 transition-colors hover:text-white/70"
            aria-label={c.nav}
          >
            <span>{c.nav}</span>
            <span className="block h-px w-4 bg-white/30 transition-all duration-500 group-data-[active=true]:w-9 group-data-[active=true]:bg-[#12A8DE]" />
          </button>
        ))}
      </nav>

      {/* copy */}
      {CHAPTERS.map((c, i) => (
        <div
          key={c.id}
          ref={(el) => { copy.current[i] = el; }}
          className={
            c.id === "opening"
              ? "absolute inset-x-6 bottom-[16vh] md:inset-x-10 md:bottom-[14vh]"
              : "absolute inset-x-6 bottom-[12vh] md:bottom-auto md:left-[7vw] md:right-auto md:top-1/2 md:-mt-28 md:max-w-[440px]"
          }
          style={{ visibility: "hidden" }}
        >
          <div className="mb-4 font-mono text-[11px] uppercase tracking-[0.3em] text-[#12A8DE]">
            {c.id === "opening" ? c.kicker : `${pad(i)} — ${c.kicker}`}
          </div>
          <h2
            className={
              c.id === "opening"
                ? "max-w-[14ch] text-[clamp(2.6rem,7.4vw,7.2rem)] font-medium leading-[0.92] tracking-[-0.035em]"
                : "text-[clamp(2rem,3.6vw,3.4rem)] font-medium leading-[0.98] tracking-[-0.03em]"
            }
          >
            {c.title}
          </h2>
          <p className="mt-5 max-w-[36ch] text-[15px] leading-relaxed text-white/60">{c.body}</p>
          {c.id === "opening" && (
            <div className="mt-6 font-mono text-[10px] uppercase tracking-[0.24em] text-white/35">Demo project · Marine Drive, Mumbai · 18.9336° N 72.8236° E</div>
          )}

          {c.id === "neighbourhood" && categories.length > 0 && (
            <div className="mt-7 flex flex-wrap gap-2">
              {["all", ...categories].map((k) => (
                <button
                  key={k}
                  onClick={() => setCategory(k)}
                  className={`rounded-full border px-3.5 py-1.5 font-mono text-[10px] uppercase tracking-[0.2em] transition-colors ${
                    category === k ? "border-[#12A8DE] bg-[#12A8DE]/15 text-[#D6F1FB]" : "border-white/15 text-white/55 hover:border-white/35 hover:text-white/85"
                  }`}
                >
                  {CATEGORY_LABELS[k] ?? k}
                </button>
              ))}
            </div>
          )}

          {c.id === "connectivity" && routeLengthM && (
            <div className="mt-7 flex items-baseline gap-4 border-t border-white/10 pt-5 font-mono uppercase">
              <span ref={meter} className="text-[28px] tracking-[-0.02em] text-[#D6F1FB] tabular-nums">0 m</span>
              <span className="text-[10px] tracking-[0.24em] text-white/45">on foot to {routeLabel}</span>
            </div>
          )}
          {c.feature && c.id !== "connectivity" && (
            <div className="mt-8"><FeatureLink {...c.feature} /></div>
          )}
          {c.id === "connectivity" && (
            <div className="mt-8 flex flex-wrap items-center gap-x-7 gap-y-4">
              <a href="#demo" className="rounded-full bg-gradient-to-r from-[#0068D6] to-[#12A8DE] px-5 py-2.5 font-mono text-[11px] uppercase tracking-[0.22em] text-white transition-opacity hover:opacity-90">
                Book a demo
              </a>
              {c.feature && <FeatureLink {...c.feature} />}
            </div>
          )}
        </div>
      ))}

      <div ref={hint} className="absolute bottom-5 left-1/2 -translate-x-1/2 md:bottom-7 font-mono text-[10px] uppercase tracking-[0.34em] text-white/45">
        <span className="inline-block animate-pulse">Scroll</span>
      </div>
    </div>
  );
}
