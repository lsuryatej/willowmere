import * as THREE from 'three';
import { Game, type GameSystem } from './game/Game';
import { NET, PALETTE } from '../shared/constants';
import type { PlayerState, WorldState } from '../shared/protocol';
import { mountLobby, type LobbySession } from './ui/lobby';
import { RemoteStateBuffer } from './net/remoteState';
import { createWorld, type World } from './world';

import { createCharacterMesh } from './entities/character';
import { InputSystem } from './systems/input';
import { CameraSystem } from './systems/camera';
import { MovementSystem } from './systems/movement';
import { EmoteSystem } from './systems/emotes';
import { InteractionSystem } from './systems/interaction';
import { CoopSystem } from './systems/coop';

const canvas = document.getElementById('game') as HTMLCanvasElement;
const uiRoot = document.getElementById('ui-root') as HTMLElement;
const game = new Game(canvas);

// Default starting camera coordinates (will be overridden once character loads)
game.camera.position.set(0, 6, 12);
game.camera.lookAt(0, 1, 0);
game.start();

// Pass game object into mountLobby so the creator UI has access to it for 3D previews
mountLobby(uiRoot, game, (session) => spawnGame(session));

function applyWorldState(world: World, w: WorldState): void {
  world.setTimeOfDay(w.timeOfDay);
  world.setWeather(w.weather);
  for (const [name, value] of Object.entries(w.flags)) world.setFlag(name, value);
}

function spawnGame(session: LobbySession): void {
  const { conn } = session;

  const world = createWorld(game, session.world.seed);
  applyWorldState(world, session.world);

  // Spawn real procedural local character mesh
  const local = createCharacterMesh(session.you.character);
  local.position.set(0, 0.85, 3);
  game.scene.add(local);

  // Instantiate standard systems
  const inputSys = new InputSystem();
  game.addSystem(inputSys);

  const cameraSys = new CameraSystem();
  cameraSys.target = local;
  game.addSystem(cameraSys);

  const moveSys = new MovementSystem(local, inputSys, cameraSys, world);
  game.addSystem(moveSys);
  game.scene.userData.moveSys = moveSys; // store reference for co-op forces

  const emoteSys = new EmoteSystem(
    local,
    () => partner,
    inputSys,
    conn,
    session.code,
    session.you,
    () => session.peer,
  );
  game.addSystem(emoteSys);
  game.scene.userData.emoteSys = emoteSys;

  const interactSys = new InteractionSystem(local, inputSys);
  game.addSystem(interactSys);

  const coopSys = new CoopSystem(
    local,
    () => partner,
    inputSys,
    conn,
    interactSys,
    session.you,
  );
  game.addSystem(coopSys);
  coopSys.setupScene(game);

  let partner: THREE.Group | null = null;
  const remote = new RemoteStateBuffer();
  let peerId: string | null = session.peer?.id ?? null;

  function ensurePartnerMesh(): THREE.Group {
    if (!partner) {
      const pInfo = session.peer;
      if (pInfo) {
        partner = createCharacterMesh(pInfo.character);
      } else {
        // Fallback dummy character
        partner = createCharacterMesh(session.you.character);
      }
      game.scene.add(partner);
    }
    return partner;
  }

  if (session.peer) ensurePartnerMesh();

  conn.onMessage((msg) => {
    if (msg.t === 'world') {
      game.paused = msg.world.paused;
      applyWorldState(world, msg.world);
    } else if (msg.t === 'peer_joined') {
      peerId = msg.peer.id;
      session.peer = msg.peer; // Sync session peer reference
      remote.reset();
      ensurePartnerMesh();
    } else if (msg.t === 'peer_left') {
      peerId = null;
      session.peer = null;
      remote.reset();
      if (partner) {
        game.scene.remove(partner);
        partner.traverse((child) => {
          if (child instanceof THREE.Mesh) child.geometry.dispose();
        });
        partner = null;
      }
    } else if (msg.t === 'joined' && msg.code === session.code) {
      peerId = msg.peer?.id ?? null;
      session.peer = msg.peer;
      remote.reset();
      if (msg.peer) {
        ensurePartnerMesh();
      } else if (partner) {
        game.scene.remove(partner);
        partner.traverse((child) => {
          if (child instanceof THREE.Mesh) child.geometry.dispose();
        });
        partner = null;
      }
    } else if (msg.t === 'peer_state' && msg.id === peerId) {
      remote.push(msg.s);
    }
  });

  let sendAccumMs = 0;
  const sendIntervalMs = 1000 / NET.stateHz;

  // Remote player animation timing
  let remoteAnimTime = 0;

  const replicationSystem: GameSystem = {
    update(dt) {
      // 1. Sync remote partner location and animations
      if (partner) {
        const t = remote.sample();
        if (t) {
          partner.position.set(t.p[0], t.p[1], t.p[2]);
          partner.rotation.y = t.ry;
          
          remoteAnimTime += dt;
          updateRemoteAnimations(partner, t.anim, remoteAnimTime);
        }
      }

      // 2. Transmit local player coordinates & movement/emote state to server
      sendAccumMs += dt * 1000;
      if (sendAccumMs >= sendIntervalMs) {
        sendAccumMs = 0;
        
        // Anim string maps to the active emote code, jump state, or local movement
        let anim = 'idle';
        if (emoteSys.activeEmoteId) {
          anim = emoteSys.activeEmoteId;
        } else if (moveSys.velocity.y > 0.1 && !moveSys.velocity.equals(new THREE.Vector3(0, moveSys.velocity.y, 0))) {
          anim = 'jump';
        } else if (moveSys.velocity.y < -0.1) {
          anim = 'fall';
        } else if (moveSys.velocity.lengthSq() > 0.1) {
          anim = inputSys.isPressed('shift') ? 'frolic' : 'run';
        }

        const s: PlayerState = {
          p: [local.position.x, local.position.y, local.position.z],
          ry: local.rotation.y,
          v: [moveSys.velocity.x, moveSys.velocity.y, moveSys.velocity.z],
          anim,
          t: Date.now(),
        };
        conn.send({ t: 'state', s });
      }
    },
  };

  game.addSystem(replicationSystem);
}

// Procedural wiggles for the remote player character
function updateRemoteAnimations(mesh: THREE.Group, anim: string, time: number) {
  const bodyGroup = mesh.getObjectByName('body_group');
  const headGroup = mesh.getObjectByName('head_group');
  const leftLeg = mesh.getObjectByName('left_leg');
  const rightLeg = mesh.getObjectByName('right_leg');
  const leftArm = mesh.getObjectByName('left_arm');
  const rightArm = mesh.getObjectByName('right_arm');
  const tail = mesh.getObjectByName('tail');
  const leftEar = mesh.getObjectByName('left_ear');
  const rightEar = mesh.getObjectByName('right_ear');

  // Reset structures
  if (bodyGroup) {
    bodyGroup.position.set(0, 0, 0);
    bodyGroup.rotation.set(0, 0, 0);
    bodyGroup.scale.set(1, 1, 1);
  }
  if (leftLeg) leftLeg.rotation.x = 0;
  if (rightLeg) rightLeg.rotation.x = 0;
  if (leftArm) { leftArm.rotation.x = 0; leftArm.rotation.z = 0.15; }
  if (rightArm) { rightArm.rotation.x = 0; rightArm.rotation.z = -0.15; }
  if (headGroup) headGroup.rotation.set(0, 0, 0);

  if (anim === 'jump' || anim === 'fall') {
    if (leftLeg) leftLeg.rotation.x = -0.35;
    if (rightLeg) rightLeg.rotation.x = -0.35;
    if (leftArm) { leftArm.rotation.x = 0.5; leftArm.rotation.z = 0.45; }
    if (rightArm) { rightArm.rotation.x = 0.5; rightArm.rotation.z = -0.45; }
    if (bodyGroup) bodyGroup.scale.set(0.9, 1.15, 0.9);
  } else if (anim === 'run' || anim === 'frolic') {
    const freq = anim === 'frolic' ? 15 : 10;
    const legSwing = Math.sin(time * freq) * 0.65;
    if (leftLeg) leftLeg.rotation.x = legSwing;
    if (rightLeg) rightLeg.rotation.x = -legSwing;
    if (leftArm) { leftArm.rotation.x = -legSwing * 0.7; leftArm.rotation.z = 0.2; }
    if (rightArm) { rightArm.rotation.x = legSwing * 0.7; rightArm.rotation.z = -0.2; }
    if (bodyGroup) bodyGroup.position.y = Math.abs(Math.sin(time * freq)) * 0.1;
    if (tail) {
      tail.rotation.z = Math.sin(time * freq) * 0.3;
      tail.rotation.x = -Math.PI / 4 + Math.cos(time * freq * 0.5) * 0.08;
    }
  } else if (anim === 'idle') {
    const breathe = Math.sin(time * 2.8) * 0.025;
    if (bodyGroup) {
      bodyGroup.scale.set(2 - (1 + breathe), 1 + breathe, 2 - (1 + breathe));
    }
  } else {
    // Drive remote partner emotes
    switch (anim) {
      case 'wave':
        if (rightArm) {
          rightArm.rotation.z = -1.6;
          rightArm.rotation.x = Math.sin(time * 16) * 0.35;
        }
        break;
      case 'dance':
        if (bodyGroup) {
          bodyGroup.rotation.z = Math.sin(time * 10) * 0.22;
          bodyGroup.position.y = Math.abs(Math.sin(time * 10)) * 0.15;
        }
        break;
      case 'cheer':
        if (leftArm && rightArm) {
          leftArm.rotation.z = 1.8;
          rightArm.rotation.z = -1.8;
          leftArm.rotation.x = Math.sin(time * 12) * 0.2;
          rightArm.rotation.x = -Math.sin(time * 12) * 0.2;
        }
        if (bodyGroup) {
          bodyGroup.position.y = Math.abs(Math.sin(time * 8)) * 0.3;
        }
        break;
      case 'heart':
        if (leftArm && rightArm) {
          leftArm.rotation.z = 1.3;
          leftArm.rotation.x = 0.5;
          rightArm.rotation.z = -1.3;
          rightArm.rotation.x = 0.5;
        }
        break;
      case 'shrug':
        if (leftArm && rightArm) {
          leftArm.rotation.z = 0.5;
          rightArm.rotation.z = -0.5;
        }
        if (headGroup) {
          headGroup.rotation.x = 0.15;
          headGroup.rotation.y = Math.sin(time * 2) * 0.05;
        }
        break;
      case 'cry':
        if (headGroup) headGroup.rotation.x = 0.25;
        if (leftArm && rightArm) {
          leftArm.rotation.z = 0.8;
          leftArm.rotation.x = 0.6 + Math.sin(time * 12) * 0.1;
          rightArm.rotation.z = -0.8;
          rightArm.rotation.x = 0.6 + Math.sin(time * 12) * 0.1;
        }
        break;
      case 'sit':
      case 'paired_sittogether':
        if (bodyGroup) bodyGroup.position.y = -0.22;
        if (leftLeg) { leftLeg.rotation.x = -Math.PI / 2; leftLeg.rotation.y = -0.25; }
        if (rightLeg) { rightLeg.rotation.x = -Math.PI / 2; rightLeg.rotation.y = 0.25; }
        break;
      case 'sleep':
        if (bodyGroup) {
          bodyGroup.rotation.z = Math.PI / 2;
          bodyGroup.position.y = -0.45;
        }
        break;
      case 'paired_hug':
        if (leftArm && rightArm) {
          leftArm.rotation.z = 0.4;
          leftArm.rotation.x = 0.5;
          rightArm.rotation.z = -0.4;
          rightArm.rotation.x = 0.5;
        }
        if (bodyGroup) bodyGroup.rotation.x = 0.08;
        break;
      case 'paired_highfive':
        // The sender uses their respective arms based on their role
        // For simplicity, make it look aligned
        if (leftArm) {
          leftArm.rotation.z = 1.4;
          leftArm.rotation.x = 0.4;
        }
        break;
      case 'paired_holdhands':
        if (leftArm) {
          leftArm.rotation.z = 0.3;
          leftArm.rotation.x = 0.15;
        }
        break;
      case 'paired_piggyback':
        // Determine who's carrying whom
        // Receiver is rider (anim is paired_piggyback)
        // Initiator is carrier (anim is paired_piggyback)
        // Since we don't have separate role string in remote state, we rely on vertical offset or proximity
        // For simplicity, bend forward slightly and pose arms back
        if (bodyGroup) bodyGroup.rotation.x = 0.2;
        if (leftArm && rightArm) {
          leftArm.rotation.x = -0.5;
          rightArm.rotation.x = -0.5;
        }
        break;
      case 'paired_headpat':
        if (leftArm) {
          leftArm.rotation.z = 1.1;
          leftArm.rotation.x = 0.3 + Math.sin(time * 12) * 0.15;
        }
        break;
      case 'paired_shareumbrella':
        if (rightArm) {
          rightArm.rotation.z = -1.6;
          rightArm.rotation.x = 0.2;
        }
        break;
    }
  }
}

console.log('[willowmere] phase 3 boot ok');
