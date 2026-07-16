import * as THREE from 'three';
import { Game, type GameSystem } from '../game/Game';
import { DAY_LENGTH_SEC, type Weather } from '../../shared/constants';
import { buildGroundMesh, terrainHeight } from './terrain';
import { buildRiver } from './water';
import { buildStructures } from './structures';
import { buildNature } from './nature';
import { buildSky } from './sky';
import { buildWeather } from './weather';

// Owns everything under src/client/world/**. createWorld() builds all meshes
// and registers one system with the Game loop; nothing here reaches outside
// this directory except reading the shared contract and pushing into Game.

export interface World {
  /** 0..1, 0 = midnight, 0.5 = noon. Call periodically with the server clock;
   *  between calls the world keeps advancing on its own local fallback clock. */
  setTimeOfDay(t: number): void;
  setWeather(w: Weather): void;
  /** Analytic terrain sample (river, bridge deck, bloomed-flower platform all
   *  included) for future character physics. Not a raycast — safe to call every frame. */
  getGroundHeight(x: number, z: number): number;
  /** World flags, e.g. setFlag('bridgeLowered', true) animates the bridge down,
   *  setFlag('flowerBloomed', true) opens the Giant Flower into a platform. */
  setFlag(name: string, value: boolean | number | string): void;
  readonly flags: Readonly<Record<string, boolean | number | string>>;
}

const FLAG_LERP_SEC = 1.5;
const START_TIME_OF_DAY = 0.32; // mid-morning, so a fresh room doesn't boot into darkness

export function createWorld(game: Game, seed: number): World {
  const ground = buildGroundMesh();
  game.scene.add(ground);

  const river = buildRiver();
  game.scene.add(river.mesh);

  const structures = buildStructures();
  game.scene.add(structures.group);

  const nature = buildNature(seed, structures.chimneySpots);
  game.scene.add(nature.group);

  const sky = buildSky(game.scene);
  const weather = buildWeather(game.scene);

  const flags: Record<string, boolean | number | string> = {};
  let bridgeProgress = 0;
  let flowerProgress = 0;
  let timeOfDay = START_TIME_OF_DAY;
  let elapsed = 0;

  function applyFlagProgress(dt: number): void {
    const bridgeTarget = flags.bridgeLowered ? 1 : 0;
    bridgeProgress = THREE.MathUtils.clamp(
      bridgeProgress + Math.sign(bridgeTarget - bridgeProgress) * (dt / FLAG_LERP_SEC),
      0,
      1,
    );
    structures.bridge.setProgress(bridgeProgress);

    const flowerTarget = flags.flowerBloomed ? 1 : 0;
    flowerProgress = THREE.MathUtils.clamp(
      flowerProgress + Math.sign(flowerTarget - flowerProgress) * (dt / FLAG_LERP_SEC),
      0,
      1,
    );
    structures.giantFlower.setBloom(flowerProgress);
  }

  function applyNightGlow(nightFactor: number): void {
    const { windowMats, lanternMats, lanternLights, lanternLightMax } = structures.nightGlow;
    for (const m of windowMats) m.emissiveIntensity = nightFactor * 1.6;
    for (const m of lanternMats) m.emissiveIntensity = nightFactor * 1.8;
    for (let i = 0; i < lanternLights.length; i++) {
      lanternLights[i].intensity = lanternLightMax[i] * (0.35 + nightFactor * 0.65);
    }
  }

  const system: GameSystem = {
    update(dt: number) {
      elapsed += dt;
      timeOfDay = (timeOfDay + dt / DAY_LENGTH_SEC) % 1;

      applyFlagProgress(dt);

      const fog = game.scene.fog as THREE.Fog | null;
      weather.update(dt, elapsed, fog, game.camera.position);
      sky.update(dt, timeOfDay, weather.darken, fog);
      applyNightGlow(sky.nightFactor);

      river.update(elapsed);
      structures.update(elapsed, dt);
      nature.update(elapsed, dt, sky.nightFactor);
    },
  };
  game.addSystem(system);

  const world: World = {
    setTimeOfDay(t: number) {
      timeOfDay = ((t % 1) + 1) % 1;
    },
    setWeather(w: Weather) {
      weather.setWeather(w);
    },
    getGroundHeight(x: number, z: number): number {
      let h = terrainHeight(x, z);

      const b = structures.bridge.bounds;
      if (bridgeProgress > 0.01 && x >= b.minX && x <= b.maxX && z >= b.minZ && z <= b.maxZ) {
        h = THREE.MathUtils.lerp(h, structures.bridge.deckY, bridgeProgress);
      }

      const gf = structures.giantFlower;
      const d = Math.hypot(x - gf.center.x, z - gf.center.y);
      if (flowerProgress > 0.01 && d <= gf.platformRadius) {
        h = THREE.MathUtils.lerp(h, gf.platformY, flowerProgress);
      }

      return h;
    },
    setFlag(name: string, value: boolean | number | string) {
      flags[name] = value;
    },
    flags,
  };

  return world;
}
