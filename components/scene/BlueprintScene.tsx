"use client";

import { Suspense, useEffect, useRef, useState } from "react";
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

const M = (f: string) => MODEL_BASE + f;
const ALL_MODELS = [
  "tourlo_hero_v01.glb", "tourlo_poi_bombay_hospital_v01.glb", "tourlo_poi_churchgate_wrhq_v01.glb",
  "tourlo_poi_churchgate_station_v01.glb", "tourlo_poi_eros_cinema_v01.glb", "tourlo_poi_wankhede_stadium_v01.glb",
  "tourlo_poi_cathedral_school_v01.glb", "tourlo_city_roads_v01.glb", "tourlo_route_hero_churchgate_v01.glb",
];
if (typeof window !== "undefined") for (const f of ALL_MODELS) useGLTF.preload(M(f), false, true);

export type ViewPreset = "seafront" | "hero" | "backbay" | "full" | "horizon";
/** Inspection camera presets (the scroll camera replaces these later). */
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

export default function BlueprintScene() {
  const [osm, setOsm] = useState<OsmScene | null | undefined>(undefined);
  const [layers, setLayers] = useState<LayerToggles>({ buildings: true, roads: true, sea: true, rail: true, grid: true });
  const [activeRoute, setActiveRoute] = useState<string | null>("churchgate_station");
  const [xray, setXray] = useState(false);
  const [showLandmarks, setShowLandmarks] = useState(true);
  const [preset, setPreset] = useState<ViewPreset>(() => {
    if (typeof window === "undefined") return "hero";
    const v = new URLSearchParams(window.location.search).get("view");
    return v === "full" || v === "backbay" || v === "seafront" || v === "horizon" ? v : "hero";
  });

  const ripple = useRef<RippleState>({ start: null, origin: [0, 0], reach: 1800, duration: 4.8 });
  useEffect(() => { loadOsmScene().then(setOsm).catch(() => setOsm(null)); }, []);
  const sendRipple = () => {
    const e = osm?.placements.hero.entrance;
    ripple.current = { ...ripple.current, origin: e ? [e[0], e[2]] : [-21.6, 0], start: performance.now() };
  };

  const hero = osm?.placements.hero;
  const route = osm?.routes.find((r) => r.to === activeRoute) ?? null;

  return (
    <div className="fixed inset-0" style={{ background: SCENE.background }}>
      <Canvas
        flat
        dpr={[1, 2]}
        gl={{ antialias: true, powerPreference: "high-performance" }}
        camera={{ fov: 30, near: 2, far: 40000, position: [650, 1450, 1150] }}
      >
        <color attach="background" args={[SCENE.background]} />
        <LineResolution />
        <CameraPresets preset={preset} osm={osm} />
        <Suspense fallback={null}>
          {osm && <OsmLayers osm={osm} layers={layers} />}
          {osm?.surf && <SurfGround osm={osm} ripple={ripple} visible={layers.sea} />}
          <BlueprintModel url={M("tourlo_hero_v01.glb")} position={hero?.position} rotationY={hero?.rotationY} glow xray={xray} name="hero" />
          {osm && showLandmarks && osm.placements.landmarks.map((l) => (
            <BlueprintModel key={l.id} name={l.id} url={M(l.model)} position={l.position} rotationY={l.rotationY} glow={l.id === activeRoute} />
          ))}
          {osm && route && <RouteLine route={route} />}
          {osm === null && <SchematicFallback showRoute={activeRoute !== null} />}
        </Suspense>
        <MapControls makeDefault enableDamping dampingFactor={0.08} maxPolarAngle={1.42} minDistance={40} maxDistance={16000} target={[-120, 0, -120]} />
        <EffectComposer multisampling={4}>
          <Bloom mipmapBlur intensity={GLOW.bloom.intensity} luminanceThreshold={GLOW.bloom.threshold} luminanceSmoothing={GLOW.bloom.smoothing} radius={GLOW.bloom.radius} />
        </EffectComposer>
      </Canvas>
      <Hud
        osm={osm} layers={layers} setLayers={setLayers} activeRoute={activeRoute} setActiveRoute={setActiveRoute}
        xray={xray} setXray={setXray} showLandmarks={showLandmarks} setShowLandmarks={setShowLandmarks}
        preset={preset} setPreset={setPreset} onRipple={osm?.surf ? sendRipple : undefined}
      />
    </div>
  );
}
