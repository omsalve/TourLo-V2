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
  open: boolean;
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

/** Number that counts to its new value instead of jumping. */
function Count({ value }: { value: number }) {
  const el = useRef<HTMLSpanElement>(null);
  const from = useRef(value);
  useEffect(() => {
    const a = from.current, t0 = performance.now();
    let raf = 0;
    const step = (now: number) => {
      const u = Math.min(1, (now - t0) / 450), k = 1 - Math.pow(1 - u, 3);
      const v = Math.round(a + (value - a) * k);
      if (el.current) el.current.textContent = String(v);
      from.current = v;
      if (u < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [value]);
  return <span ref={el}>{value}</span>;
}

export function UnitSearchUI({ open, units, filters, setFilters, matchCount, selected, setSelected, hover, onClose, onReset }: Props) {
  const [ready, setReady] = useState(false);
  const shown = ready && open;
  // keep the last unit on screen while the card / tag animate out
  const [lastSelected, setLastSelected] = useState<Unit | null>(selected);
  if (selected && selected !== lastSelected) setLastSelected(selected);
  const [lastHover, setLastHover] = useState<Unit | null>(hover);
  if (hover && hover !== lastHover) setLastHover(hover);
  const card = selected ?? lastSelected;
  const tagUnit = hover ?? lastHover;
  const tagOn = !!hover && hover.index !== selected?.index;
  const [barOpen, setBarOpen] = useState(true); // filter bar on small screens
  const tag = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let raf = 0;
    const loop = () => { if (tag.current) tag.current.style.transform = `translate3d(${hoverPoint.x}px, ${hoverPoint.y}px, 0)`; raf = requestAnimationFrame(loop); };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);
  useEffect(() => { const r = requestAnimationFrame(() => setReady(true)); return () => cancelAnimationFrame(r); }, []);
  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => { if (e.key !== "Escape") return; if (selected) setSelected(null); else onClose(); };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [open, selected, setSelected, onClose]);

  const counts = units.reduce((c, u) => ((c[u.status] += 1), c), { available: 0, reserved: 0, sold: 0 } as Record<Status, number>);
  const set = <K extends keyof Filters>(k: K, v: Filters[K]) => setFilters({ ...filters, [k]: v });
  const dirty = JSON.stringify(filters) !== JSON.stringify({ area: AREA_RANGE, budget: BUDGET_RANGE, beds: [], baths: [], facing: [], status: [] });
  const enter = (d: number) => `transition-all duration-700 ease-[cubic-bezier(.2,.7,.2,1)] ${d ? "delay-150" : ""} ${shown ? "opacity-100 translate-y-0" : "opacity-0 translate-y-4"}`;

  return (
    <div className={`pointer-events-none fixed inset-0 z-20 select-none text-[#E6EDF3] ${open ? "" : "[&_*]:!pointer-events-none"}`} aria-hidden={!open}>
      {/* scrims keep the UI legible over the city */}
      <div className={`absolute inset-x-0 top-0 h-64 bg-gradient-to-b from-[#0E1116]/85 via-[#0E1116]/40 to-transparent ${enter(0)}`} />
      <div className={`absolute inset-x-0 bottom-0 h-56 bg-gradient-to-t from-[#0E1116]/80 to-transparent ${enter(0)}`} />

      {/* header */}
      <div className={`absolute inset-x-5 top-5 flex items-start justify-between md:inset-x-8 md:top-7 ${enter(0)}`}>
        <div className="pointer-events-auto">
          <button onClick={onClose} className="group mb-5 flex items-center gap-2.5 font-mono text-[10px] uppercase tracking-[0.26em] text-white/60 transition-colors hover:text-white">
            <span className="text-[#12A8DE] transition-transform duration-300 group-hover:-translate-x-1">←</span> Back to the story
          </button>
          <div className="font-mono text-[10px] uppercase tracking-[0.3em] text-[#12A8DE]">TourLo feature · Inventory</div>
          <h1 className="mt-2 text-[clamp(1.8rem,3.2vw,3rem)] font-medium leading-none tracking-[-0.03em]">Unit search</h1>
          <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1.5 font-mono text-[10px] uppercase tracking-[0.18em] text-white/55">
            {(["available", "reserved", "sold"] as Status[]).map((s) => (
              <span key={s} className="flex items-center gap-2">
                <span className="h-2 w-2 rounded-[2px]" style={{ background: STATUS_HEX[s], boxShadow: `0 0 10px ${STATUS_HEX[s]}` }} />
                {counts[s]} {STATUS_LABEL[s]}
              </span>
            ))}
          </div>
        </div>
        <Compass />
      </div>

      {/* unit card */}
      <aside
        className={`pointer-events-auto absolute right-5 top-28 w-[300px] rounded-xl ${glass} transition-all duration-500 ease-[cubic-bezier(.2,.7,.2,1)] md:right-8 md:top-32 ${
          selected && open ? "translate-x-0 opacity-100" : "pointer-events-none translate-x-6 opacity-0"
        } max-md:inset-x-5 max-md:top-auto max-md:bottom-24 max-md:w-auto`}
      >
        {card && (
          <div key={card.id} className="p-5" style={{ animation: "tl-fade-up 0.5s cubic-bezier(.2,.7,.2,1) both" }}>
            <div className="h-[2px] w-full rounded-full bg-gradient-to-r from-[#0068D6] to-[#12A8DE]" />
            <div className="mt-4 flex items-start justify-between">
              <div>
                <div className={label}>Unit</div>
                <div className="mt-1 text-[34px] font-medium leading-none tracking-[-0.03em]">{card.id}</div>
                <div className="mt-2 font-mono text-[10px] uppercase tracking-[0.2em] text-white/45">Level {String(card.floor).padStart(2, "0")} · Type {card.type === "P" ? "Penthouse" : card.type}</div>
              </div>
              <button onClick={() => setSelected(null)} aria-label="Close unit" className="grid h-8 w-8 place-items-center rounded-full border border-white/10 text-white/60 transition-colors hover:border-white/30 hover:text-white">×</button>
            </div>
            <div className="mt-4">
              <Row k="Area" v={fmtSqft(card.areaSqft)} />
              <Row k="Price" v={fmtCr(card.priceCr)} />
              <Row k="Bedrooms" v={card.beds} />
              <Row k="Bathrooms" v={card.baths} />
              <Row k="Facing" v={card.facing.join(" · ")} />
              <Row k="Availability" v={STATUS_LABEL[card.status]} accent={STATUS_HEX[card.status]} />
            </div>
            <div className="mt-5 grid grid-cols-2 gap-2">
              {["Media gallery", "360° panorama"].map((t) => (
                <button key={t} className="rounded-md border border-white/12 py-2.5 font-mono text-[10px] uppercase tracking-[0.18em] text-white/80 transition-colors hover:border-[#12A8DE]/70 hover:bg-[#12A8DE]/10 hover:text-white">{t}</button>
              ))}
            </div>
            <button className="mt-2 w-full rounded-md bg-gradient-to-r from-[#0068D6] to-[#12A8DE] py-2.5 font-mono text-[10px] uppercase tracking-[0.22em] text-white transition-opacity hover:opacity-90 disabled:opacity-40" disabled={card.status === "sold"}>
              {card.status === "sold" ? "Sold" : "Enquire about this unit"}
            </button>
          </div>
        )}
      </aside>

      {/* hover tag */}
      <div ref={tag} className="pointer-events-none absolute left-0 top-0 z-30">
        {tagUnit && (
          <div className={`-translate-x-1/2 -translate-y-[calc(100%+14px)] rounded-md transition-[opacity,scale] duration-200 ease-out ${tagOn ? "scale-100 opacity-100" : "scale-95 opacity-0"}`}>
          <div className="rounded-md border border-white/10 bg-[#0A0E14]/85 px-3 py-2 font-mono text-[10px] uppercase tracking-[0.16em] backdrop-blur-md">
            <div className="flex items-center gap-2 whitespace-nowrap text-white/90">
              <span className="h-1.5 w-1.5 rounded-full" style={{ background: STATUS_HEX[tagUnit.status] }} />
              {tagUnit.id} · {tagUnit.beds} BR · {STATUS_LABEL[tagUnit.status]}
            </div>
            <div className="mt-1 whitespace-nowrap text-white/50">{fmtSqft(tagUnit.areaSqft)} · {fmtCr(tagUnit.priceCr)}</div>
          </div>
          </div>
        )}
      </div>

      {/* filter bar */}
      <div className={`pointer-events-auto absolute inset-x-3 bottom-3 md:inset-x-8 md:bottom-7 ${enter(120)}`}>
        <div className="mb-3 flex items-end justify-between px-1">
          <div className="flex items-baseline gap-4">
            <span className="text-[13px] text-white/80"><span className="font-mono text-[#9FDDF7] tabular-nums"><Count value={matchCount} /></span> of {units.length} homes match</span>
            {dirty && <button onClick={onReset} className="font-mono text-[10px] uppercase tracking-[0.22em] text-white/45 underline-offset-4 hover:text-white hover:underline">Reset</button>}
          </div>
          <div className="flex items-center gap-4">
            <span className="hidden font-mono text-[9px] uppercase tracking-[0.22em] text-white/30 md:block">Illustrative inventory · demo project</span>
            <button onClick={() => setBarOpen(!barOpen)} className="font-mono text-[10px] uppercase tracking-[0.22em] text-white/60 md:hidden">{barOpen ? "Hide filters" : "Filters"}</button>
          </div>
        </div>
        <div className={`overflow-x-auto rounded-xl ${glass} ${barOpen ? "" : "max-md:hidden"}`}>
          <div className="flex min-w-[980px] divide-x divide-white/[0.06]">
            <Group title="Area" value={`${filters.area[0].toLocaleString("en-IN")}–${filters.area[1].toLocaleString("en-IN")} sq ft`}>
              <Range min={AREA_RANGE[0]} max={AREA_RANGE[1]} step={50} value={filters.area} onChange={(v) => set("area", v)} />
            </Group>
            <Group title="Budget" value={`₹${filters.budget[0]}–${filters.budget[1]} Cr`}>
              <Range min={BUDGET_RANGE[0]} max={BUDGET_RANGE[1]} step={0.5} value={filters.budget} onChange={(v) => set("budget", v)} />
            </Group>
            <Group title="Bedrooms"><Chips options={[2, 3, 4]} value={filters.beds} onChange={(v) => set("beds", v)} /></Group>
            <Group title="Bathrooms"><Chips options={[2, 3, 4]} value={filters.baths} onChange={(v) => set("baths", v)} /></Group>
            <Group title="Facing"><Chips options={["N", "E", "S", "W"] as Facing[]} value={filters.facing} onChange={(v) => set("facing", v)} /></Group>
            <Group title="Availability">
              <Chips
                options={["available", "reserved", "sold"] as Status[]}
                value={filters.status}
                onChange={(v) => set("status", v)}
                render={(s) => (<><span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: STATUS_HEX[s] }} />{STATUS_LABEL[s]}</>)}
              />
            </Group>
          </div>
        </div>
      </div>
    </div>
  );
}
