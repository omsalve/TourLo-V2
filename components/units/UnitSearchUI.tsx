"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  AREA_RANGE, BUDGET_RANGE, fmtCr, fmtSqft, STATUS_HEX, STATUS_LABEL,
  type Facing, type Filters, type Status, type Unit,
} from "@/lib/units/inventory";
import { seq } from "@/lib/sequence/store";

/** Pointer position for the hover tag, written by the 3D layer on every move (no re-render). */
export const hoverPoint = { x: 0, y: 0 };

type Props = {
  units: Unit[];
  filters: Filters;
  setFilters: (f: Filters) => void;
  matchCount: number;
  selected: Unit | null;
  setSelected: (u: Unit | null) => void;
  hover: Unit | null;
  onClose: () => void;
  onReset: () => void;
};

const glass = "border border-white/[0.08] bg-[#0A0E14]/78 backdrop-blur-xl shadow-[0_20px_60px_-20px_rgba(0,0,0,0.6)]";
const label = "font-mono text-[10px] uppercase tracking-[0.24em] text-white/45";

function toggle<T>(list: T[], v: T) { return list.includes(v) ? list.filter((x) => x !== v) : [...list, v]; }

function Group({ title, value, children }: { title: string; value?: string; children: ReactNode }) {
  return (
    <div className="min-w-[150px] flex-1 px-5 py-4">
      <div className="mb-3 flex items-baseline justify-between gap-3">
        <span className={label}>{title}</span>
        {value && <span className="font-mono text-[10px] tracking-[0.08em] text-[#9FDDF7] tabular-nums">{value}</span>}
      </div>
      {children}
    </div>
  );
}

function Chips<T extends string | number>({ options, value, onChange, render }: { options: T[]; value: T[]; onChange: (v: T[]) => void; render?: (o: T) => ReactNode }) {
  return (
    <div className="flex gap-1.5">
      {options.map((o) => {
        const on = value.includes(o);
        return (
          <button
            key={String(o)}
            onClick={() => onChange(toggle(value, o))}
            aria-pressed={on}
            className={`flex h-8 min-w-8 items-center justify-center gap-1.5 rounded-md border px-2.5 font-mono text-[11px] tracking-[0.08em] transition-all duration-200 ${
              on ? "border-[#12A8DE]/80 bg-[#12A8DE]/15 text-[#DDF4FC] shadow-[0_0_18px_-6px_#12A8DE]" : "border-white/10 text-white/60 hover:border-white/25 hover:text-white/90"
            }`}
          >
            {render ? render(o) : o}
          </button>
        );
      })}
    </div>
  );
}

/** Two-thumb range on top of two native range inputs (keyboard and touch come for free). */
function Range({ min, max, step, value, onChange }: { min: number; max: number; step: number; value: [number, number]; onChange: (v: [number, number]) => void }) {
  const a = ((value[0] - min) / (max - min)) * 100, b = ((value[1] - min) / (max - min)) * 100;
  return (
    <div className="tl-range relative h-8">
      <div className="absolute inset-x-0 top-1/2 h-px -translate-y-1/2 bg-white/15" />
      <div className="absolute top-1/2 h-[2px] -translate-y-1/2 bg-gradient-to-r from-[#0068D6] to-[#12A8DE]" style={{ left: `${a}%`, right: `${100 - b}%` }} />
      <input type="range" min={min} max={max} step={step} value={value[0]} aria-label="Minimum"
        onChange={(e) => onChange([Math.min(+e.target.value, value[1] - step), value[1]])} />
      <input type="range" min={min} max={max} step={step} value={value[1]} aria-label="Maximum"
        onChange={(e) => onChange([value[0], Math.max(+e.target.value, value[0] + step)])} />
    </div>
  );
}

function Compass() {
  const ring = useRef<HTMLDivElement>(null), txt = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    let raf = 0;
    const names = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
    const loop = () => {
      const h = seq.heading;
      if (ring.current) ring.current.style.transform = `rotate(${-h}deg)`;
      if (txt.current) txt.current.textContent = names[Math.round(h / 45) % 8];
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);
  return (
    <div className="relative grid h-[68px] w-[68px] place-items-center rounded-full border border-white/15 bg-[#0A0E14]/60 backdrop-blur-md">
      <div ref={ring} className="absolute inset-0">
        <span className="absolute left-1/2 top-1 -translate-x-1/2 font-mono text-[8px] text-[#12A8DE]">N</span>
        <span className="absolute left-1/2 top-0 h-2 w-px -translate-x-1/2 bg-[#12A8DE]" />
      </div>
      <span ref={txt} className="font-mono text-[15px] tracking-[0.06em] text-white/90">N</span>
    </div>
  );
}

function Row({ k, v, accent }: { k: string; v: ReactNode; accent?: string }) {
  return (
    <div className="flex items-baseline justify-between border-b border-white/[0.06] py-2.5">
      <span className={label}>{k}</span>
      <span className="font-mono text-[13px] tracking-[0.02em] text-white/90 tabular-nums" style={accent ? { color: accent } : undefined}>{v}</span>
    </div>
  );
}
