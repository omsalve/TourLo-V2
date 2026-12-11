// "Drawing in" reveal for the blueprint: the city draws outward from the residence as a radial wave
// with a bright cyan front, and the tower draws itself up floor by floor. Implemented as a tiny shader
// patch on the existing line and fill materials (no extra geometry, no extra draw calls).
import * as THREE from "three";

type Group = { uRevealR: { value: number }; uRevealEdge: { value: number }; uRevealC: { value: THREE.Vector2 } };

export const REVEAL: Record<"radial" | "height", Group> = {
  radial: { uRevealR: { value: 1e9 }, uRevealEdge: { value: 420 }, uRevealC: { value: new THREE.Vector2() } },
  height: { uRevealR: { value: 1e9 }, uRevealEdge: { value: 16 }, uRevealC: { value: new THREE.Vector2() } },
};

const PARS = /* glsl */ `
uniform float uRevealR;
uniform float uRevealEdge;
uniform vec2 uRevealC;
varying vec3 vRevealW;
`;
const METRIC = (mode: "radial" | "height") => (mode === "radial" ? "distance(vRevealW.xz, uRevealC)" : "vRevealW.y");

/** Adds the reveal to a LineMaterial (LineSegments2) or a MeshBasicMaterial. Safe to call twice. */
export function patchReveal(material: THREE.Material, mode: "radial" | "height") {
  const m = material as THREE.Material & { __reveal?: string };
  if (m.__reveal) return;
  m.__reveal = mode;
  const isLine = (material as unknown as { isLineMaterial?: boolean }).isLineMaterial === true;
  const prev = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    prev?.call(material, shader, renderer);
    Object.assign(shader.uniforms, REVEAL[mode]);
    const metric = METRIC(mode);
    if (isLine) {
      shader.vertexShader = shader.vertexShader
        .replace("#include <clipping_planes_pars_vertex>", "#include <clipping_planes_pars_vertex>\n" + PARS)
        .replace("#include <fog_vertex>", "vRevealW = ( modelMatrix * vec4( position.y < 0.5 ? instanceStart : instanceEnd, 1.0 ) ).xyz;\n#include <fog_vertex>");
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <clipping_planes_pars_fragment>", "#include <clipping_planes_pars_fragment>\n" + PARS)
        .replace(
          "gl_FragColor = vec4( diffuseColor.rgb, alpha );",
          `float rD = ${metric};
           if ( rD > uRevealR ) discard;
           float rEdge = 1.0 - smoothstep( 0.0, uRevealEdge, uRevealR - rD );
           diffuseColor.rgb += rEdge * rEdge * vec3( 0.07, 0.62, 0.9 ) * 1.6;
           gl_FragColor = vec4( diffuseColor.rgb, alpha );`,
        );
    } else {
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", "#include <common>\n" + PARS)
        .replace("#include <project_vertex>", "#include <project_vertex>\nvRevealW = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;");
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>", "#include <common>\n" + PARS)
        .replace("#include <opaque_fragment>", `if ( ${metric} > uRevealR ) discard;\n#include <opaque_fragment>`);
    }
  };
  const prevKey = material.customProgramCacheKey.bind(material);
  material.customProgramCacheKey = () => prevKey() + "|reveal-" + mode;
}

export function patchRevealDeep(root: THREE.Object3D, mode: "radial" | "height") {
  root.traverse((o) => {
    const mat = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
    for (const m of Array.isArray(mat) ? mat : mat ? [mat] : []) patchReveal(m, mode);
  });
}
