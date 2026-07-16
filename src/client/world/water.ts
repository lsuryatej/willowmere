import * as THREE from 'three';
import { PALETTE, WORLD_SIZE, ZONES } from '../../shared/constants';
import { RIVER_HALF_WIDTH, WATER_LEVEL } from './terrain';

export interface River {
  mesh: THREE.Mesh;
  update(t: number): void;
}

// Procedural shimmer: no textures, just a small vertex-displaced, fresnel-ish
// shader driven by a time uniform. Counts as "animated water material" per
// the world spec without pulling in any external asset.
const vertexShader = /* glsl */ `
  uniform float uTime;
  varying vec2 vUv;
  varying float vRipple;
  void main() {
    vUv = uv;
    vec3 pos = position;
    float ripple = sin(pos.x * 0.6 + uTime * 1.6) * 0.06 + cos(pos.z * 0.35 + uTime * 1.1) * 0.05;
    pos.y += ripple;
    vRipple = ripple;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
  }
`;

const fragmentShader = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOpacity;
  varying float vRipple;
  void main() {
    float shimmer = 0.5 + vRipple * 2.5;
    vec3 col = mix(uColor, vec3(1.0), clamp(shimmer * 0.18, 0.0, 0.35));
    gl_FragColor = vec4(col, uOpacity);
  }
`;

export function buildRiver(): River {
  const width = RIVER_HALF_WIDTH * 2 + 0.6;
  const geo = new THREE.PlaneGeometry(width, WORLD_SIZE, 6, 60);
  geo.rotateX(-Math.PI / 2);

  const uniforms = {
    uTime: { value: 0 },
    uColor: { value: new THREE.Color(PALETTE.water) },
    uOpacity: { value: 0.86 },
  };
  const mat = new THREE.ShaderMaterial({
    vertexShader,
    fragmentShader,
    uniforms,
    transparent: true,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(ZONES.riverX, WATER_LEVEL + 0.04, 0);
  mesh.name = 'river';

  return {
    mesh,
    update(t: number) {
      uniforms.uTime.value = t;
    },
  };
}
