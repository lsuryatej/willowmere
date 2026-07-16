import * as THREE from 'three';
import { Game, type GameSystem } from './game/Game';
import { MOVE, NET, PALETTE } from '../shared/constants';
import type { PlayerState, WorldState } from '../shared/protocol';
import { mountLobby, type LobbySession } from './ui/lobby';
import { RemoteStateBuffer } from './net/remoteState';
import { createWorld, type World } from './world';

const canvas = document.getElementById('game') as HTMLCanvasElement;
const uiRoot = document.getElementById('ui-root') as HTMLElement;
const game = new Game(canvas);

game.camera.position.set(0, 6, 12);
game.camera.lookAt(0, 1, 0);
game.start();

mountLobby(uiRoot, (session) => spawnGame(session));

function makeCapsule(bodyColor: string): THREE.Mesh {
  const mesh = new THREE.Mesh(
    new THREE.CapsuleGeometry(0.4, 0.9, 6, 12),
    new THREE.MeshToonMaterial({ color: bodyColor }),
  );
  mesh.position.y = 0.85;
  mesh.castShadow = true;
  return mesh;
}

function applyWorldState(world: World, w: WorldState): void {
  world.setTimeOfDay(w.timeOfDay);
  world.setWeather(w.weather);
  for (const [name, value] of Object.entries(w.flags)) world.setFlag(name, value);
}

function spawnGame(session: LobbySession): void {
  const { conn } = session;

  const world = createWorld(game, session.world.seed);
  applyWorldState(world, session.world);

  // Placeholder capsules until Phase 3 brings real characters. Local player
  // uses their own body color; partner gets a distinct pastel so the two are
  // easy to tell apart in this temporary look.
  const local = makeCapsule(session.you.character.bodyColor);
  local.position.set(0, 0.85, 3);
  game.scene.add(local);

  let partner: THREE.Mesh | null = null;
  const remote = new RemoteStateBuffer();
  let peerId: string | null = session.peer?.id ?? null;

  function ensurePartnerMesh(): THREE.Mesh {
    if (!partner) {
      partner = makeCapsule(PALETTE.accent);
      game.scene.add(partner);
    }
    return partner;
  }

  if (session.peer) ensurePartnerMesh();

  conn.onMessage((msg) => {
    if (msg.t === 'world') {
      // Disconnect pause stops the world clock server-side; mirror it locally
      // so systems (movement included) freeze under the pause overlay too.
      game.paused = msg.world.paused;
      applyWorldState(world, msg.world);
    } else if (msg.t === 'peer_joined') {
      peerId = msg.peer.id;
      remote.reset();
      ensurePartnerMesh();
    } else if (msg.t === 'peer_left') {
      peerId = null;
      remote.reset();
      if (partner) {
        game.scene.remove(partner);
        partner = null;
      }
    } else if (msg.t === 'joined' && msg.code === session.code) {
      // Our own socket reconnected (drop, server restart, ...) and rejoined
      // via the session-keepalive layer in lobby.ts. Re-sync against
      // whatever the room says right now: the partner may have changed seats
      // or reconnected too while we were gone, so re-key peerId rather than
      // trusting stale state from before the gap.
      peerId = msg.peer?.id ?? null;
      remote.reset();
      if (msg.peer) {
        ensurePartnerMesh();
      } else if (partner) {
        game.scene.remove(partner);
        partner = null;
      }
    } else if (msg.t === 'peer_state' && msg.id === peerId) {
      remote.push(msg.s);
    }
  });

  const keys = new Set<string>();
  window.addEventListener('keydown', (e) => keys.add(e.key.toLowerCase()));
  window.addEventListener('keyup', (e) => keys.delete(e.key.toLowerCase()));

  const velocity = new THREE.Vector3();
  let sendAccumMs = 0;
  const sendIntervalMs = 1000 / NET.stateHz;

  const movementSystem: GameSystem = {
    update(dt) {
      // Placeholder movement: world-axis WASD, no acceleration/physics.
      // Phase 3 replaces this with camera-relative movement + squash/stretch.
      const dir = new THREE.Vector3(
        (keys.has('d') ? 1 : 0) - (keys.has('a') ? 1 : 0),
        0,
        (keys.has('s') ? 1 : 0) - (keys.has('w') ? 1 : 0),
      );
      const moving = dir.lengthSq() > 0;
      if (moving) {
        dir.normalize().multiplyScalar(MOVE.runSpeed);
        local.rotation.y = Math.atan2(dir.x, dir.z);
      }
      velocity.set(dir.x, 0, dir.z);
      local.position.x += velocity.x * dt;
      local.position.z += velocity.z * dt;
      local.position.y = world.getGroundHeight(local.position.x, local.position.z) + 0.85;

      game.camera.position.set(local.position.x, local.position.y + 5.5, local.position.z + 9);
      game.camera.lookAt(local.position.x, local.position.y + 0.5, local.position.z);

      // Interpolated partner transform.
      if (partner) {
        const t = remote.sample();
        if (t) {
          partner.position.set(t.p[0], t.p[1], t.p[2]);
          partner.rotation.y = t.ry;
        }
      }

      // Send local state at NET.stateHz.
      sendAccumMs += dt * 1000;
      if (sendAccumMs >= sendIntervalMs) {
        sendAccumMs = 0;
        const s: PlayerState = {
          p: [local.position.x, local.position.y, local.position.z],
          ry: local.rotation.y,
          v: [velocity.x, velocity.y, velocity.z],
          anim: moving ? 'run' : 'idle',
          t: Date.now(),
        };
        conn.send({ t: 'state', s });
      }
    },
  };

  game.addSystem(movementSystem);
}

console.log('[willowmere] phase 1 boot ok');
