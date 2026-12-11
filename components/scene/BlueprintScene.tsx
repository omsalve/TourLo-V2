"use client";

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { MapControls, useGLTF } from "@react-three/drei";
import { Bloom, EffectComposer } from "@react-three/postprocessing";
import { BlueprintModel, MODEL_BASE } from "./BlueprintModel";
import { OsmLayers, RouteLine, type LayerToggles } from "./OsmLayers";
import { Hud } from "./Hud";
import { SurfGround, type RippleState } from "./SurfGround";
import { loadOsmScene, type OsmScene } from "@/lib/blueprint/osmData";
import { syncLineResolution } from "@/lib/blueprint/lines";
import { GLOW, SCENE } from "@/lib/blueprint/theme";
import { CameraRig } from "@/components/sequence/CameraRig";
import { SmoothScroll } from "@/components/sequence/SmoothScroll";
import { SequenceOverlay } from "@/components/sequence/SequenceOverlay";
import { useSeqValue } from "@/components/sequence/useSeqValue";
import { buildKeys, CUES } from "@/lib/sequence/timeline";
import { scroller, seq, smooth, TOTAL_VH } from "@/lib/sequence/store";
import { smoothDamp, spring } from "@/lib/anim";
import { RevealDriver } from "./RevealDriver";
import { UnitTower, type UnitVisual } from "@/components/units/UnitTower";
import { UnitCamera } from "@/components/units/UnitCamera";
import { UnitSearchUI, hoverPoint } from "@/components/units/UnitSearchUI";
import { buildInventory, DEFAULT_FILTERS, matches, type Filters, type Unit } from "@/lib/units/inventory";

const featureFromHash = () => (typeof window === "undefined" ? null : window.location.hash.match(/^#feature-([\w-]+)/)?.[1] ?? null);

const M = (f: string) => MODEL_BASE + f;
const ALL_MODELS = [
  "tourlo_hero_v01.glb", "tourlo_poi_bombay_hospital_v01.glb", "tourlo_poi_churchgate_wrhq_v01.glb",
  "tourlo_poi_churchgate_station_v01.glb", "tourlo_poi_eros_cinema_v01.glb", "tourlo_poi_wankhede_stadium_v01.glb",
  "tourlo_poi_cathedral_school_v01.glb", "tourlo_city_roads_v01.glb", "tourlo_route_hero_churchgate_v01.glb",
];
if (typeof window !== "undefined") for (const f of ALL_MODELS) useGLTF.preload(M(f), false, true);

export type ViewPreset = "seafront" | "hero" | "backbay" | "full" | "horizon";
/** Inspection camera presets (the cinematic camera rail replaces these in the sequence work). */
function CameraPresets({ preset, osm }: { preset: ViewPreset; osm: OsmScene | null | undefined }) {
  const { camera, controls } = useThree();
  useEffect(() => {
    const c = controls as unknown as { target: { set: (x: number, y: number, z: number) => void }; update: () => void } | null;
    const z1 = osm ? osm.rect.z0 : -12000;
    const views: Record<ViewPreset, [number[], number[]]> = {
      seafront: [[-330, 120, 190], [-60, 0, -10]],
      hero: [[650, 1450, 1150], [-120, 0, -120]],
      backbay: [[1400, 3200, 2600], [-900, 0, -1600]],
      full: [[5200, 9800, 4200], [-600, 0, z1 * 0.45]],
      horizon: [[400, 70, 1400], [-600, 0, -9000]], // URL-only (?view=horizon): grazing check of the far city
    };
    const [p, t] = views[preset];
    camera.position.set(p[0], p[1], p[2]);
    c?.target.set(t[0], t[1], t[2]); c?.update();
  }, [preset, camera, controls, osm]);
  return null;
}

function LineResolution() {
  const { scene, size } = useThree();
  useFrame(() => syncLineResolution(scene, size.width, size.height));
  return null;
}

/** Scene without OSM data: the schematic roads + route from Blender, hero at the origin. */
function SchematicFallback({ showRoute }: { showRoute: boolean }) {
  return (
    <>
      <BlueprintModel url={M("tourlo_city_roads_v01.glb")} />
      {showRoute && <BlueprintModel url={M("tourlo_route_hero_churchgate_v01.glb")} glow />}
      <BlueprintModel url={M("tourlo_poi_churchgate_station_v01.glb")} position={[640, 0, 30]} glow={showRoute} />
      <gridHelper args={[2400, 48, "#1D2733", "#161D26"]} position={[200, -0.05, 0]} />
    </>
  );
}

/** Eases the cutaway plane between floors: sweeps down from the crown to an open floor and back up. */
function ClipAnimator({ plane, target }: { plane: THREE.Plane; target: number | null }) {
  const sp = useRef(spring(118));
  useFrame((_, dt) => {
    const s = sp.current;
    if (target === null && plane.constant > 1e5) return;
    if (plane.constant > 1e5) { s.value = 118; s.velocity = 0; }
    const moving = smoothDamp(s, target ?? 118, 0.55, Math.min(dt, 1 / 20));
    plane.setComponents(0, -1, 0, target === null && !moving ? 1e6 : s.value);
  });
  return null;
}

const LANDMARK_NAMES: Record<string, string> = {
  bombay_hospital: "Bombay Hospital", wr_hq_churchgate: "Western Railway HQ", churchgate_station: "Churchgate Station",
  eros_cinema: "Eros Cinema", wankhede_stadium: "Wankhede Stadium", cathedral_school: "Cathedral School",
};

/**
 * The site: a scroll-driven cinematic sequence over the blueprint city.
 * `?dev` (or `?view=…`) opens the inspector instead: free camera, layer toggles, route buttons.
 */
export default function BlueprintScene() {
  const [dev] = useState(() => {
    if (typeof window === "undefined") return false;
    const q = new URLSearchParams(window.location.search);
    return q.has("dev") || q.has("view");
  });
  const [osm, setOsm] = useState<OsmScene | null | undefined>(undefined);
  const [layers, setLayers] = useState<LayerToggles>({ buildings: true, roads: true, sea: true, rail: true, grid: true });
  const [activeRoute, setActiveRoute] = useState<string | null>("churchgate_station");
  const [xray, setXray] = useState(false);
  const [showLandmarks, setShowLandmarks] = useState(true);
  const [category, setCategory] = useState("all");
  const [preset, setPreset] = useState<ViewPreset>(() => {
    if (typeof window === "undefined") return "hero";
    const v = new URLSearchParams(window.location.search).get("view");
    return v === "full" || v === "backbay" || v === "seafront" || v === "horizon" ? v : "hero";
  });

  const [selected, setSelected] = useState<Unit | null>(null);
  const [hoverId, setHoverId] = useState<number | null>(null);
  // feature views (opened from the chapter buttons via #feature-<slug>)
  const [feature, setFeature] = useState<string | null>(featureFromHash);
  const [unitsMounted, setUnitsMounted] = useState(() => featureFromHash() === "inventory"); // stays mounted after first open, so exits can animate
  useEffect(() => {
    const on = () => {
      const f = featureFromHash();
      setFeature(f); setSelected(null); setHoverId(null); document.body.style.cursor = "";
      if (f === "inventory") setUnitsMounted(true);
    };
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  const unitMode = feature === "inventory" && osm !== undefined;
  const closeFeature = useCallback(() => {
    history.replaceState(null, "", window.location.pathname + window.location.search);
    setFeature(null); setSelected(null); setHoverId(null);
    document.body.style.cursor = "";
  }, []);
  useEffect(() => {
    if (dev) return;
    if (unitMode) scroller.current?.stop(); else scroller.current?.start();
  }, [unitMode, dev]);

  // unit search state
  const heroRot = osm?.placements.hero.rotationY ?? 0;
  const heroPos: [number, number, number] = osm?.placements.hero.position ?? [0, 0, 0];
  const inventory = useMemo(() => buildInventory(heroRot), [heroRot]);
  const [filters, setFilters] = useState<Filters>(DEFAULT_FILTERS);
  const matched = useMemo(() => inventory.units.map((u) => matches(u, filters)), [inventory, filters]);
  const visual = useCallback((u: Unit): UnitVisual => {
    if (selected) {
      // floors above are hidden by UnitTower as the cutaway plane sweeps past them
      if (u.floor === selected.floor) return u.index === selected.index ? "selected" : "hidden";
    }
    if (!matched[u.index]) return "dim";
    return u.index === hoverId ? "hover" : "match";
  }, [selected, matched, hoverId]);
  const pickable = useCallback((u: Unit) => matched[u.index] && (!selected || u.floor < selected.floor), [matched, selected]);
  const onHover = useCallback((u: Unit | null, x: number, y: number) => {
    hoverPoint.x = x; hoverPoint.y = y;
    setHoverId((old) => (old === (u?.index ?? null) ? old : u?.index ?? null));
  }, []);
  const clipTarget = unitMode && selected ? inventory.floorY(selected.floor) + 1.3 : null;
  const clipPlane = useMemo(() => new THREE.Plane(new THREE.Vector3(0, -1, 0), 1e6), []);
  const revealCenter = useMemo<[number, number]>(() => [heroPos[0], heroPos[2]], [heroPos[0], heroPos[2]]); // eslint-disable-line react-hooks/exhaustive-deps
  const revealMax = osm
    ? Math.max(...[[osm.rect.x0, osm.rect.z0], [osm.rect.x1, osm.rect.z0], [osm.rect.x0, osm.rect.z1], [osm.rect.x1, osm.rect.z1]].map(([x, z]) => Math.hypot(x - heroPos[0], z - heroPos[2])))
    : 3000;

  const ripple = useRef<RippleState>({ start: null, origin: [0, 0], reach: 1800, duration: 4.8 });
  useEffect(() => { loadOsmScene().then(setOsm).catch(() => setOsm(null)); }, []);
  const sendRipple = () => {
    const e = osm?.placements.hero.entrance;
    ripple.current = { ...ripple.current, origin: e ? [e[0], e[2]] : [-21.6, 0], start: performance.now() };
  };

  // sequence phases (discrete, re-render only on change)
  const hoodOn = useSeqValue((t) => t >= CUES.hoodGlow[0] && t <= CUES.hoodGlow[1], !dev);
  const connectOn = useSeqValue((t) => t >= CUES.route[0] - 0.04, !dev);
  const seqRoute = osm === undefined ? null : buildKeys(osm).routeId;

  const hero = osm?.placements.hero;
  const routeId = dev ? activeRoute : seqRoute;
  const route = osm?.routes.find((r) => r.to === routeId) ?? null;
  const categories = osm ? [...new Set(osm.placements.landmarks.map((l) => l.category))] : [];
  const landmarkState = (id: string, cat: string) => {
    if (dev) return { visible: showLandmarks, glow: id === activeRoute };
    const inCat = category === "all" || cat === category;
    return { visible: !(hoodOn && !inCat), glow: (hoodOn && inCat) || (connectOn && id === seqRoute) };
  };
  const routeProgress = () => smooth(CUES.route[0], CUES.route[1], seq.t);

  return (
    <>
      <div className="fixed inset-0" style={{ background: SCENE.background }}>
        <Canvas
          flat
          dpr={[1, 2]}
          gl={{ antialias: true, powerPreference: "high-performance" }}
          onCreated={({ gl }) => { gl.localClippingEnabled = true; }}
          camera={{ fov: 30, near: 2, far: 40000, position: [650, 1450, 1150] }}
        >
          <color attach="background" args={[SCENE.background]} />
          <LineResolution />
          {dev && <CameraPresets preset={preset} osm={osm} />}
          {osm && <RevealDriver center={revealCenter} maxRadius={revealMax} />}
          <ClipAnimator plane={clipPlane} target={clipTarget} />
          {unitMode && <UnitCamera heroPosition={heroPos} rotationY={heroRot} selected={selected} />}
          {!dev && !unitMode && osm !== undefined && <CameraRig osm={osm} onRipple={osm?.surf ? sendRipple : () => {}} />}
          <Suspense fallback={null}>
            {osm && <OsmLayers osm={osm} layers={layers} />}
            {osm?.surf && <SurfGround osm={osm} ripple={ripple} visible={layers.sea} />}
            <BlueprintModel url={M("tourlo_hero_v01.glb")} position={hero?.position} rotationY={hero?.rotationY} glow xray={xray} name="hero" ghost={unitMode} clipPlane={clipPlane} reveal="height" />
            {unitsMounted && (
              <UnitTower
                units={inventory.units} active={unitMode} visual={visual} pickable={pickable} selected={selected} clipPlane={clipPlane}
                onHover={onHover} onSelect={setSelected} position={heroPos} rotationY={heroRot}
              />
            )}
            {osm && osm.placements.landmarks.map((l) => {
              const st = landmarkState(l.id, l.category);
              return (
                <BlueprintModel key={l.id} name={l.id} url={M(l.model)} position={l.position} rotationY={l.rotationY} glow={st.glow} visible={st.visible} reveal="radial" />
              );
            })}
            {osm && route && !unitMode && (dev ? <RouteLine key={route.to} route={route} /> : connectOn && <RouteLine route={route} progress={routeProgress} />)}
            {osm === null && <SchematicFallback showRoute={dev ? activeRoute !== null : connectOn} />}
          </Suspense>
          {dev && !unitMode && <MapControls makeDefault enableDamping dampingFactor={0.08} maxPolarAngle={1.42} minDistance={40} maxDistance={16000} target={[-120, 0, -120]} />}
          <EffectComposer multisampling={4}>
            <Bloom mipmapBlur intensity={GLOW.bloom.intensity} luminanceThreshold={GLOW.bloom.threshold} luminanceSmoothing={GLOW.bloom.smoothing} radius={GLOW.bloom.radius} />
          </EffectComposer>
        </Canvas>
        {dev && !unitMode && (
          <Hud
            osm={osm} layers={layers} setLayers={setLayers} activeRoute={activeRoute} setActiveRoute={setActiveRoute}
            xray={xray} setXray={setXray} showLandmarks={showLandmarks} setShowLandmarks={setShowLandmarks}
            preset={preset} setPreset={setPreset} onRipple={osm?.surf ? sendRipple : undefined}
          />
        )}
      </div>
      {!dev && (
        <>
          <SmoothScroll />
          <SequenceOverlay
            ready={osm !== undefined}
            hidden={unitMode}
            categories={categories}
            category={category}
            setCategory={setCategory}
            routeLabel={(seqRoute && LANDMARK_NAMES[seqRoute]) || "the station"}
            routeLengthM={route?.lengthM ?? null}
          />
          <div aria-hidden style={{ height: `${TOTAL_VH}vh` }} />
        </>
      )}
      {unitsMounted && (
        <UnitSearchUI
          open={unitMode}
          units={inventory.units} filters={filters} setFilters={setFilters}
          matchCount={matched.filter(Boolean).length}
          selected={selected} setSelected={setSelected}
          hover={hoverId !== null ? inventory.units[hoverId] : null}
          onClose={closeFeature} onReset={() => setFilters(DEFAULT_FILTERS)}
        />
      )}
    </>
  );
}
