import * as THREE from 'three';
import { PALETTE, type Weather } from '../../shared/constants';
import { mulberry32, rngRange } from './rng';

export interface WeatherHandle {
  darken: number; // 0..1, fed into sky.ts for the "sky darkens in rain" effect
  setWeather(w: Weather): void;
  update(dt: number, t: number, fog: THREE.Fog | null, cameraPos: THREE.Vector3): void;
}

const TRANSITION_SEC = 3;
const BASE_FOG = { near: 60, far: 220 };
const DENSE_FOG = { near: 12, far: 85 };

interface Cloud {
  mesh: THREE.InstancedMesh;
  ox: Float32Array; // per-instance base offset from camera
  oz: Float32Array;
  phase: Float32Array;
  height: number; // vertical span the particle falls through
  top: number; // offset above camera where a particle "spawns"
  fallSpeed: number;
  driftAmp: number;
}

function buildPetals(): Cloud {
  const count = 130;
  const geo = new THREE.PlaneGeometry(0.22, 0.22);
  const mat = new THREE.MeshBasicMaterial({
    color: PALETTE.blossom,
    transparent: true,
    opacity: 0,
    side: THREE.DoubleSide,
    depthWrite: false,
    fog: false,
  });
  const mesh = new THREE.InstancedMesh(geo, mat, count);
  mesh.frustumCulled = false;
  const rng = mulberry32(9001);
  const ox = new Float32Array(count);
  const oz = new Float32Array(count);
  const phase = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    ox[i] = rngRange(rng, -30, 30);
    oz[i] = rngRange(rng, -30, 30);
    phase[i] = rngRange(rng, 0, 100);
  }
  return { mesh, ox, oz, phase, height: 18, top: 12, fallSpeed: 1.1, driftAmp: 1.4 };
}

function buildRain(): Cloud {
  const count = 240;
  const geo = new THREE.CylinderGeometry(0.02, 0.02, 0.55, 3);
  const mat = new THREE.MeshBasicMaterial({
    color: PALETTE.water,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    fog: false,
  });
  const mesh = new THREE.InstancedMesh(geo, mat, count);
  mesh.frustumCulled = false;
  const rng = mulberry32(9002);
  const ox = new Float32Array(count);
  const oz = new Float32Array(count);
  const phase = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    ox[i] = rngRange(rng, -26, 26);
    oz[i] = rngRange(rng, -26, 26);
    phase[i] = rngRange(rng, 0, 100);
  }
  return { mesh, ox, oz, phase, height: 20, top: 14, fallSpeed: 13, driftAmp: 0.2 };
}

const dummy = new THREE.Object3D();

function updateCloud(cloud: Cloud, t: number, amt: number, cameraPos: THREE.Vector3): void {
  const mat = cloud.mesh.material as THREE.MeshBasicMaterial;
  mat.opacity = amt * 0.8;
  if (amt < 0.01) return;
  const n = cloud.ox.length;
  for (let i = 0; i < n; i++) {
    const fall = ((t * cloud.fallSpeed + cloud.phase[i]) % cloud.height) - cloud.height / 2 + cloud.top;
    const drift = Math.sin(t * 0.6 + cloud.phase[i]) * cloud.driftAmp;
    dummy.position.set(cameraPos.x + cloud.ox[i] + drift, cameraPos.y + fall, cameraPos.z + cloud.oz[i]);
    dummy.rotation.set(0.12, cloud.phase[i], 0);
    dummy.updateMatrix();
    cloud.mesh.setMatrixAt(i, dummy.matrix);
  }
  cloud.mesh.instanceMatrix.needsUpdate = true;
}

export function buildWeather(scene: THREE.Scene): WeatherHandle {
  const petals = buildPetals();
  const rain = buildRain();
  scene.add(petals.mesh, rain.mesh);

  let current: Weather = 'clear';
  const amt = { petals: 0, rain: 0, fog: 0 };

  const handle: WeatherHandle = {
    darken: 0,
    setWeather(w: Weather) {
      current = w;
    },
    update(dt: number, t: number, fog: THREE.Fog | null, cameraPos: THREE.Vector3) {
      const rate = dt / TRANSITION_SEC;
      const target = { petals: current === 'petals' ? 1 : 0, rain: current === 'rain' ? 1 : 0, fog: current === 'fog' ? 1 : 0 };
      amt.petals = THREE.MathUtils.clamp(amt.petals + Math.sign(target.petals - amt.petals) * rate, 0, 1);
      amt.rain = THREE.MathUtils.clamp(amt.rain + Math.sign(target.rain - amt.rain) * rate, 0, 1);
      amt.fog = THREE.MathUtils.clamp(amt.fog + Math.sign(target.fog - amt.fog) * rate, 0, 1);

      updateCloud(petals, t, amt.petals, cameraPos);
      updateCloud(rain, t, amt.rain, cameraPos);

      handle.darken = amt.rain * 0.55 + amt.fog * 0.25;

      if (fog) {
        fog.near = THREE.MathUtils.lerp(BASE_FOG.near, DENSE_FOG.near, amt.fog);
        fog.far = THREE.MathUtils.lerp(BASE_FOG.far, DENSE_FOG.far, amt.fog);
      }
    },
  };

  return handle;
}
