import * as THREE from 'three';
import type { Game, GameSystem } from '../game/Game';
import type { InputSystem } from './input';
import type { Connection } from '../net/connection';
import type { InteractionSystem } from './interaction';
import type { PlayerInfo, GameEvent } from '../../shared/protocol';
import { ZONES, MOVE, PALETTE } from '../../shared/constants';
import { createDucklingMesh } from '../entities/duckling';
import { WATER_LEVEL, terrainHeight } from '../world/terrain';

export class CoopSystem implements GameSystem {
  private localPlayer: THREE.Group;
  private partner: () => THREE.Group | null;
  private input: InputSystem;
  private conn: Connection;
  private interaction: InteractionSystem;
  private localInfo: PlayerInfo;

  // Active states
  private carryingItem: THREE.Object3D | null = null;
  private carryingMidpoint = new THREE.Vector3();
  private carryStartDist = 0;

  // Rowboat state
  private sittingInBoat = false;
  private boatSeatIndex = -1; // 0 or 1
  private boatMesh: THREE.Group | null = null;
  private oarCooldown = 0;

  // Marshmallow roasting
  private sittingOnLog = false;
  private logObj: THREE.Object3D | null = null;
  private roastProgress = 0; // 0..4 (2=golden, 3+=burnt)
  private isRoasting = false;
  private marshmallowMesh: THREE.Mesh | null = null;
  private roastUi: HTMLDivElement | null = null;

  // Fishing state
  private isFishing = false;
  private fishingSpot: THREE.Object3D | null = null;
  private fishBiteTimer = 0;
  private fishBiteActive = false;
  private fishLine: THREE.Line | null = null;

  // Seesaw state
  private sittingOnSeesaw = false;
  private seesawSide: 'east' | 'west' = 'west';

  // Ducklings
  private ducklings: THREE.Group[] = [];
  private ducklingVels: THREE.Vector3[] = [];

  // Pinned Notes
  private noteBubbles: HTMLDivElement[] = [];

  // Flower Crowns
  private flowerCount = 0;
  private localCrownMesh: THREE.Group | null = null;
  private partnerCrownMesh: THREE.Group | null = null;

  // Idle timer for sleep vote
  private idleTime = 0;

  constructor(
    localPlayer: THREE.Group,
    partnerGetter: () => THREE.Group | null,
    input: InputSystem,
    conn: Connection,
    interaction: InteractionSystem,
    localInfo: PlayerInfo,
  ) {
    this.localPlayer = localPlayer;
    this.partner = partnerGetter;
    this.input = input;
    this.conn = conn;
    this.interaction = interaction;
    this.localInfo = localInfo;

    // Listen to network events
    this.conn.onMessage(this.onServerMessage);
  }

  private onServerMessage = (msg: any): void => {
    if (msg.t === 'event') {
      const { ev } = msg;
      this.handleActivityEvent(ev);
    }
  };

  setupScene(game: Game): void {
    // 1. Hook into existing structures to make them interactable
    const structures = game.scene.getObjectByName('structures') as THREE.Group;
    if (!structures) return;

    // Bridge Cranks
    const westHinge = structures.children.find((c) => c.position.x === ZONES.riverX - 5.0);
    const eastHinge = structures.children.find((c) => c.position.x === ZONES.riverX + 5.0);

    if (westHinge) {
      const wCrank = westHinge.children.find((c) => c.position.z !== 0);
      if (wCrank) {
        wCrank.userData = {
          interactable: true,
          promptText: 'Crank West Hinge',
          holdTime: 3.0,
          radius: 2.2,
          promptHeight: 0.5,
          onInteract: () => this.crankBridge('west'),
        };
        this.interaction.register(wCrank);
      }
    }

    if (eastHinge) {
      const eCrank = eastHinge.children.find((c) => c.position.z !== 0);
      if (eCrank) {
        eCrank.userData = {
          interactable: true,
          promptText: 'Crank East Hinge',
          holdTime: 3.0,
          radius: 2.2,
          promptHeight: 0.5,
          onInteract: () => this.crankBridge('east'),
        };
        this.interaction.register(eCrank);
      }
    }

    // Giant Flower Watering Spots
    const flowerGroup = structures.children.find((c) => c.position.x === ZONES.giantFlower.x && c.position.z === ZONES.giantFlower.z);
    if (flowerGroup) {
      // Create two watering zones next to the stem
      const spotA = new THREE.Object3D();
      spotA.position.set(ZONES.giantFlower.x - 1.2, flowerGroup.position.y + 0.1, ZONES.giantFlower.z);
      spotA.userData = {
        interactable: true,
        promptText: 'Water Flower Spot A',
        holdTime: 3.0,
        radius: 2.0,
        onInteract: () => this.waterFlower('A'),
      };
      game.scene.add(spotA);
      this.interaction.register(spotA);

      const spotB = new THREE.Object3D();
      spotB.position.set(ZONES.giantFlower.x + 1.2, flowerGroup.position.y + 0.1, ZONES.giantFlower.z);
      spotB.userData = {
        interactable: true,
        promptText: 'Water Flower Spot B',
        holdTime: 3.0,
        radius: 2.0,
        onInteract: () => this.waterFlower('B'),
      };
      game.scene.add(spotB);
      this.interaction.register(spotB);
    }

    // Rowboat Seats
    const boat = structures.children.find((c) => c.position.x === ZONES.dock.x);
    if (boat) {
      this.boatMesh = boat as THREE.Group;
      const seatL = new THREE.Object3D();
      seatL.position.set(ZONES.dock.x, boat.position.y + 0.2, ZONES.dock.z - 0.45);
      seatL.userData = {
        interactable: true,
        promptText: 'Sit in Bow',
        radius: 1.8,
        onInteract: () => this.sitInBoat(0),
      };
      const seatR = new THREE.Object3D();
      seatR.position.set(ZONES.dock.x, boat.position.y + 0.2, ZONES.dock.z + 0.45);
      seatR.userData = {
        interactable: true,
        promptText: 'Sit in Stern',
        radius: 1.8,
        onInteract: () => this.sitInBoat(1),
      };
      game.scene.add(seatL, seatR);
      this.interaction.register(seatL);
      this.interaction.register(seatR);
    }

    // Campfire log benches & Marshmallow roasting spots
    const fireGroup = structures.children.find((c) => c.position.x === ZONES.campfire.x && c.position.z === ZONES.campfire.z);
    if (fireGroup) {
      // Find the log benches in fireGroup children
      const benches = fireGroup.children.filter((c) => c.position.y < 0.3 && c.position.y > 0.1);
      benches.forEach((bench, idx) => {
        // Convert local position to world
        const worldPos = bench.position.clone().add(fireGroup.position);
        const roastSpot = new THREE.Object3D();
        roastSpot.position.copy(worldPos).setY(worldPos.y + 0.3);
        roastSpot.userData = {
          interactable: true,
          promptText: 'Sit & Roast Marshmallow',
          radius: 2.2,
          onInteract: () => this.sitAndRoast(roastSpot),
        };
        game.scene.add(roastSpot);
        this.interaction.register(roastSpot);
      });
    }

    // Heavy Carry Item: Giant Pumpkin in village plaza
    const pumpkinMat = new THREE.MeshToonMaterial({ color: PALETTE.accent });
    const stemMat = new THREE.MeshToonMaterial({ color: PALETTE.grass });
    const pumpkin = new THREE.Group();
    pumpkin.name = 'pumpkin';
    const pMesh = new THREE.Mesh(new THREE.SphereGeometry(0.8, 12, 10), pumpkinMat);
    pMesh.scale.set(1.2, 0.9, 1.2);
    pMesh.castShadow = true;
    pumpkin.add(pMesh);
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.3, 6), stemMat);
    stem.position.y = 0.85;
    stem.rotation.z = 0.25;
    pumpkin.add(stem);
    pumpkin.position.set(-6.0, 0.45, -6.0); // plaza quadrant
    game.scene.add(pumpkin);

    pumpkin.userData = {
      interactable: true,
      promptText: 'Carry Pumpkin (Needs 2)',
      radius: 2.5,
      promptHeight: 0.6,
      onInteract: () => this.requestCarry(pumpkin),
    };
    this.interaction.register(pumpkin);

    // Seesaw seats
    const seesaw = structures.children.find((c) => c.position.x === ZONES.seesaw.x && c.position.z === ZONES.seesaw.z);
    if (seesaw) {
      const plank = seesaw.children.find((c) => c.position.y > 0.8);
      if (plank) {
        // West seat (higher by default rotation)
        const seatW = new THREE.Object3D();
        seatW.position.set(ZONES.seesaw.x - 2.4, seesaw.position.y + 0.8, ZONES.seesaw.z);
        seatW.userData = {
          interactable: true,
          promptText: 'Sit on Seesaw (West)',
          radius: 1.8,
          onInteract: () => this.useSeesaw('west', seatW),
        };
        // East seat
        const seatE = new THREE.Object3D();
        seatE.position.set(ZONES.seesaw.x + 2.4, seesaw.position.y + 0.4, ZONES.seesaw.z);
        seatE.userData = {
          interactable: true,
          promptText: 'Sit on Seesaw (East)',
          radius: 1.8,
          onInteract: () => this.useSeesaw('east', seatE),
        };
        game.scene.add(seatW, seatE);
        this.interaction.register(seatW);
        this.interaction.register(seatE);
      }
    }

    // Synchronized Fishing Spot
    const fishSpot = new THREE.Object3D();
    fishSpot.position.set(ZONES.fishingSpot.x, WATER_LEVEL + 0.1, ZONES.fishingSpot.z);
    fishSpot.userData = {
      interactable: true,
      promptText: 'Cast Fishing Line',
      radius: 3.5,
      onInteract: () => this.toggleFishing(fishSpot, game),
    };
    game.scene.add(fishSpot);
    this.interaction.register(fishSpot);

    // Flower Crown patch
    const patch = new THREE.Object3D();
    patch.position.set(ZONES.crownPatch.x, terrainHeight(ZONES.crownPatch.x, ZONES.crownPatch.z) + 0.1, ZONES.crownPatch.z);
    patch.userData = {
      interactable: true,
      promptText: 'Pick Flowers for Crown',
      radius: 3.5,
      onInteract: () => this.pickFlower(patch),
    };
    game.scene.add(patch);
    this.interaction.register(patch);

    // 2. Spawn 4 ducklings around the nest
    const numDucklings = 4;
    for (let i = 0; i < numDucklings; i++) {
      const angle = (i / numDucklings) * Math.PI * 2;
      const dist = 3.5 + Math.random() * 2;
      const dx = ZONES.duckNest.x + Math.cos(angle) * dist;
      const dz = ZONES.duckNest.z + Math.sin(angle) * dist;

      const duck = createDucklingMesh();
      duck.position.set(dx, terrainHeight(dx, dz), dz);
      game.scene.add(duck);
      this.ducklings.push(duck);
      this.ducklingVels.push(new THREE.Vector3());
    }

    // 3. blank Note spot E-triggers in Plaza
    const notePlaza = new THREE.Object3D();
    notePlaza.position.set(ZONES.plaza.x, terrainHeight(ZONES.plaza.x, ZONES.plaza.z) + 0.05, ZONES.plaza.z - 3.5);
    notePlaza.userData = {
      interactable: true,
      promptText: 'Pin a Note',
      radius: 3.0,
      onInteract: () => this.writeNotePrompt(notePlaza),
    };
    game.scene.add(notePlaza);
    this.interaction.register(notePlaza);
  }

  // --- ACTIVITY ACTIONS & TRIGGERS ---

  private crankBridge(side: 'west' | 'east'): void {
    this.conn.send({
      t: 'event',
      kind: 'coop/bridge_crank',
      data: { side, fromId: this.localInfo.id },
    });
  }

  private waterFlower(spot: 'A' | 'B'): void {
    this.conn.send({
      t: 'event',
      kind: 'coop/flower_water',
      data: { spot, fromId: this.localInfo.id },
    });
  }

  private requestCarry(item: THREE.Group): void {
    this.conn.send({
      t: 'event',
      kind: 'coop/carry_request',
      data: { itemId: item.name },
    });
  }

  private sitInBoat(seatIdx: number): void {
    if (this.sittingInBoat) {
      this.sittingInBoat = false;
      this.boatSeatIndex = -1;
      this.conn.send({ t: 'event', kind: 'coop/boat_leave', data: {} });
    } else {
      this.sittingInBoat = true;
      this.boatSeatIndex = seatIdx;
      this.conn.send({ t: 'event', kind: 'coop/boat_sit', data: { seatIdx } });
    }
  }

  private sitAndRoast(log: THREE.Object3D): void {
    if (this.sittingOnLog) {
      this.sittingOnLog = false;
      this.isRoasting = false;
      this.logObj = null;
      this.hideRoastUi();
      this.removeMarshmallow();
      this.conn.send({ t: 'event', kind: 'coop/campfire_leave', data: {} });
    } else {
      this.sittingOnLog = true;
      this.logObj = log;
      this.showRoastUi();
      this.addMarshmallow();
      this.conn.send({ t: 'event', kind: 'coop/campfire_sit', data: {} });
    }
  }

  private useSeesaw(side: 'east' | 'west', seat: THREE.Object3D): void {
    if (this.sittingOnSeesaw) {
      this.sittingOnSeesaw = false;
      this.conn.send({ t: 'event', kind: 'coop/seesaw_leave', data: {} });
    } else {
      this.sittingOnSeesaw = true;
      this.seesawSide = side;
      this.conn.send({ t: 'event', kind: 'coop/seesaw_sit', data: { side } });

      // Anchor local player on seesaw end
      this.localPlayer.position.copy(seat.position);
    }
  }

  private toggleFishing(spot: THREE.Object3D, game: Game): void {
    if (this.isFishing) {
      this.isFishing = false;
      this.removeFishingLine(game);
      this.conn.send({ t: 'event', kind: 'coop/fish_reel', data: { spotId: 'spot1', time: Date.now() } });
    } else {
      this.isFishing = true;
      this.fishingSpot = spot;
      this.fishBiteActive = false;
      this.fishBiteTimer = 2.5 + Math.random() * 4.0;
      this.createFishingLine(game);
      this.conn.send({ t: 'event', kind: 'coop/fish_cast', data: {} });
    }
  }

  private pickFlower(spot: THREE.Object3D): void {
    this.flowerCount = Math.min(3, this.flowerCount + 1);
    this.addSpeechBubble(this.localPlayer, `Picked flower (${this.flowerCount}/3) 🌸`);
    
    if (this.flowerCount === 3) {
      // Prompt option to weave with partner if close
      const activePartner = this.partner();
      if (activePartner && this.localPlayer.position.distanceTo(activePartner.position) <= 2.5) {
        this.addSpeechBubble(this.localPlayer, `Ready to weave crown! Press E near friend.`);
      }
    }
  }

  private writeNotePrompt(spot: THREE.Object3D): void {
    const root = document.getElementById('ui-root');
    if (!root) return;

    const wrap = document.createElement('div');
    wrap.className = 'chat-input-wrapper';
    wrap.innerHTML = `
      <input type="text" id="note-input-box" class="chat-input-box" placeholder="Write a note and pin it..." maxlength="60">
    `;
    root.appendChild(wrap);

    const input = wrap.querySelector('#note-input-box') as HTMLInputElement;
    input.focus();

    const self = this;
    input.addEventListener('keydown', function(e) {
      if (e.key === 'Enter') {
        const text = input.value.trim();
        if (text) {
          self.conn.send({
            t: 'event',
            kind: 'coop/note_pin',
            data: {
              text,
              x: spot.position.x + (Math.random() - 0.5) * 1.5,
              z: spot.position.z + (Math.random() - 0.5) * 1.5,
            },
          });
        }
        wrap.remove();
      }
    });
  }

  // --- NETWORK EVENT HANDLERS (SKELETAL ACTIONS & VISUALS) ---

  private handleActivityEvent(ev: GameEvent): void {
    const structures = this.localPlayer.parent?.getObjectByName('structures') as THREE.Group;

    switch (ev.kind) {
      case 'coop/bridge_wobble': {
        // Crank alone sad wobble
        if (structures) {
          const bridge = structures.children.find((c) => c.position.x === ZONES.riverX - 5.0 || c.position.x === ZONES.riverX + 5.0);
          if (bridge) {
            // Apply quick oscillation
            let t = 0;
            const wobble = () => {
              t += 0.12;
              bridge.position.y = WATER_LEVEL + 0.35 + Math.sin(t * 12) * 0.1;
              if (t < Math.PI * 2) requestAnimationFrame(wobble);
              else bridge.position.y = WATER_LEVEL + 0.35;
            };
            wobble();
          }
        }
        break;
      }
      case 'coop/flower_sneeze': {
        const target = ev.data.fromId === this.localInfo.id ? this.localPlayer : this.partner();
        if (target) {
          this.addSpeechBubble(target, "Solo water! ACHOOO! 🤧 (pollen cover)");
          this.spawnPollenExplosion(target);
        }
        break;
      }
      case 'coop/marshmallow_burn': {
        const target = ev.data.fromId === this.localInfo.id ? this.localPlayer : this.partner();
        if (target) {
          this.addSpeechBubble(target, "Oh no! Roasted too long! 🔥 Face soot!");
          this.sootCharacter(target);
        }
        break;
      }
      case 'coop/fish_rare': {
        const targetA = ev.data.playerIdA === this.localInfo.id ? this.localPlayer : this.partner();
        const targetB = ev.data.playerIdB === this.localInfo.id ? this.localPlayer : this.partner();
        if (targetA) this.addSpeechBubble(targetA, "WHOA! Sync catch! Rare Goldfish! 🌟🐟");
        if (targetB) this.addSpeechBubble(targetB, "WHOA! Sync catch! Rare Goldfish! 🌟🐟");
        break;
      }
      case 'coop/fish_common': {
        const target = ev.data.fromId === this.localInfo.id ? this.localPlayer : this.partner();
        if (target) this.addSpeechBubble(target, "Reeled in a common Trout! 🐟");
        break;
      }
      case 'coop/fish_junk': {
        const target = ev.data.fromId === this.localInfo.id ? this.localPlayer : this.partner();
        if (target) this.addSpeechBubble(target, "Reeled in a wet Boot... 🥾 (duck judges)");
        break;
      }
      case 'coop/note_pinned': {
        const root = document.getElementById('ui-root');
        if (root) {
          const noteEl = document.createElement('div');
          noteEl.className = 'pinned-note-card';
          noteEl.textContent = ev.data.text as string;
          root.appendChild(noteEl);

          const obj = new THREE.Object3D();
          obj.position.set(ev.data.x as number, terrainHeight(ev.data.x as number, ev.data.z as number) + 0.12, ev.data.z as number);
          this.localPlayer.parent?.add(obj);

          // We'll track it in update loop to project it
          (noteEl as any).target3D = obj;
          this.noteBubbles.push(noteEl);
        }
        break;
      }
      case 'coop/seesaw_launch': {
        // Apply vertical launch force to local player if sitting on the launching side
        const sideLaunched = ev.data.side as string;
        if (this.sittingOnSeesaw && this.seesawSide === sideLaunched) {
          // Trigger launch physics (overrides standard gravity)
          const moveSys = this.localPlayer.parent?.userData.moveSys;
          if (moveSys) {
            moveSys.velocity.y = 16.0; // massive launch push
            moveSys.isGrounded = false;
          }
          this.sittingOnSeesaw = false;
        }
        break;
      }
      case 'coop/crown_weave': {
        const weaver = ev.data.fromId === this.localInfo.id ? this.localPlayer : this.partner();
        const receiver = ev.data.fromId === this.localInfo.id ? this.partner() : this.localPlayer;
        if (weaver) this.addSpeechBubble(weaver, "Weaving flower crown... 🌸");
        if (receiver) {
          this.attachCrown(receiver);
        }
        break;
      }
    }
  }

  // --- RENDERING HELPERS & VFX ---

  private spawnPollenExplosion(target: THREE.Object3D): void {
    // Spawn green/yellow pollen particles wiggling around player
    const particles: THREE.Mesh[] = [];
    const mat = new THREE.MeshBasicMaterial({ color: 0xcdeb8b, transparent: true, opacity: 0.8 });
    const geo = new THREE.SphereGeometry(0.06, 4, 4);

    for (let i = 0; i < 15; i++) {
      const p = new THREE.Mesh(geo, mat);
      p.position.copy(target.position).add(new THREE.Vector3(
        (Math.random() - 0.5) * 0.8,
        0.5 + Math.random() * 1.2,
        (Math.random() - 0.5) * 0.8
      ));
      target.parent?.add(p);
      particles.push(p);
    }

    // Shrink and fade particles out
    let t = 0;
    const fade = () => {
      t += 0.05;
      particles.forEach((p) => {
        p.scale.setScalar(1 - t);
        p.position.y += 0.02;
      });
      if (t < 1.0) {
        requestAnimationFrame(fade);
      } else {
        particles.forEach((p) => target.parent?.remove(p));
      }
    };
    fade();
  }

  private sootCharacter(target: THREE.Object3D): void {
    // Soot character cheeks or belly (simple black material application)
    const snout = target.getObjectByName('snout') as THREE.Mesh;
    if (snout) {
      snout.material = new THREE.MeshToonMaterial({ color: 0x111111 });
    }
  }

  private attachCrown(target: THREE.Object3D): void {
    const head = target.getObjectByName('head_group');
    if (!head) return;

    // Build a circle of tiny pastel flowers on head
    const crown = new THREE.Group();
    crown.name = 'flower_crown';
    crown.position.set(0, 0.4, 0);

    const ringMat = new THREE.MeshToonMaterial({ color: PALETTE.grass });
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.24, 0.03, 6, 16), ringMat);
    ring.rotation.x = Math.PI / 2;
    crown.add(ring);

    // flowers
    const fMat = new THREE.MeshToonMaterial({ color: PALETTE.blossom });
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const flower = new THREE.Mesh(new THREE.SphereGeometry(0.045, 6, 6), fMat);
      flower.position.set(Math.cos(a) * 0.24, 0.02, Math.sin(a) * 0.24);
      crown.add(flower);
    }

    head.add(crown);
  }

  // --- LOGIC LOOP ---

  update(dt: number, game: Game): void {
    // 1. Update rowboat placement if players are sitting
    // (If local sits, boat steering scales speed relative to inputs)
    if (this.sittingInBoat && this.boatMesh) {
      // Boat movement logic: Alternate Spaces to move boat
      if (this.input.isPressed(' ')) {
        if (this.oarCooldown <= 0) {
          this.oarCooldown = 0.8;
          // Send oar stroke event
          this.conn.send({
            t: 'event',
            kind: 'coop/boat_stroke',
            data: { seatIdx: this.boatSeatIndex },
          });
        }
      }
    }
    if (this.oarCooldown > 0) this.oarCooldown -= dt;

    // 2. Roast Marshmallow Hold trigger
    if (this.sittingOnLog && this.isRoasting) {
      const isPressing = this.input.isPressed('e');
      if (isPressing) {
        this.roastProgress += dt * 0.8;
        this.updateRoastUi();
      }
    }

    // 3. Fishing updates (bite countdown)
    if (this.isFishing) {
      this.fishBiteTimer -= dt;
      if (this.fishBiteTimer <= 0 && !this.fishBiteActive) {
        this.fishBiteActive = true;
        this.addSpeechBubble(this.localPlayer, "Oh! A bite! 🎣 PRESS E TO REEL NOW!");
        // Visual splash (scale fishing line target)
        if (this.fishLine) this.fishLine.scale.setScalar(1.2);
      }
    }

    // 4. Update Duckling movements based on proximity herding
    this.updateDucklings(dt);

    // 5. Render pinned 3D Note panels
    this.updateNotePositions(game);

    // 6. Sleep vote logic: check if both players idle 10s
    this.updateSleepVote(dt);
  }

  private updateDucklings(dt: number): void {
    const nestPos = new THREE.Vector3(ZONES.duckNest.x, terrainHeight(ZONES.duckNest.x, ZONES.duckNest.z), ZONES.duckNest.z);
    
    this.ducklings.forEach((duck, idx) => {
      const vel = this.ducklingVels[idx];
      const pos = duck.position;
      const dLocal = pos.distanceTo(this.localPlayer.position);
      const activePartner = this.partner();
      const dPartner = activePartner ? pos.distanceTo(activePartner.position) : Infinity;

      const steer = new THREE.Vector3();
      const herdDist = 4.0;

      // Waddles away from local player
      if (dLocal < herdDist) {
        const fromLocal = pos.clone().sub(this.localPlayer.position).setY(0).normalize();
        steer.addScaledVector(fromLocal, 1.2 / dLocal);
      }

      // Waddles away from partner player
      if (activePartner && dPartner < herdDist) {
        const fromPartner = pos.clone().sub(activePartner.position).setY(0).normalize();
        steer.addScaledVector(fromPartner, 1.2 / dPartner);
      }

      // If flanked (approached from opposite directions), steer directly to nest!
      if (dLocal < herdDist && dPartner < herdDist) {
        const toNest = nestPos.clone().sub(pos).setY(0).normalize();
        steer.addScaledVector(toNest, 2.5); // high steering pull to nest
      }

      // Apply steering physics
      vel.lerp(steer, dt * 4.0);
      
      // Update position
      pos.x += vel.x * dt;
      pos.z += vel.z * dt;
      pos.y = terrainHeight(pos.x, pos.z);

      // Rotate to face velocity
      if (vel.lengthSq() > 0.001) {
        duck.rotation.y = Math.atan2(vel.x, vel.z);
        // procedural waddles
        const body = duck.getObjectByName('body');
        if (body) {
          body.rotation.z = Math.sin(performance.now() * 0.015) * 0.15;
          body.position.y = 0.15 + Math.abs(Math.sin(performance.now() * 0.015)) * 0.04;
        }
      }
    });
  }

  private updateNotePositions(game: Game): void {
    const tempV = new THREE.Vector3();
    for (const note of this.noteBubbles) {
      const obj = (note as any).target3D as THREE.Object3D;
      obj.getWorldPosition(tempV);
      tempV.project(game.camera);

      const behindCamera = tempV.z > 1.0;
      if (behindCamera) {
        note.style.display = 'none';
      } else {
        note.style.display = 'block';
        const x = (tempV.x * 0.5 + 0.5) * window.innerWidth;
        const y = (-tempV.y * 0.5 + 0.5) * window.innerHeight;
        note.style.left = `${x}px`;
        note.style.top = `${y}px`;
      }
    }
  }

  private updateSleepVote(dt: number): void {
    const localVel = this.localPlayer.parent?.userData.moveSys?.velocity as THREE.Vector3;
    const isLocalIdle = !localVel || localVel.lengthSq() < 0.1;

    // Check if both idle
    const activePartner = this.partner();
    const campfirePos = new THREE.Vector3(ZONES.campfire.x, this.localPlayer.position.y, ZONES.campfire.z);
    if (isLocalIdle && activePartner && this.localPlayer.position.distanceTo(campfirePos) < 6.0) {
      this.idleTime += dt;
      if (this.idleTime >= 10.0) {
        this.idleTime = 0;
        this.addSpeechBubble(this.localPlayer, "Dozing off... Fast-forwarding night Zzz... 😴");
        this.conn.send({ t: 'event', kind: 'coop/sleep_vote', data: { fromId: this.localInfo.id } });
      }
    } else {
      this.idleTime = 0;
    }
  }

  // --- AUX UI & ELEMENT LIFETIMES ---

  private showRoastUi(): void {
    const root = document.getElementById('ui-root');
    if (!root) return;

    this.roastUi = document.createElement('div');
    this.roastUi.className = 'roast-status-card';
    this.roastUi.innerHTML = `
      <div class="roast-status-label">Hold E to Roast Marshmallow</div>
      <div class="roast-progress-bar"><div class="roast-progress-fill" style="width: 0%;"></div></div>
      <div class="roast-quality">Raw</div>
    `;
    root.appendChild(this.roastUi);
    this.isRoasting = true;
    this.roastProgress = 0;
  }

  private updateRoastUi(): void {
    if (!this.roastUi) return;

    const fill = this.roastUi.querySelector('.roast-progress-fill') as HTMLDivElement;
    const label = this.roastUi.querySelector('.roast-quality') as HTMLDivElement;

    // 0..4 limit (2 = golden, 3 = burnt)
    const pct = Math.min(100, (this.roastProgress / 3.0) * 100);
    fill.style.width = `${pct}%`;

    if (this.roastProgress < 1.2) {
      label.textContent = 'Raw';
      label.style.color = '#ccc';
    } else if (this.roastProgress >= 1.2 && this.roastProgress < 2.2) {
      label.textContent = 'Golden-Brown! RELEASE E NOW!';
      label.style.color = PALETTE.accent;
      // change marshmallow mesh color to brown
      if (this.marshmallowMesh) {
        (this.marshmallowMesh.material as THREE.MeshToonMaterial).color.setHex(0xd49b6b);
      }
    } else if (this.roastProgress >= 2.2) {
      label.textContent = 'Burnt! 🔥';
      label.style.color = '#111';
      // change marshmallow mesh color to black
      if (this.marshmallowMesh) {
        (this.marshmallowMesh.material as THREE.MeshToonMaterial).color.setHex(0x111111);
      }
      
      // Auto-trigger soot failure
      this.isRoasting = false;
      this.conn.send({
        t: 'event',
        kind: 'coop/marshmallow_burn',
        data: { fromId: this.localInfo.id },
      });
      this.hideRoastUi();
    }
  }

  private hideRoastUi(): void {
    if (this.roastUi) {
      this.roastUi.remove();
      this.roastUi = null;
    }
  }

  private addMarshmallow(): void {
    // Add a stick and marshmallow in localPlayer arm
    const arm = this.localPlayer.getObjectByName('right_arm');
    if (!arm) return;

    this.removeMarshmallow();

    const m = new THREE.Group();
    m.name = 'marshmallow_prop';

    const stickMat = new THREE.MeshToonMaterial({ color: PALETTE.woodDark });
    const mMat = new THREE.MeshToonMaterial({ color: 0xffffff });

    const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 1.2, 5), stickMat);
    stick.rotation.x = Math.PI / 2;
    stick.position.set(0, -0.6, 0.4);
    m.add(stick);

    const marshmallow = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.12, 6), mMat);
    marshmallow.position.set(0, -0.6, 1.0);
    marshmallow.rotation.x = Math.PI / 2;
    m.add(marshmallow);
    this.marshmallowMesh = marshmallow;

    arm.add(m);
  }

  private removeMarshmallow(): void {
    const arm = this.localPlayer.getObjectByName('right_arm');
    if (!arm) return;
    const prop = arm.getObjectByName('marshmallow_prop');
    if (prop) arm.remove(prop);
    this.marshmallowMesh = null;
  }

  private createFishingLine(game: Game): void {
    this.removeFishingLine(game);
    // Draw a line from player hand to fishing spot
    const points = [
      new THREE.Vector3().copy(this.localPlayer.position).add(new THREE.Vector3(0, 0.6, 0.2)),
      new THREE.Vector3(ZONES.fishingSpot.x, WATER_LEVEL + 0.1, ZONES.fishingSpot.z),
    ];
    const geo = new THREE.BufferGeometry().setFromPoints(points);
    const mat = new THREE.LineBasicMaterial({ color: 0xffffff });
    this.fishLine = new THREE.Line(geo, mat);
    this.fishLine.name = 'fishing_line';
    game.scene.add(this.fishLine);
  }

  private removeFishingLine(game: Game): void {
    if (this.fishLine) {
      game.scene.remove(this.fishLine);
      this.fishLine.geometry.dispose();
      this.fishLine = null;
    }
  }

  private addSpeechBubble(target: THREE.Object3D, text: string): void {
    const root = document.getElementById('ui-root');
    if (!root) return;

    const el = document.createElement('div');
    el.className = 'speech-bubble';
    el.textContent = text;
    root.appendChild(el);

    (this.localPlayer.parent as any).userData.emoteSys?.addSpeechBubble?.(target, text);
    
    // Fallback if not hooked into emoteSys yet
    setTimeout(() => el.remove(), 4000);
  }

  destroy(game: Game): void {
    this.hideRoastUi();
    this.removeMarshmallow();
    this.removeFishingLine(game);
    this.ducklings.forEach((d) => game.scene.remove(d));
    this.ducklings = [];
    this.noteBubbles.forEach((n) => n.remove());
    this.noteBubbles = [];
  }
}
