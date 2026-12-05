"use client";

import type { Dispatch, SetStateAction } from "react";
import type { OsmScene } from "@/lib/blueprint/osmData";
import type { LayerToggles } from "./OsmLayers";
import type { ViewPreset } from "./BlueprintScene";

const LABELS: Record<string, string> = {
  bombay_hospital: "Bombay Hospital", wr_hq_churchgate: "Western Railway HQ", churchgate_station: "Churchgate Station",
  eros_cinema: "Eros Cinema", wankhede_stadium: "Wankhede Stadium", cathedral_school: "Cathedral School",
};

type Props = {
  osm: OsmScene | null | undefined;
  layers: LayerToggles; setLayers: Dispatch<SetStateAction<LayerToggles>>;
  activeRoute: string | null; setActiveRoute: (v: string | null) => void;
  xray: boolean; setXray: (v: boolean) => void;
  showLandmarks: boolean; setShowLandmarks: (v: boolean) => void;
  preset: ViewPreset; setPreset: (v: ViewPreset) => void;
  onRipple?: () => void;
};

const chip = (on: boolean) =>
  `px-2 py-1 rounded border text-[11px] tracking-wide transition-colors ${on ? "border-[#12A8DE] text-[#cfe9f6] bg-[#12A8DE]/10" : "border-white/10 text-white/45 hover:text-white/75"}`;

/** Dev panel for checking the scene setup. Not part of the final site. */
export function Hud({ osm, layers, setLayers, activeRoute, setActiveRoute, xray, setXray, showLandmarks, setShowLandmarks, preset, setPreset, onRipple }: Props) {
  const status = osm === undefined ? "loading map…" : osm ? `OpenStreetMap · ${osm.counts.buildings} buildings · ${osm.counts.roads} roads` : "schematic streets — run `npm run osm`";
  return (
    <>
      <div className="pointer-events-auto absolute left-4 top-4 w-[300px] rounded-md border border-white/10 bg-[#0B0E13]/85 p-3 font-mono text-[11px] text-white/70 backdrop-blur">
        <div className="mb-1 text-[10px] uppercase tracking-[0.2em] text-[#12A8DE]">TourLo · scene setup</div>
        <div className="mb-3 text-white/55">{status}</div>
        <div className="mb-1 text-white/40">View</div>
        <div className="mb-3 flex flex-wrap gap-1">
          {([["seafront", "Seafront"], ["hero", "Residence"], ["backbay", "Back Bay"], ["full", "To the Sea Link"]] as [ViewPreset, string][]).map(([k, label]) => (
            <button key={k} className={chip(preset === k)} onClick={() => setPreset(k)}>{label}</button>
          ))}
        </div>
        <div className="mb-1 text-white/40">Layers</div>
        <div className="mb-3 flex flex-wrap gap-1">
          {(Object.keys(layers) as (keyof LayerToggles)[]).map((k) => (
            <button key={k} className={chip(layers[k])} onClick={() => setLayers((l) => ({ ...l, [k]: !l[k] }))}>{k}</button>
          ))}
          <button className={chip(showLandmarks)} onClick={() => setShowLandmarks(!showLandmarks)}>landmarks</button>
          <button className={chip(xray)} onClick={() => setXray(!xray)}>hero x-ray</button>
          {onRipple && <button className={chip(false)} onClick={onRipple}>send ripple</button>}
        </div>
        <div className="mb-1 text-white/40">Route from the hero entrance</div>
        <div className="flex flex-wrap gap-1">
          <button className={chip(activeRoute === null)} onClick={() => setActiveRoute(null)}>none</button>
          {(osm ? osm.routes.map((r) => r.to) : ["churchgate_station"]).map((id) => {
            const r = osm?.routes.find((x) => x.to === id);
            return (
              <button key={id} className={chip(activeRoute === id)} onClick={() => setActiveRoute(id)}>
                {LABELS[id] ?? id}{r ? ` · ${Math.round(r.lengthM)} m` : ""}
              </button>
            );
          })}
        </div>
        {osm && osm.flags.length > 0 && (
          <details className="mt-3 text-amber-200/70">
            <summary className="cursor-pointer">{osm.flags.length} placement note(s)</summary>
            <ul className="mt-1 list-disc pl-4">{osm.flags.map((f) => <li key={f}>{f}</li>)}</ul>
          </details>
        )}
        <div className="mt-3 text-white/30">drag = pan · right-drag = orbit · scroll = zoom</div>
      </div>
      <div className="pointer-events-none absolute bottom-3 right-4 font-mono text-[10px] text-white/35">
        {osm ? osm.attribution : "Street layout: illustrative"}
      </div>
    </>
  );
}
