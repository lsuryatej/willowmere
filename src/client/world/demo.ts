import * as THREE from 'three';
import { Game } from '../game/Game';
import { createWorld } from './index';

// Standalone visual harness for src/client/world/** — no net/ui/entities
// dependencies. Boots Game + createWorld(seed 42) with a slow orbiting camera
// so the whole valley is visible without any input, plus a few keys for
// exercising the systems that would otherwise only react to server state.
//
// Keys: 1 clear, 2 petals, 3 rain, 4 fog, T toggles fast time-lapse,
// B toggles the bridge flag, G toggles the Giant Flower bloom flag.

const canvas = document.getElementById('game') as HTMLCanvasElement;
const game = new Game(canvas);

const world = createWorld(game, 42);

let orbitAngle = 0;
const orbitRadius = 75;
const orbitHeight = 36;
const orbitCenter = new THREE.Vector3(-10, 0, 5);

let fastForward = false;
let simTime = 0.32;

game.addSystem({
  update(dt) {
    orbitAngle += dt * 0.045;
    game.camera.position.set(
      orbitCenter.x + Math.cos(orbitAngle) * orbitRadius,
      orbitHeight,
      orbitCenter.z + Math.sin(orbitAngle) * orbitRadius,
    );
    game.camera.lookAt(orbitCenter.x, 4, orbitCenter.z);

    const rate = fastForward ? 0.02 : 1 / 1200;
    simTime = (simTime + dt * rate) % 1;
    world.setTimeOfDay(simTime);
  },
});

window.addEventListener('keydown', (e) => {
  switch (e.key) {
    case '1':
      world.setWeather('clear');
      break;
    case '2':
      world.setWeather('petals');
      break;
    case '3':
      world.setWeather('rain');
      break;
    case '4':
      world.setWeather('fog');
      break;
    case 't':
    case 'T':
      fastForward = !fastForward;
      break;
    case 'b':
    case 'B':
      world.setFlag('bridgeLowered', !world.flags.bridgeLowered);
      break;
    case 'g':
    case 'G':
      world.setFlag('flowerBloomed', !world.flags.flowerBloomed);
      break;
  }
});

game.start();

console.log('[willowmere] world demo booted. Keys: 1-4 weather, T time-lapse, B bridge, G flower bloom.');
