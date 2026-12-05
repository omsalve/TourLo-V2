"use client";

import dynamic from "next/dynamic";

// three.js touches window/WebGL on import, so the scene renders in the browser only.
const BlueprintScene = dynamic(() => import("./BlueprintScene"), { ssr: false });

export default function SceneClient() {
  return <BlueprintScene />;
}
