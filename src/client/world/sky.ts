import * as THREE from 'three';
import { PALETTE } from '../../shared/constants';
import { mulberry32 } from './rng';

export interface SkyHandle {
  sun: THREE.DirectionalLight;
  /** 0 at deep night, 1 at full day noon. Read by structures/nature for glow toggles. */
  nightFactor: number;
  update(dt: number, timeOfDay: number, darken: number, fog: THREE.Fog | null): void;
}

function smooth(e0: number, e1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

const cNight = new THREE.Color(PALETTE.skyNight);
const cDay = new THREE.Color(PALETTE.skyDay);
const cDawn = new THREE.Color(PALETTE.skyDawn);
const cDusk = new THREE.Color(PALETTE.skyDusk);
const cHorizonNight = new THREE.Color(PALETTE.skyNight).lerp(new THREE.Color('#4a5182'), 1);
const cGrassNight = new THREE.Color(PALETTE.grass).multiplyScalar(0.35);
const cGrassDay = new THREE.Color(PALETTE.grass);

const scratchA = new THREE.Color();
const scratchB = new THREE.Color();
const zenithColor = new THREE.Color();
const horizonColor = new THREE.Color();
const bgColor = new THREE.Color(PALETTE.skyDay);
const cUiBg = new THREE.Color(PALETTE.uiBg);

function weightedColor(out: THREE.Color, night: number, twilight: number, day: number, twilightColor: THREE.Color): THREE.Color {
  out.setRGB(0, 0, 0);
  scratchA.copy(cNight).multiplyScalar(night);
  out.add(scratchA);
  scratchA.copy(twilightColor).multiplyScalar(twilight);
  out.add(scratchA);
  scratchA.copy(cDay).multiplyScalar(day);
  out.add(scratchA);
  return out;
}

const SKY_RADIUS = 280;

function buildSkySphere(): { mesh: THREE.Mesh; ys: Float32Array; colorAttr: THREE.BufferAttribute } {
  const geo = new THREE.SphereGeometry(SKY_RADIUS, 24, 16);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const ys = new Float32Array(pos.count);
  for (let i = 0; i < pos.count; i++) ys[i] = pos.getY(i) / SKY_RADIUS;
  const colorAttr = new THREE.BufferAttribute(new Float32Array(pos.count * 3), 3);
  geo.setAttribute('color', colorAttr);
  const mat = new THREE.MeshBasicMaterial({
    vertexColors: true,
    side: THREE.BackSide,
    fog: false,
    depthWrite: false,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = -10;
  mesh.name = 'sky';
  return { mesh, ys, colorAttr };
}

function buildStars(): THREE.Points {
  const rng = mulberry32(1337);
  const count = 340;
  const positions = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const theta = rng() * Math.PI * 2;
    const phi = Math.acos(rng() * 0.85); // upper hemisphere-ish, avoid the ground band
    const r = SKY_RADIUS * 0.96;
    positions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
    positions[i * 3 + 1] = r * Math.cos(phi);
    positions[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const mat = new THREE.PointsMaterial({
    color: PALETTE.uiBg,
    size: 1.6,
    sizeAttenuation: false,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    fog: false,
  });
  const points = new THREE.Points(geo, mat);
  points.name = 'stars';
  points.frustumCulled = false;
  return points;
}

export function buildSky(scene: THREE.Scene): SkyHandle {
  const { mesh: skyMesh, ys, colorAttr } = buildSkySphere();
  scene.add(skyMesh);
  scene.background = bgColor;

  const stars = buildStars();
  scene.add(stars);

  const sun = new THREE.DirectionalLight(PALETTE.lantern, 2.2);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  const cam = sun.shadow.camera as THREE.OrthographicCamera;
  cam.left = -130;
  cam.right = 130;
  cam.top = 130;
  cam.bottom = -130;
  cam.near = 1;
  cam.far = 320;
  scene.add(sun);

  const hemi = new THREE.HemisphereLight(PALETTE.skyDay, PALETTE.grass, 0.9);
  scene.add(hemi);

  const sunDisc = new THREE.Mesh(
    new THREE.SphereGeometry(6, 16, 12),
    new THREE.MeshBasicMaterial({ color: PALETTE.lantern, fog: false }),
  );
  scene.add(sunDisc);

  const orbitRadius = 220;

  const handle: SkyHandle = {
    sun,
    nightFactor: 0,
    update(_dt: number, timeOfDay: number, darken: number, fog: THREE.Fog | null) {
      const angle = (timeOfDay - 0.25) * Math.PI * 2;
      const sunHeight = Math.sin(angle);
      const isMorning = timeOfDay < 0.5;
      const twilightColor = isMorning ? cDawn : cDusk;

      const night = 1 - smooth(-0.3, -0.02, sunHeight);
      const day = smooth(0.05, 0.35, sunHeight);
      const twilight = Math.max(0, 1 - night - day);

      handle.nightFactor = Math.min(1, Math.max(0, night));

      // Zenith / horizon gradient for the sky sphere.
      weightedColor(scratchB, night, twilight, day, twilightColor);
      zenithColor.copy(scratchB).multiplyScalar(0.82 * (1 - darken * 0.45));
      horizonColor
        .copy(scratchB)
        .lerp(night > 0.5 ? cHorizonNight : cUiBg, night > 0.5 ? 0.3 : 0.25)
        .multiplyScalar(1 - darken * 0.35);

      for (let i = 0; i < ys.length; i++) {
        const t = smooth(-0.15, 0.55, ys[i]);
        scratchA.copy(horizonColor).lerp(zenithColor, t);
        colorAttr.setXYZ(i, scratchA.r, scratchA.g, scratchA.b);
      }
      colorAttr.needsUpdate = true;

      bgColor.copy(scratchB).multiplyScalar(1 - darken * 0.4);
      if (fog) {
        fog.color.copy(scratchB).multiplyScalar(1 - darken * 0.3);
      }

      // Sun/moon orbit: rises in +x, sets in -x, arcs overhead at noon.
      const sx = Math.cos(angle) * orbitRadius;
      const sy = Math.sin(angle) * orbitRadius * 0.75 + 20;
      const sz = orbitRadius * 0.25;
      sun.position.set(sx, Math.max(sy, -40), sz);
      sunDisc.position.copy(sun.position).setLength(180);

      const isNightNow = handle.nightFactor > 0.6;
      const discMat = sunDisc.material as THREE.MeshBasicMaterial;
      discMat.color.set(isNightNow ? PALETTE.stone : PALETTE.lantern);
      sunDisc.scale.setScalar(isNightNow ? 0.6 : 1);

      sun.intensity = THREE.MathUtils.lerp(0.35, 2.4, day) + twilight * 0.6;
      sun.color.set(twilight > 0.3 ? twilightColor : isNightNow ? '#c9d3f2' : '#fff4e0');

      hemi.intensity = THREE.MathUtils.lerp(0.22, 0.95, day + twilight * 0.5);
      hemi.color.copy(scratchB);
      scratchA.copy(cGrassNight).lerp(cGrassDay, day + twilight * 0.5);
      hemi.groundColor.copy(scratchA);

      const starMat = stars.material as THREE.PointsMaterial;
      starMat.opacity = handle.nightFactor * 0.85;
    },
  };

  return handle;
}
