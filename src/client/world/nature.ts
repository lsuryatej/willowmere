import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { BODY_COLORS, PALETTE, ZONES } from '../../shared/constants';
import { mulberry32, rngPick, rngRange, type Rng } from './rng';
import { RIVER_HALF_WIDTH, terrainHeight } from './terrain';

export interface Nature {
  group: THREE.Group;
  update(t: number, dt: number, nightFactor: number): void;
}

function colorGeo(geo: THREE.BufferGeometry, c: THREE.Color): THREE.BufferGeometry {
  const count = geo.attributes.position.count;
  const arr = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    arr[i * 3] = c.r;
    arr[i * 3 + 1] = c.g;
    arr[i * 3 + 2] = c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  if (!geo.attributes.uv) geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
  geo.computeVertexNormals();
  return geo;
}

function inDisc(x: number, z: number, cx: number, cz: number, r: number): boolean {
  const dx = x - cx;
  const dz = z - cz;
  return dx * dx + dz * dz <= r * r;
}

function inRiver(x: number): boolean {
  return Math.abs(x - ZONES.riverX) < RIVER_HALF_WIDTH + 1.5;
}

const dummy = new THREE.Object3D();

// -- Tree prototypes (merged, vertex-colored so one InstancedMesh handles a whole grove) --

function blossomTreeGeometry(): THREE.BufferGeometry {
  const trunk = new THREE.CylinderGeometry(0.14, 0.22, 1.8, 6);
  trunk.translate(0, 0.9, 0);
  colorGeo(trunk, new THREE.Color(PALETTE.woodDark));

  const parts: THREE.BufferGeometry[] = [trunk];
  const canopyColor = new THREE.Color(PALETTE.blossom);
  const puffs: Array<[number, number, number, number]> = [
    [0, 2.5, 0, 1.1],
    [0.6, 2.2, 0.3, 0.8],
    [-0.55, 2.3, -0.4, 0.85],
    [0.1, 2.9, -0.5, 0.75],
  ];
  for (const [px, py, pz, r] of puffs) {
    const puff = new THREE.SphereGeometry(r, 8, 6);
    puff.translate(px, py, pz);
    colorGeo(puff, canopyColor);
    parts.push(puff);
  }
  return mergeGeometries(parts, false);
}

function coniferGeometry(): THREE.BufferGeometry {
  const trunk = new THREE.CylinderGeometry(0.16, 0.24, 1.4, 6);
  trunk.translate(0, 0.7, 0);
  colorGeo(trunk, new THREE.Color(PALETTE.woodDark));

  const parts: THREE.BufferGeometry[] = [trunk];
  const green = new THREE.Color(PALETTE.grass).lerp(new THREE.Color(PALETTE.meadow), 0.15);
  const tiers: Array<[number, number, number]> = [
    [1.6, 2.0, 1.2],
    [1.15, 1.9, 2.5],
    [0.75, 1.7, 3.6],
  ];
  for (const [radius, height, y] of tiers) {
    const cone = new THREE.ConeGeometry(radius, height, 8);
    cone.translate(0, y, 0);
    colorGeo(cone, green);
    parts.push(cone);
  }
  return mergeGeometries(parts, false);
}

interface ScatterOpts {
  count: number;
  sample: (rng: Rng) => [number, number];
  reject?: (x: number, z: number) => boolean;
  scaleMin: number;
  scaleMax: number;
}

function scatterInstances(mesh: THREE.InstancedMesh, rng: Rng, opts: ScatterOpts): void {
  let placed = 0;
  let attempts = 0;
  const maxAttempts = opts.count * 20;
  while (placed < opts.count && attempts < maxAttempts) {
    attempts++;
    const [x, z] = opts.sample(rng);
    if (inRiver(x)) continue;
    if (opts.reject?.(x, z)) continue;
    const y = terrainHeight(x, z);
    const scale = rngRange(rng, opts.scaleMin, opts.scaleMax);
    dummy.position.set(x, y, z);
    dummy.rotation.set(0, rngRange(rng, 0, Math.PI * 2), 0);
    dummy.scale.setScalar(scale);
    dummy.updateMatrix();
    mesh.setMatrixAt(placed, dummy.matrix);
    placed++;
  }
  mesh.count = placed;
  mesh.instanceMatrix.needsUpdate = true;
}

const EXCLUDE_CENTERS: Array<[number, number, number]> = [
  [ZONES.giantFlower.x, ZONES.giantFlower.z, 5],
  [ZONES.seesaw.x, ZONES.seesaw.z, 4],
  [ZONES.honeyTree.x, ZONES.honeyTree.z, 3.5],
  [ZONES.fenStall.x, ZONES.fenStall.z, 4],
  [ZONES.campfire.x, ZONES.campfire.z, 7],
  [ZONES.bakery.x, ZONES.bakery.z, 6],
  [ZONES.sharedCottage.x, ZONES.sharedCottage.z, 6],
  [ZONES.junipersPorch.x, ZONES.junipersPorch.z, 6],
  [ZONES.noticeBoard.x, ZONES.noticeBoard.z, 3],
  [0, 0, ZONES.plaza.r * 0.6],
];

function tooClose(x: number, z: number): boolean {
  for (const [cx, cz, r] of EXCLUDE_CENTERS) {
    if (inDisc(x, z, cx, cz, r)) return true;
  }
  return false;
}

function buildTrees(rng: Rng): THREE.Group {
  const group = new THREE.Group();
  group.name = 'trees';

  const blossomMesh = new THREE.InstancedMesh(
    blossomTreeGeometry(),
    new THREE.MeshToonMaterial({ vertexColors: true }),
    70,
  );
  blossomMesh.castShadow = true;
  blossomMesh.receiveShadow = true;
  scatterInstances(blossomMesh, rng, {
    count: 70,
    scaleMin: 0.8,
    scaleMax: 1.4,
    sample: (r) => {
      const a = rngRange(r, 0, Math.PI * 2);
      const rad = Math.sqrt(rngRange(r, 0, 1)) * ZONES.meadow.r;
      return [ZONES.meadow.x + Math.cos(a) * rad, ZONES.meadow.z + Math.sin(a) * rad];
    },
    reject: tooClose,
  });
  group.add(blossomMesh);

  const coniferMesh = new THREE.InstancedMesh(
    coniferGeometry(),
    new THREE.MeshToonMaterial({ vertexColors: true }),
    110,
  );
  coniferMesh.castShadow = true;
  coniferMesh.receiveShadow = true;
  scatterInstances(coniferMesh, rng, {
    count: 110,
    scaleMin: 0.85,
    scaleMax: 1.6,
    sample: (r) => {
      const a = rngRange(r, 0, Math.PI * 2);
      const rad = Math.sqrt(rngRange(r, 0, 1)) * (ZONES.forest.r + 8);
      return [ZONES.forest.x + Math.cos(a) * rad, ZONES.forest.z + Math.sin(a) * rad];
    },
    reject: tooClose,
  });
  group.add(coniferMesh);

  return group;
}

// -- Flowers: thousands, several pastel variants for visual variety --

const FLOWER_PALETTE = [PALETTE.blossom, PALETTE.accent, PALETTE.lantern, BODY_COLORS[2], BODY_COLORS[8]];

function flowerGeometry(petalColor: string): THREE.BufferGeometry {
  const stem = new THREE.CylinderGeometry(0.02, 0.03, 0.35, 4);
  stem.translate(0, 0.175, 0);
  colorGeo(stem, new THREE.Color(PALETTE.grass).multiplyScalar(0.85));

  const bloom = new THREE.SphereGeometry(0.11, 6, 5);
  bloom.scale(1, 0.55, 1);
  bloom.translate(0, 0.4, 0);
  colorGeo(bloom, new THREE.Color(petalColor));

  return mergeGeometries([stem, bloom], false);
}

function buildFlowers(rng: Rng): THREE.Group {
  const group = new THREE.Group();
  group.name = 'flowers';
  const totalCount = 4200;
  const perVariant = Math.ceil(totalCount / FLOWER_PALETTE.length);

  for (const petalColor of FLOWER_PALETTE) {
    const mesh = new THREE.InstancedMesh(
      flowerGeometry(petalColor),
      new THREE.MeshToonMaterial({ vertexColors: true }),
      perVariant,
    );
    scatterInstances(mesh, rng, {
      count: perVariant,
      scaleMin: 0.7,
      scaleMax: 1.3,
      sample: (r) => {
        // Weighted toward the meadow and crown patch, with a light scatter
        // across the rest of the grass so the world doesn't look empty.
        const roll = r();
        if (roll < 0.55) {
          const a = rngRange(r, 0, Math.PI * 2);
          const rad = Math.sqrt(rngRange(r, 0, 1)) * ZONES.meadow.r;
          return [ZONES.meadow.x + Math.cos(a) * rad, ZONES.meadow.z + Math.sin(a) * rad];
        }
        if (roll < 0.7) {
          const a = rngRange(r, 0, Math.PI * 2);
          const rad = Math.sqrt(rngRange(r, 0, 1)) * 14;
          return [ZONES.crownPatch.x + Math.cos(a) * rad, ZONES.crownPatch.z + Math.sin(a) * rad];
        }
        return [rngRange(r, -105, 105), rngRange(r, -105, 105)];
      },
      reject: (x, z) => tooClose(x, z) || inDisc(x, z, ZONES.forest.x, ZONES.forest.z, ZONES.forest.r * 0.85),
    });
    group.add(mesh);
  }

  return group;
}

// -- Grass tufts: instanced, per-instance rotation wobble each frame --

interface GrassData {
  mesh: THREE.InstancedMesh;
  base: Float32Array; // x,y,z,rotY,scale per instance
  phase: Float32Array;
}

function grassBladeGeometry(): THREE.BufferGeometry {
  const geo = new THREE.ConeGeometry(0.05, 0.42, 3, 2);
  geo.translate(0, 0.21, 0);
  colorGeo(geo, new THREE.Color(PALETTE.grass).multiplyScalar(0.95));
  return geo;
}

function buildGrass(rng: Rng): GrassData {
  const count = 2200;
  const mesh = new THREE.InstancedMesh(grassBladeGeometry(), new THREE.MeshToonMaterial({ vertexColors: true }), count);
  const base = new Float32Array(count * 5);
  const phase = new Float32Array(count);

  let placed = 0;
  let attempts = 0;
  while (placed < count && attempts < count * 20) {
    attempts++;
    const roll = rng();
    let x: number, z: number;
    if (roll < 0.5) {
      const a = rngRange(rng, 0, Math.PI * 2);
      const rad = Math.sqrt(rngRange(rng, 0, 1)) * ZONES.meadow.r;
      x = ZONES.meadow.x + Math.cos(a) * rad;
      z = ZONES.meadow.z + Math.sin(a) * rad;
    } else {
      x = rngRange(rng, -108, 108);
      z = rngRange(rng, -108, 108);
    }
    if (inRiver(x)) continue;
    if (tooClose(x, z)) continue;
    const y = terrainHeight(x, z);
    base[placed * 5] = x;
    base[placed * 5 + 1] = y;
    base[placed * 5 + 2] = z;
    base[placed * 5 + 3] = rngRange(rng, 0, Math.PI * 2);
    base[placed * 5 + 4] = rngRange(rng, 0.7, 1.3);
    phase[placed] = rngRange(rng, 0, Math.PI * 2);
    placed++;
  }
  mesh.count = placed;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  return { mesh, base: base.subarray(0, placed * 5), phase: phase.subarray(0, placed) };
}

// -- Lily pads on the river --

function buildLilyPads(rng: Rng): THREE.InstancedMesh {
  const count = 34;
  const geo = new THREE.CircleGeometry(0.5, 8);
  geo.rotateX(-Math.PI / 2);
  const mesh = new THREE.InstancedMesh(geo, new THREE.MeshToonMaterial({ color: PALETTE.grass, side: THREE.DoubleSide }), count);
  for (let i = 0; i < count; i++) {
    const x = ZONES.riverX + rngRange(rng, -(RIVER_HALF_WIDTH - 1.2), RIVER_HALF_WIDTH - 1.2);
    const z = rngRange(rng, -105, 105);
    const s = rngRange(rng, 0.7, 1.3);
    dummy.position.set(x, terrainHeight(x, z) + 0.05, z);
    dummy.rotation.set(0, rngRange(rng, 0, Math.PI * 2), 0);
    dummy.scale.setScalar(s);
    dummy.updateMatrix();
    mesh.setMatrixAt(i, dummy.matrix);
  }
  mesh.instanceMatrix.needsUpdate = true;
  return mesh;
}

// -- Butterflies & birds: small counts, individual objects with analytic flight paths --

interface Flyer {
  obj: THREE.Group;
  wings: THREE.Mesh[];
  cx: number;
  cz: number;
  cy: number;
  radius: number;
  speed: number;
  phase: number;
  bob: number;
}

function buildButterfly(rng: Rng): Flyer {
  const group = new THREE.Group();
  const mat = new THREE.MeshToonMaterial({
    color: rngPick(rng, FLOWER_PALETTE),
    side: THREE.DoubleSide,
  });
  const wingGeo = new THREE.CircleGeometry(0.12, 8, 0, Math.PI);
  const wings: THREE.Mesh[] = [];
  for (const side of [-1, 1]) {
    const wing = new THREE.Mesh(wingGeo, mat);
    wing.rotation.y = side > 0 ? Math.PI / 2 : -Math.PI / 2;
    wing.position.x = 0;
    group.add(wing);
    wings.push(wing);
  }
  const a = rngRange(rng, 0, Math.PI * 2);
  const rad = Math.sqrt(rngRange(rng, 0, 1)) * ZONES.meadow.r;
  return {
    obj: group,
    wings,
    cx: ZONES.meadow.x + Math.cos(a) * rad,
    cz: ZONES.meadow.z + Math.sin(a) * rad,
    cy: rngRange(rng, 1.0, 2.2),
    radius: rngRange(rng, 3, 9),
    speed: rngRange(rng, 0.3, 0.6),
    phase: rngRange(rng, 0, Math.PI * 2),
    bob: rngRange(rng, 0.4, 0.9),
  };
}

function buildBird(rng: Rng): Flyer {
  const group = new THREE.Group();
  const mat = new THREE.MeshToonMaterial({ color: PALETTE.ink, side: THREE.DoubleSide });
  const wingGeo = new THREE.CircleGeometry(0.35, 6, 0, Math.PI);
  const wings: THREE.Mesh[] = [];
  for (const side of [-1, 1]) {
    const wing = new THREE.Mesh(wingGeo, mat);
    wing.rotation.y = side > 0 ? Math.PI / 2 : -Math.PI / 2;
    group.add(wing);
    wings.push(wing);
  }
  const a = rngRange(rng, 0, Math.PI * 2);
  const nearForest = rng() < 0.5;
  const center = nearForest ? ZONES.forest : ZONES.plaza;
  const rad = rngRange(rng, 10, 26);
  return {
    obj: group,
    wings,
    cx: center.x + Math.cos(a) * rad,
    cz: center.z + Math.sin(a) * rad,
    cy: rngRange(rng, 12, 20),
    radius: rngRange(rng, 10, 20),
    speed: rngRange(rng, 0.12, 0.22),
    phase: rngRange(rng, 0, Math.PI * 2),
    bob: rngRange(rng, 0.5, 1.2),
  };
}

function updateFlyer(f: Flyer, t: number, flapSpeed: number): void {
  const ang = t * f.speed + f.phase;
  const x = f.cx + Math.cos(ang) * f.radius;
  const z = f.cz + Math.sin(ang) * f.radius;
  const y = f.cy + Math.sin(t * f.bob + f.phase) * 0.4;
  f.obj.position.set(x, y, z);
  // Face the direction of travel.
  const dx = -Math.sin(ang) * f.speed;
  const dz = Math.cos(ang) * f.speed;
  f.obj.rotation.y = Math.atan2(dx, dz);
  const flap = Math.sin(t * flapSpeed + f.phase) * 0.9;
  f.wings[0].rotation.z = flap;
  f.wings[1].rotation.z = -flap;
}

// -- Chimney smoke: pooled puffs with fully analytic (deterministic) motion --

interface SmokeSystem {
  mesh: THREE.InstancedMesh;
  spots: THREE.Vector3[];
  perSpot: number;
}

function buildSmoke(spots: THREE.Vector3[]): SmokeSystem {
  const perSpot = 5;
  const count = Math.max(1, spots.length * perSpot);
  const geo = new THREE.SphereGeometry(0.16, 6, 5);
  const mat = new THREE.MeshBasicMaterial({ color: PALETTE.stone, transparent: true, opacity: 0.5 });
  const mesh = new THREE.InstancedMesh(geo, mat, count);
  mesh.frustumCulled = false;
  return { mesh, spots, perSpot };
}

function updateSmoke(sys: SmokeSystem, t: number): void {
  if (sys.spots.length === 0) return;
  const lifespan = 4.5;
  let idx = 0;
  for (let s = 0; s < sys.spots.length; s++) {
    const spot = sys.spots[s];
    for (let p = 0; p < sys.perSpot; p++) {
      const phase = (s * 7 + p) * 1.7;
      const age = ((t + phase) % lifespan) / lifespan; // 0..1
      const drift = Math.sin(t * 0.6 + phase) * 0.25;
      dummy.position.set(spot.x + drift * age, spot.y + age * 2.4, spot.z + Math.cos(t * 0.5 + phase) * 0.2 * age);
      const scale = 0.4 + age * 1.1;
      dummy.scale.setScalar(scale);
      dummy.rotation.set(0, 0, 0);
      dummy.updateMatrix();
      sys.mesh.setMatrixAt(idx, dummy.matrix);
      idx++;
    }
  }
  sys.mesh.instanceMatrix.needsUpdate = true;
}

// -- Fireflies: forest-only, fade in/out with night --

interface FireflySystem {
  points: THREE.Points;
  count: number;
  cx: Float32Array;
  cz: Float32Array;
  phase: Float32Array;
  radius: Float32Array;
  baseY: Float32Array;
}

function buildFireflies(rng: Rng): FireflySystem {
  const count = 70;
  const cx = new Float32Array(count);
  const cz = new Float32Array(count);
  const phase = new Float32Array(count);
  const radius = new Float32Array(count);
  const baseY = new Float32Array(count);
  const positions = new Float32Array(count * 3);

  for (let i = 0; i < count; i++) {
    const a = rngRange(rng, 0, Math.PI * 2);
    const rad = Math.sqrt(rngRange(rng, 0, 1)) * (ZONES.forest.r + 6);
    cx[i] = ZONES.forest.x + Math.cos(a) * rad;
    cz[i] = ZONES.forest.z + Math.sin(a) * rad;
    phase[i] = rngRange(rng, 0, Math.PI * 2);
    radius[i] = rngRange(rng, 0.6, 2.4);
    baseY[i] = rngRange(rng, 0.8, 3.2);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const mat = new THREE.PointsMaterial({
    color: PALETTE.lantern,
    size: 0.16,
    sizeAttenuation: true,
    transparent: true,
    opacity: 0,
    depthWrite: false,
  });
  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;
  return { points, count, cx, cz, phase, radius, baseY };
}

function updateFireflies(sys: FireflySystem, t: number, nightFactor: number): void {
  const posAttr = sys.points.geometry.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < sys.count; i++) {
    const ang = t * 0.5 + sys.phase[i];
    const x = sys.cx[i] + Math.cos(ang) * sys.radius[i];
    const z = sys.cz[i] + Math.sin(ang * 1.3) * sys.radius[i];
    const y = sys.baseY[i] + Math.sin(t * 1.3 + sys.phase[i] * 2) * 0.4;
    posAttr.setXYZ(i, x, y, z);
  }
  posAttr.needsUpdate = true;
  (sys.points.material as THREE.PointsMaterial).opacity = nightFactor * 0.9;
}

export function buildNature(seed: number, chimneySpots: THREE.Vector3[]): Nature {
  const rng = mulberry32(seed);
  const group = new THREE.Group();
  group.name = 'nature';

  group.add(buildTrees(rng));
  group.add(buildFlowers(rng));

  const grass = buildGrass(rng);
  group.add(grass.mesh);

  group.add(buildLilyPads(rng));

  const butterflies: Flyer[] = [];
  const butterflyCount = 26;
  for (let i = 0; i < butterflyCount; i++) {
    const b = buildButterfly(rng);
    group.add(b.obj);
    butterflies.push(b);
  }

  const birds: Flyer[] = [];
  const birdCount = 12;
  for (let i = 0; i < birdCount; i++) {
    const b = buildBird(rng);
    group.add(b.obj);
    birds.push(b);
  }

  const smoke = buildSmoke(chimneySpots);
  group.add(smoke.mesh);

  const fireflies = buildFireflies(rng);
  group.add(fireflies.points);

  const grassDummy = new THREE.Object3D();

  function update(t: number, _dt: number, nightFactor: number): void {
    for (const b of butterflies) updateFlyer(b, t, 14);
    for (const b of birds) updateFlyer(b, t, 5);
    updateSmoke(smoke, t);
    updateFireflies(fireflies, t, nightFactor);

    const n = grass.phase.length;
    for (let i = 0; i < n; i++) {
      const bx = grass.base[i * 5];
      const by = grass.base[i * 5 + 1];
      const bz = grass.base[i * 5 + 2];
      const rotY = grass.base[i * 5 + 3];
      const scale = grass.base[i * 5 + 4];
      const wobble = Math.sin(t * 1.6 + grass.phase[i]) * 0.18;
      grassDummy.position.set(bx, by, bz);
      grassDummy.rotation.set(wobble * 0.5, rotY, wobble);
      grassDummy.scale.setScalar(scale);
      grassDummy.updateMatrix();
      grass.mesh.setMatrixAt(i, grassDummy.matrix);
    }
    grass.mesh.instanceMatrix.needsUpdate = true;
  }

  return { group, update };
}
