import * as THREE from 'three';
import { PALETTE, WORLD_SIZE, ZONES } from '../../shared/constants';

// Analytic terrain: every value here is a pure function of (x, z) [+ animated
// flag progress for bridge/flower]. No raycasting, so both the render mesh
// and getGroundHeight() agree by construction, and future character physics
// can sample it directly.

export const WATER_LEVEL = -1.2;
export const RIVER_HALF_WIDTH = 5; // total width ~10, matches ZONES comment
export const RIVER_BANK_WIDTH = 6; // smooth blend from riverbed back to land

const CAMPFIRE_HILL_HEIGHT = 5.5;
const CAMPFIRE_HILL_SIGMA = 9;

function smoothstep(t: number): number {
  const c = Math.min(1, Math.max(0, t));
  return c * c * (3 - 2 * c);
}

/** Gentle rolling hills, campfire hill bump. No river carve applied yet. */
function baseHeight(x: number, z: number): number {
  let h =
    Math.sin(x * 0.045 + 1.3) * 1.6 +
    Math.cos(z * 0.05) * 1.4 +
    Math.sin(x * 0.021 - z * 0.018) * 1.1 +
    Math.cos((x + z) * 0.03) * 0.5;

  const dx = x - ZONES.campfireHill.x;
  const dz = z - ZONES.campfireHill.z;
  const distSq = dx * dx + dz * dz;
  h += CAMPFIRE_HILL_HEIGHT * Math.exp(-distSq / (2 * CAMPFIRE_HILL_SIGMA * CAMPFIRE_HILL_SIGMA));

  return h;
}

/** Static terrain height (river always carved to water level). Used for the ground mesh. */
export function terrainHeight(x: number, z: number): number {
  const base = baseHeight(x, z);
  const dist = Math.abs(x - ZONES.riverX);
  if (dist <= RIVER_HALF_WIDTH) return WATER_LEVEL;
  if (dist <= RIVER_HALF_WIDTH + RIVER_BANK_WIDTH) {
    const t = (dist - RIVER_HALF_WIDTH) / RIVER_BANK_WIDTH;
    return THREE.MathUtils.lerp(WATER_LEVEL, base, smoothstep(t));
  }
  return base;
}

function distToSegment(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const abx = bx - ax;
  const abz = bz - az;
  const len2 = abx * abx + abz * abz;
  let t = len2 > 0 ? ((px - ax) * abx + (pz - az) * abz) / len2 : 0;
  t = Math.min(1, Math.max(0, t));
  const cx = ax + abx * t;
  const cz = az + abz * t;
  const dx = px - cx;
  const dz = pz - cz;
  return Math.sqrt(dx * dx + dz * dz);
}

const PATH_LINES: Array<[number, number, number, number]> = [
  [0, 0, ZONES.bridge.x, ZONES.bridge.z],
  [0, 0, ZONES.campfireHill.x, ZONES.campfireHill.z],
  [0, 0, ZONES.forest.x, ZONES.forest.z],
  [0, 0, ZONES.meadow.x, ZONES.meadow.z],
  [0, 0, ZONES.junipersPorch.x, ZONES.junipersPorch.z],
];

const cGrass = new THREE.Color(PALETTE.grass);
const cMeadow = new THREE.Color(PALETTE.meadow);
const cPath = new THREE.Color(PALETTE.path);
const cForest = new THREE.Color(PALETTE.grass).multiplyScalar(0.72);
const cSand = new THREE.Color(PALETTE.path).multiplyScalar(0.92);
const scratch = new THREE.Color();

/** Writes the blended zone color for (x, z) into `out`. No allocations. */
export function terrainColor(x: number, z: number, out: THREE.Color): THREE.Color {
  out.copy(cGrass);

  // Meadow (west): lighter green.
  const dMeadow = Math.hypot(x - ZONES.meadow.x, z - ZONES.meadow.z) - ZONES.meadow.r;
  if (dMeadow < 12) out.lerp(cMeadow, smoothstep(1 - dMeadow / 12));

  // Forest (north): darker green.
  const dForest = Math.hypot(x - ZONES.forest.x, z - ZONES.forest.z) - ZONES.forest.r;
  if (dForest < 12) out.lerp(cForest, smoothstep(1 - dForest / 12));

  // Village plaza: sandy path disc.
  const dPlaza = Math.hypot(x - ZONES.plaza.x, z - ZONES.plaza.z) - ZONES.plaza.r * 0.55;
  if (dPlaza < 8) out.lerp(cPath, smoothstep(1 - dPlaza / 8));

  // Dirt paths connecting the plaza to outlying hubs.
  for (const [ax, az, bx, bz] of PATH_LINES) {
    const d = distToSegment(x, z, ax, az, bx, bz) - 2.2;
    if (d < 3) out.lerp(cPath, smoothstep(1 - d / 3) * 0.9);
  }

  // Riverbank: a thin sandy fringe right at the water's edge.
  const distRiver = Math.abs(x - ZONES.riverX) - RIVER_HALF_WIDTH;
  if (distRiver < 3) out.lerp(cSand, smoothstep(1 - distRiver / 3));

  return out;
}

export function buildGroundMesh(): THREE.Mesh {
  const segs = 128;
  const geo = new THREE.PlaneGeometry(WORLD_SIZE, WORLD_SIZE, segs, segs);
  geo.rotateX(-Math.PI / 2);

  const pos = geo.attributes.position as THREE.BufferAttribute;
  const colors = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const y = terrainHeight(x, z);
    pos.setY(i, y);
    terrainColor(x, z, scratch);
    colors[i * 3] = scratch.r;
    colors[i * 3 + 1] = scratch.g;
    colors[i * 3 + 2] = scratch.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();

  const mat = new THREE.MeshToonMaterial({ vertexColors: true });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  mesh.name = 'ground';
  return mesh;
}
