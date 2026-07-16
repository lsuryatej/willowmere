import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { PALETTE, ZONES } from '../../shared/constants';
import { RIVER_HALF_WIDTH, terrainHeight, WATER_LEVEL } from './terrain';

// Everything a chunky cute cottage needs, plus a few village props. Buildings
// are cheap in count (a dozen or so) so plain Mesh instances are fine here —
// instancing is reserved for nature.ts where counts run into the thousands.

export interface NightGlow {
  windowMats: THREE.MeshStandardMaterial[];
  lanternMats: THREE.MeshStandardMaterial[];
  lanternLights: THREE.PointLight[];
  lanternLightMax: number[];
}

export interface BridgeHandle {
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  deckY: number;
  setProgress(p: number): void; // 0 = raised (default), 1 = lowered
}

export interface GiantFlowerHandle {
  center: THREE.Vector2;
  platformRadius: number;
  baseY: number;
  platformY: number;
  setBloom(p: number): void; // 0 = closed bud, 1 = bloomed platform
}

export interface StructuresResult {
  group: THREE.Group;
  chimneySpots: THREE.Vector3[];
  nightGlow: NightGlow;
  bridge: BridgeHandle;
  giantFlower: GiantFlowerHandle;
  update(t: number, dt: number): void;
}

function color(hex: string): THREE.MeshToonMaterial {
  return new THREE.MeshToonMaterial({ color: hex });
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

const wallMatCache = new Map<string, THREE.MeshToonMaterial>();
function wallMat(hex: string): THREE.MeshToonMaterial {
  let m = wallMatCache.get(hex);
  if (!m) {
    m = color(hex);
    wallMatCache.set(hex, m);
  }
  return m;
}

interface CottageOpts {
  x: number;
  z: number;
  facing: number; // radians, which way the door/windows face
  width: number;
  depth: number;
  wallHeight: number;
  roofHeight: number;
  wallColor: string;
  roofColor: string;
  windowCount?: number;
}

interface CottageResult {
  group: THREE.Group;
  windowMats: THREE.MeshStandardMaterial[];
  chimneyTop: THREE.Vector3;
}

/** Box + pyramid roof + round glowing windows + chimney. The chunky cute cottage. */
function buildCottage(opts: CottageOpts): CottageResult {
  const { x, z, facing, width, depth, wallHeight, roofHeight, wallColor, roofColor } = opts;
  const groundY = terrainHeight(x, z);
  const group = new THREE.Group();
  group.position.set(x, groundY, z);
  group.rotation.y = facing;

  const walls = new THREE.Mesh(new THREE.BoxGeometry(width, wallHeight, depth), wallMat(wallColor));
  walls.position.y = wallHeight / 2;
  walls.castShadow = true;
  walls.receiveShadow = true;
  group.add(walls);

  const roofRadius = (Math.max(width, depth) / 2) * 1.2;
  const roof = new THREE.Mesh(new THREE.ConeGeometry(roofRadius, roofHeight, 4), color(roofColor));
  roof.rotation.y = Math.PI / 4;
  roof.position.y = wallHeight + roofHeight / 2;
  roof.castShadow = true;
  group.add(roof);

  const door = new THREE.Mesh(new THREE.BoxGeometry(width * 0.22, wallHeight * 0.6, 0.1), wallMat(PALETTE.woodDark));
  door.position.set(0, wallHeight * 0.3, depth / 2 + 0.03);
  group.add(door);

  const windowMats: THREE.MeshStandardMaterial[] = [];
  const windowCount = opts.windowCount ?? 2;
  const spread = width * 0.55;
  for (let i = 0; i < windowCount; i++) {
    const t = windowCount === 1 ? 0.5 : i / (windowCount - 1);
    const wx = -spread / 2 + spread * t;
    // Skip the window that would collide with the door on small cottages.
    if (windowCount <= 2 && Math.abs(wx) < width * 0.15) continue;
    const mat = new THREE.MeshStandardMaterial({
      color: PALETTE.lantern,
      emissive: new THREE.Color(PALETTE.lantern),
      emissiveIntensity: 0,
    });
    const win = new THREE.Mesh(new THREE.CircleGeometry(width * 0.09, 16), mat);
    win.position.set(wx, wallHeight * 0.62, depth / 2 + 0.04);
    group.add(win);
    windowMats.push(mat);
  }

  const chimney = new THREE.Mesh(
    new THREE.BoxGeometry(width * 0.14, roofHeight * 1.3, width * 0.14),
    wallMat(PALETTE.stone),
  );
  const chimneyLocal = new THREE.Vector3(width * 0.26, wallHeight + roofHeight * 0.65, -depth * 0.18);
  chimney.position.copy(chimneyLocal);
  chimney.castShadow = true;
  group.add(chimney);

  const chimneyTop = chimneyLocal
    .clone()
    .setY(chimneyLocal.y + roofHeight * 0.65 + 0.2)
    .applyAxisAngle(new THREE.Vector3(0, 1, 0), facing)
    .add(new THREE.Vector3(x, groundY, z));

  return { group, windowMats, chimneyTop };
}

function buildWell(x: number, z: number): THREE.Group {
  const g = new THREE.Group();
  const y = terrainHeight(x, z);
  g.position.set(x, y, z);
  const base = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.2, 0.9, 12), wallMat(PALETTE.stone));
  base.position.y = 0.45;
  base.castShadow = true;
  g.add(base);
  const postGeo = new THREE.CylinderGeometry(0.08, 0.08, 1.4, 6);
  const postMat = wallMat(PALETTE.woodDark);
  for (const side of [-1, 1]) {
    const post = new THREE.Mesh(postGeo, postMat);
    post.position.set(side * 0.9, 1.6, 0);
    g.add(post);
  }
  const roof = new THREE.Mesh(new THREE.ConeGeometry(1.3, 0.8, 6), color(PALETTE.roof));
  roof.position.y = 2.35;
  g.add(roof);
  const bucket = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.15, 0.25, 8), wallMat(PALETTE.wood));
  bucket.position.y = 1.1;
  g.add(bucket);
  return g;
}

function buildNoticeBoard(x: number, z: number): THREE.Group {
  const g = new THREE.Group();
  const y = terrainHeight(x, z);
  g.position.set(x, y, z);
  const postGeo = new THREE.CylinderGeometry(0.08, 0.08, 1.6, 6);
  const post = new THREE.Mesh(postGeo, wallMat(PALETTE.woodDark));
  post.position.y = 0.8;
  g.add(post);
  const board = new THREE.Mesh(new THREE.BoxGeometry(1.6, 1.1, 0.08), wallMat(PALETTE.wood));
  board.position.y = 1.65;
  board.castShadow = true;
  g.add(board);
  for (const dx of [-0.4, 0.4]) {
    const note = new THREE.Mesh(new THREE.PlaneGeometry(0.4, 0.3), color(PALETTE.uiBg));
    note.position.set(dx, 1.65, 0.05);
    g.add(note);
  }
  return g;
}

function buildRowboat(x: number, z: number): THREE.Group {
  const g = new THREE.Group();
  g.position.set(x, WATER_LEVEL + 0.12, z);
  const hull = new THREE.Mesh(new THREE.CapsuleGeometry(0.55, 2.1, 4, 8), wallMat(PALETTE.wood));
  hull.rotation.z = Math.PI / 2;
  hull.scale.set(1, 0.55, 1);
  hull.castShadow = true;
  g.add(hull);
  const rimGeo = new THREE.TorusGeometry(0.55, 0.05, 6, 16);
  const rim = new THREE.Mesh(rimGeo, wallMat(PALETTE.woodDark));
  rim.rotation.x = Math.PI / 2;
  rim.scale.set(1.05, 1.9, 0.55);
  rim.position.y = 0.28;
  g.add(rim);
  const oarGeo = new THREE.CylinderGeometry(0.03, 0.03, 1.6, 5);
  for (const side of [-1, 1]) {
    const oar = new THREE.Mesh(oarGeo, wallMat(PALETTE.woodDark));
    oar.rotation.z = Math.PI / 2.6;
    oar.position.set(0.2 * side, 0.5, side * 0.75);
    g.add(oar);
  }
  return g;
}

function buildMushroomStall(x: number, z: number): THREE.Group {
  const g = new THREE.Group();
  const y = terrainHeight(x, z);
  g.position.set(x, y, z);
  const table = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.75, 0.9), wallMat(PALETTE.wood));
  table.position.y = 0.375;
  table.castShadow = true;
  g.add(table);
  const stalkGeo = new THREE.CylinderGeometry(0.25, 0.3, 1.1, 10);
  const stalk = new THREE.Mesh(stalkGeo, color(PALETTE.uiBg));
  stalk.position.y = 1.3;
  g.add(stalk);
  const cap = new THREE.Mesh(new THREE.SphereGeometry(1.1, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.55), color(PALETTE.accent));
  cap.position.y = 1.85;
  cap.castShadow = true;
  g.add(cap);
  // Spots on the mushroom cap.
  const spotGeo = new THREE.CircleGeometry(0.12, 8);
  const spotMat = color(PALETTE.uiBg);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const spot = new THREE.Mesh(spotGeo, spotMat);
    spot.position.set(Math.cos(a) * 0.75, 2.1, Math.sin(a) * 0.75);
    spot.lookAt(spot.position.clone().multiplyScalar(2));
    g.add(spot);
  }
  return g;
}

function buildSeesaw(x: number, z: number): THREE.Group {
  const g = new THREE.Group();
  const y = terrainHeight(x, z);
  g.position.set(x, y, z);
  const fulcrum = new THREE.Mesh(new THREE.ConeGeometry(0.5, 0.8, 8), wallMat(PALETTE.woodDark));
  fulcrum.position.y = 0.4;
  g.add(fulcrum);
  const plank = new THREE.Mesh(new THREE.BoxGeometry(5.5, 0.18, 0.9), wallMat(PALETTE.wood));
  plank.position.y = 0.85;
  plank.rotation.z = 0.18;
  plank.castShadow = true;
  g.add(plank);
  return g;
}

interface CampfireResult {
  group: THREE.Group;
  fireLight: THREE.PointLight;
  fireMat: THREE.MeshStandardMaterial;
}

function buildCampfire(x: number, z: number): CampfireResult {
  const g = new THREE.Group();
  const y = terrainHeight(x, z);
  g.position.set(x, y, z);

  const logGeo = new THREE.CylinderGeometry(0.14, 0.14, 1.6, 6);
  const logMat = wallMat(PALETTE.woodDark);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const log = new THREE.Mesh(logGeo, logMat);
    log.position.set(Math.cos(a) * 0.05, 0.14, Math.sin(a) * 0.05);
    log.rotation.z = Math.PI / 2;
    log.rotation.y = a;
    log.castShadow = true;
    g.add(log);
  }

  const fireMat = new THREE.MeshStandardMaterial({
    color: PALETTE.accent,
    emissive: new THREE.Color(PALETTE.accent),
    emissiveIntensity: 1.4,
  });
  const fire = new THREE.Mesh(new THREE.ConeGeometry(0.45, 1.1, 8), fireMat);
  fire.position.y = 0.7;
  g.add(fire);

  const fireLight = new THREE.PointLight(PALETTE.accent, 3.5, 14, 2);
  fireLight.position.y = 0.9;
  g.add(fireLight);

  // Log benches ringing the fire.
  const benchGeo = new THREE.CylinderGeometry(0.2, 0.2, 1.8, 8);
  const benchMat = wallMat(PALETTE.wood);
  for (const [bx, bz] of [
    [-2.6, 0],
    [2.6, 0],
    [0, 2.6],
  ]) {
    const bench = new THREE.Mesh(benchGeo, benchMat);
    bench.position.set(bx, 0.22, bz);
    bench.rotation.z = Math.PI / 2;
    bench.rotation.y = Math.atan2(bx, bz) + Math.PI / 2;
    bench.castShadow = true;
    g.add(bench);
  }

  return { group: g, fireLight, fireMat };
}

const PETAL_COUNT = 8;

function buildGiantFlower(x: number, z: number): { group: THREE.Group; handle: GiantFlowerHandle; petalPivots: THREE.Group[] } {
  const g = new THREE.Group();
  const groundY = terrainHeight(x, z);
  g.position.set(x, groundY, z);

  const stemHeight = 3.4;
  const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.32, stemHeight, 8), color(PALETTE.grass));
  stem.position.y = stemHeight / 2;
  stem.castShadow = true;
  g.add(stem);

  const baseY = stemHeight;
  const petalLen = 3.2;
  const petalMat = color(PALETTE.blossom);
  const petalGeo = new THREE.ConeGeometry(0.9, petalLen, 6, 1, true);
  petalGeo.translate(0, petalLen / 2, 0);
  petalGeo.rotateX(Math.PI / 2); // lay the cone flat so it points outward from the hinge

  const petalPivots: THREE.Group[] = [];
  const closedAngle = -1.15; // petals angled up & inward, like a closed bud
  for (let i = 0; i < PETAL_COUNT; i++) {
    const a = (i / PETAL_COUNT) * Math.PI * 2;
    const pivot = new THREE.Group();
    pivot.position.set(0, baseY, 0);
    pivot.rotation.y = a;
    pivot.rotation.x = closedAngle;
    const petal = new THREE.Mesh(petalGeo, petalMat);
    petal.castShadow = true;
    pivot.add(petal);
    g.add(pivot);
    petalPivots.push(pivot);
  }

  const bud = new THREE.Mesh(new THREE.SphereGeometry(0.5, 12, 10), petalMat);
  bud.position.y = baseY + 0.2;
  g.add(bud);

  const handle: GiantFlowerHandle = {
    center: new THREE.Vector2(x, z),
    platformRadius: petalLen * 0.85,
    baseY: groundY + baseY,
    platformY: groundY + baseY + 0.35,
    setBloom(p: number) {
      const openAngle = 0.08; // nearly flat, forming a bounce platform
      for (const pivot of petalPivots) {
        pivot.rotation.x = THREE.MathUtils.lerp(closedAngle, openAngle, p);
      }
    },
  };

  return { group: g, handle, petalPivots };
}

interface FloatingIslandOpts {
  x: number;
  z: number;
  y: number;
  r: number;
}

function buildFloatingIsland(opts: FloatingIslandOpts): THREE.Group {
  const { x, z, y, r } = opts;
  const g = new THREE.Group();
  g.position.set(x, y, z);

  const under = new THREE.Mesh(new THREE.ConeGeometry(r * 0.9, r * 1.1, 10), wallMat(PALETTE.stone));
  under.rotation.x = Math.PI;
  under.position.y = -r * 0.35;
  under.castShadow = true;
  g.add(under);

  const cap = new THREE.Mesh(new THREE.SphereGeometry(r, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.5), color(PALETTE.meadow));
  cap.position.y = 0.15;
  cap.castShadow = true;
  cap.receiveShadow = true;
  g.add(cap);

  // Hanging vines around the underside rim.
  const vineGeo = new THREE.CylinderGeometry(0.05, 0.04, 2.4, 5);
  const vineMat = color(PALETTE.grass);
  const vineCount = 6;
  const vines: THREE.Mesh[] = [];
  for (let i = 0; i < vineCount; i++) {
    const a = (i / vineCount) * Math.PI * 2;
    const vine = new THREE.Mesh(vineGeo, vineMat);
    vine.position.set(Math.cos(a) * r * 0.75, -r * 0.55, Math.sin(a) * r * 0.75);
    vine.userData.swayPhase = a;
    g.add(vine);
    vines.push(vine);
  }

  // Picnic blanket: a small merged checkerboard of tiles.
  const tileSize = 0.5;
  const tiles = 6;
  const tileGeos: THREE.BufferGeometry[] = [];
  const cA = new THREE.Color(PALETTE.blossom);
  const cB = new THREE.Color(PALETTE.uiBg);
  for (let ix = 0; ix < tiles; ix++) {
    for (let iz = 0; iz < tiles; iz++) {
      const geo = new THREE.BoxGeometry(tileSize * 0.96, 0.05, tileSize * 0.96);
      geo.translate((ix - tiles / 2 + 0.5) * tileSize, 0, (iz - tiles / 2 + 0.5) * tileSize);
      colorGeo(geo, (ix + iz) % 2 === 0 ? cA : cB);
      tileGeos.push(geo);
    }
  }
  const blanketGeo = mergeGeometries(tileGeos, false);
  const blanket = new THREE.Mesh(blanketGeo, new THREE.MeshToonMaterial({ vertexColors: true }));
  blanket.position.set(-r * 0.25, 0.5, r * 0.2);
  blanket.receiveShadow = true;
  g.add(blanket);

  g.userData.vines = vines;
  return g;
}

export function buildStructures(): StructuresResult {
  const group = new THREE.Group();
  group.name = 'structures';
  const chimneySpots: THREE.Vector3[] = [];
  const windowMats: THREE.MeshStandardMaterial[] = [];
  const lanternMats: THREE.MeshStandardMaterial[] = [];
  const lanternLights: THREE.PointLight[] = [];
  const lanternLightMax: number[] = [];

  const face = (x: number, z: number, tx: number, tz: number) => Math.atan2(tx - x, tz - z);

  // Bakery: the biggest building, faces the plaza center.
  const bakery = buildCottage({
    x: ZONES.bakery.x,
    z: ZONES.bakery.z,
    facing: face(ZONES.bakery.x, ZONES.bakery.z, 0, 0),
    width: 6.5,
    depth: 5.5,
    wallHeight: 3.4,
    roofHeight: 2.6,
    wallColor: PALETTE.wood,
    roofColor: PALETTE.roof,
    windowCount: 3,
  });
  group.add(bakery.group);
  chimneySpots.push(bakery.chimneyTop);
  windowMats.push(...bakery.windowMats);

  // Grandma Juniper's cottage/porch.
  const juniper = buildCottage({
    x: ZONES.junipersPorch.x,
    z: ZONES.junipersPorch.z,
    facing: face(ZONES.junipersPorch.x, ZONES.junipersPorch.z, 0, 0),
    width: 4.6,
    depth: 4.2,
    wallHeight: 2.7,
    roofHeight: 2.1,
    wallColor: PALETTE.stone,
    roofColor: PALETTE.blossom,
    windowCount: 2,
  });
  group.add(juniper.group);
  chimneySpots.push(juniper.chimneyTop);
  windowMats.push(...juniper.windowMats);
  const rocker = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.7, 0.7), wallMat(PALETTE.wood));
  rocker.position.set(
    ZONES.junipersPorch.x + Math.sin(juniper.group.rotation.y) * 2.6,
    terrainHeight(ZONES.junipersPorch.x, ZONES.junipersPorch.z) + 0.35,
    ZONES.junipersPorch.z + Math.cos(juniper.group.rotation.y) * 2.6,
  );
  group.add(rocker);

  // A second, unnamed village cottage — GDD calls for three total cottages
  // but only Juniper's has a named zone; this one fills the plaza out.
  const villager = buildCottage({
    x: 14,
    z: 12,
    facing: face(14, 12, 0, 0),
    width: 4.4,
    depth: 4.2,
    wallHeight: 2.6,
    roofHeight: 2.0,
    wallColor: PALETTE.woodDark,
    roofColor: PALETTE.accent,
    windowCount: 2,
  });
  group.add(villager.group);
  chimneySpots.push(villager.chimneyTop);
  windowMats.push(...villager.windowMats);

  // Shared cottage — the players' home, a little bigger and warmer.
  const shared = buildCottage({
    x: ZONES.sharedCottage.x,
    z: ZONES.sharedCottage.z,
    facing: face(ZONES.sharedCottage.x, ZONES.sharedCottage.z, 0, 0),
    width: 5.4,
    depth: 4.8,
    wallHeight: 3.0,
    roofHeight: 2.3,
    wallColor: PALETTE.accent,
    roofColor: PALETTE.woodDark,
    windowCount: 3,
  });
  group.add(shared.group);
  chimneySpots.push(shared.chimneyTop);
  windowMats.push(...shared.windowMats);

  group.add(buildWell(-6, 6));
  group.add(buildNoticeBoard(ZONES.noticeBoard.x, ZONES.noticeBoard.z));
  group.add(buildRowboat(ZONES.dock.x, ZONES.dock.z));
  group.add(buildMushroomStall(ZONES.fenStall.x, ZONES.fenStall.z));
  group.add(buildSeesaw(ZONES.seesaw.x, ZONES.seesaw.z));

  const campfire = buildCampfire(ZONES.campfire.x, ZONES.campfire.z);
  group.add(campfire.group);
  lanternLights.push(campfire.fireLight);
  lanternLightMax.push(3.5);

  // A couple of standing lanterns to mark the plaza and the bridge at night.
  const lanternSpots: Array<[number, number]> = [
    [ZONES.plaza.x - 3, ZONES.plaza.z + 6],
    [ZONES.bridge.x - RIVER_HALF_WIDTH - 2, ZONES.bridge.z],
  ];
  for (const [lx, lz] of lanternSpots) {
    const ly = terrainHeight(lx, lz);
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.08, 1.8, 6), wallMat(PALETTE.woodDark));
    post.position.set(lx, ly + 0.9, lz);
    group.add(post);
    const glassMat = new THREE.MeshStandardMaterial({
      color: PALETTE.lantern,
      emissive: new THREE.Color(PALETTE.lantern),
      emissiveIntensity: 0,
    });
    const glass = new THREE.Mesh(new THREE.SphereGeometry(0.22, 10, 8), glassMat);
    glass.position.set(lx, ly + 1.9, lz);
    group.add(glass);
    lanternMats.push(glassMat);
    const light = new THREE.PointLight(PALETTE.lantern, 0, 8, 2);
    light.position.set(lx, ly + 1.9, lz);
    group.add(light);
    lanternLights.push(light);
    lanternLightMax.push(1.6);
  }

  // Two-crank bridge, raised (impassable) by default.
  const bridgeLen = RIVER_HALF_WIDTH;
  const bridgeWidth = 3.4;
  const deckY = WATER_LEVEL + 0.35;
  const deckGeo = new THREE.BoxGeometry(bridgeLen, 0.22, bridgeWidth);
  const deckMat = wallMat(PALETTE.wood);
  const raisedAngle = 1.15;

  function buildHalf(hingeX: number, dirSign: 1 | -1): { pivot: THREE.Group; angle: number } {
    const pivot = new THREE.Group();
    pivot.position.set(hingeX, deckY, ZONES.bridge.z);
    const deck = new THREE.Mesh(deckGeo, deckMat);
    deck.position.set((dirSign * bridgeLen) / 2, 0, 0);
    deck.castShadow = true;
    pivot.add(deck);
    const crank = new THREE.Group();
    const wheel = new THREE.Mesh(new THREE.TorusGeometry(0.4, 0.07, 8, 12), wallMat(PALETTE.stone));
    wheel.rotation.y = Math.PI / 2;
    crank.add(wheel);
    const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.8, 6), wallMat(PALETTE.woodDark));
    handle.position.set(0.4, 0, 0);
    handle.rotation.z = Math.PI / 2;
    crank.add(handle);
    crank.position.set(0, -0.2, dirSign * 0.9);
    pivot.add(crank);
    group.add(pivot);
    return { pivot, angle: dirSign * raisedAngle };
  }

  const westHalf = buildHalf(ZONES.riverX - RIVER_HALF_WIDTH, 1);
  const eastHalf = buildHalf(ZONES.riverX + RIVER_HALF_WIDTH, -1);
  westHalf.pivot.rotation.z = westHalf.angle;
  eastHalf.pivot.rotation.z = eastHalf.angle;

  const bridge: BridgeHandle = {
    bounds: {
      minX: ZONES.riverX - RIVER_HALF_WIDTH - 0.5,
      maxX: ZONES.riverX + RIVER_HALF_WIDTH + 0.5,
      minZ: ZONES.bridge.z - bridgeWidth / 2,
      maxZ: ZONES.bridge.z + bridgeWidth / 2,
    },
    deckY,
    setProgress(p: number) {
      westHalf.pivot.rotation.z = THREE.MathUtils.lerp(westHalf.angle, 0, p);
      eastHalf.pivot.rotation.z = THREE.MathUtils.lerp(eastHalf.angle, 0, p);
    },
  };

  const flower = buildGiantFlower(ZONES.giantFlower.x, ZONES.giantFlower.z);
  group.add(flower.group);

  const island = buildFloatingIsland(ZONES.floatingIsland);
  group.add(island);

  function update(t: number): void {
    campfire.fireMat.emissiveIntensity = 1.2 + Math.sin(t * 9) * 0.25 + Math.sin(t * 3.1) * 0.15;
    campfire.fireLight.intensity = 3.2 + Math.sin(t * 9) * 0.5;
    const vines = (island.userData.vines as THREE.Mesh[]) ?? [];
    for (const vine of vines) {
      const phase = vine.userData.swayPhase as number;
      vine.rotation.x = Math.sin(t * 0.8 + phase) * 0.06;
      vine.rotation.z = Math.cos(t * 0.7 + phase) * 0.06;
    }
  }

  return {
    group,
    chimneySpots,
    nightGlow: { windowMats, lanternMats, lanternLights, lanternLightMax },
    bridge,
    giantFlower: flower.handle,
    update,
  };
}
