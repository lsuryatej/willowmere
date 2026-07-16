import * as THREE from 'three';
import type { Game, GameSystem } from '../game/Game';
import type { InputSystem } from './input';
import type { Connection } from '../net/connection';
import type { PlayerInfo } from '../../shared/protocol';
import { PALETTE } from '../../shared/constants';

interface Bubble {
  el: HTMLDivElement;
  target: THREE.Object3D;
  text: string;
  age: number;
}

const EMOTES = [
  { id: 'wave', label: 'Wave 👋' },
  { id: 'dance', label: 'Dance 💃' },
  { id: 'sit', label: 'Sit 🧘' },
  { id: 'cheer', label: 'Cheer 🎉' },
  { id: 'sleep', label: 'Sleep 😴' },
  { id: 'shrug', label: 'Shrug 🤷' },
  { id: 'heart', label: 'Heart 💖' },
  { id: 'cry', label: 'Cry 😢' },
];

const PAIRED_EMOTES = [
  { id: 'hug', label: 'Hug 🤗', dist: 1.1, duration: 2.2 },
  { id: 'highfive', label: 'High-Five ✋', dist: 1.2, duration: 1.5 },
  { id: 'holdhands', label: 'Hold Hands 🤝', dist: 1.0, duration: 99999 },
  { id: 'piggyback', label: 'Piggyback 🐎', dist: 0.8, duration: 99999 },
  { id: 'headpat', label: 'Head Pat 🫳', dist: 1.0, duration: 2.0 },
  { id: 'shareumbrella', label: 'Umbrella ☂️', dist: 1.1, duration: 99999 },
  { id: 'sittogether', label: 'Sit Together 🪑', dist: 1.0, duration: 99999 },
];

export class EmoteSystem implements GameSystem {
  private localPlayer: THREE.Group;
  private partner: () => THREE.Group | null; // lazy getter
  private input: InputSystem;
  private conn: Connection;
  private currentRoomCode: string;
  private localInfo: PlayerInfo;
  private partnerInfo: () => PlayerInfo | null;

  // Active emote state
  activeEmoteId: string | null = null;
  activeEmoteTime = 0;
  private emoteDuration = 0;

  // Synced paired emote states
  private pendingRequest: { kind: string; fromId: string } | null = null;
  private activePaired: { kind: string; peerId: string; role: 'initiator' | 'receiver'; elapsed: number } | null = null;

  // speech bubbles
  private bubbles: Bubble[] = [];
  private chatInputOpen = false;

  // DOM elements
  private wheelContainer: HTMLDivElement | null = null;
  private promptContainer: HTMLDivElement | null = null;
  private pairedMenuContainer: HTMLDivElement | null = null;

  constructor(
    localPlayer: THREE.Group,
    partnerGetter: () => THREE.Group | null,
    input: InputSystem,
    conn: Connection,
    roomCode: string,
    localInfo: PlayerInfo,
    partnerInfoGetter: () => PlayerInfo | null,
  ) {
    this.localPlayer = localPlayer;
    this.partner = partnerGetter;
    this.input = input;
    this.conn = conn;
    this.currentRoomCode = roomCode;
    this.localInfo = localInfo;
    this.partnerInfo = partnerInfoGetter;

    this.input.onTrigger('q', () => this.toggleEmoteWheel());
    this.input.onTrigger('e', () => this.handleActionKey());
    
    // Quick keys 1-4
    this.input.onTrigger('1', () => this.triggerSoloEmote('wave'));
    this.input.onTrigger('2', () => this.triggerSoloEmote('dance'));
    this.input.onTrigger('3', () => this.triggerSoloEmote('cheer'));
    this.input.onTrigger('4', () => this.triggerSoloEmote('heart'));

    // Chat Trigger
    this.input.onTrigger('enter', () => this.toggleChatInput());

    // Listen to network events
    this.conn.onMessage(this.onServerMessage);
  }

  private onServerMessage = (msg: any): void => {
    if (msg.t === 'event') {
      const { ev } = msg;
      if (ev.kind === 'emote/request') {
        const fromId = ev.from;
        const targetId = ev.data.targetId as string;
        const kind = ev.data.kind as string;

        if (targetId === this.localInfo.id) {
          this.pendingRequest = { kind, fromId };
          this.showPairedPrompt();
        }
      } else if (ev.kind === 'emote/accept') {
        const fromId = ev.from; // receiver
        const initiatorId = ev.data.initiatorId as string;
        const kind = ev.data.kind as string;

        if (initiatorId === this.localInfo.id) {
          this.startPairedEmote(kind, fromId, 'initiator');
        } else if (fromId === this.localInfo.id) {
          this.startPairedEmote(kind, initiatorId, 'receiver');
        }
      } else if (ev.kind === 'emote/cancel') {
        this.stopPairedEmote();
      }
    } else if (msg.t === 'chat') {
      const targetMesh = msg.from === this.localInfo.id ? this.localPlayer : this.partner();
      if (targetMesh) {
        this.addSpeechBubble(targetMesh, msg.text);
      }
    }
  };

  private triggerSoloEmote(id: string): void {
    if (this.activePaired) this.cancelPairedEmote();

    this.activeEmoteId = id;
    this.activeEmoteTime = 0;
    this.emoteDuration = id === 'sleep' || id === 'sit' ? 999999 : 2.0; // loops or finishes
    this.toggleEmoteWheel(false);
  }

  private handleActionKey(): void {
    const activePartner = this.partner();
    const pInfo = this.partnerInfo();

    // 1. Accept pending paired emote if exists
    if (this.pendingRequest) {
      this.conn.send({
        t: 'event',
        kind: 'emote/accept',
        data: { initiatorId: this.pendingRequest.fromId, kind: this.pendingRequest.kind },
      });
      this.pendingRequest = null;
      this.clearPairedPrompt();
      return;
    }

    // 2. Otherwise, check proximity to show paired emotes selection
    if (activePartner && pInfo) {
      const dist = this.localPlayer.position.distanceTo(activePartner.position);
      if (dist <= 2.5) {
        this.showPairedEmotesMenu();
        return;
      }
    }
  }

  private requestPairedEmote(kind: string): void {
    const pInfo = this.partnerInfo();
    if (!pInfo) return;

    this.conn.send({
      t: 'event',
      kind: 'emote/request',
      data: { targetId: pInfo.id, kind },
    });
    this.clearPairedMenu();
  }

  private startPairedEmote(kind: string, peerId: string, role: 'initiator' | 'receiver'): void {
    this.activePaired = { kind, peerId, role, elapsed: 0 };
    this.activeEmoteId = `paired_${kind}`;
    
    // Warp initiator to partner
    const activePartner = this.partner();
    if (activePartner && role === 'initiator') {
      const config = PAIRED_EMOTES.find((p) => p.id === kind);
      const targetDist = config ? config.dist : 1.0;

      // Position initiator in front of the partner
      const forward = new THREE.Vector3(0, 0, 1).applyAxisAngle(new THREE.Vector3(0, 1, 0), activePartner.rotation.y);
      const newPos = activePartner.position.clone().addScaledVector(forward, targetDist);
      
      this.localPlayer.position.copy(newPos);
      this.localPlayer.rotation.y = activePartner.rotation.y + Math.PI; // face partner
    }
  }

  private cancelPairedEmote(): void {
    if (!this.activePaired) return;
    this.conn.send({
      t: 'event',
      kind: 'emote/cancel',
      data: { peerId: this.activePaired.peerId },
    });
    this.stopPairedEmote();
  }

  private stopPairedEmote(): void {
    this.activePaired = null;
    if (this.activeEmoteId?.startsWith('paired_')) {
      this.activeEmoteId = null;
    }
  }

  private toggleEmoteWheel(show?: boolean): void {
    const root = document.getElementById('ui-root');
    if (!root) return;

    const visible = show !== undefined ? show : !this.wheelContainer;

    if (this.wheelContainer) {
      this.wheelContainer.remove();
      this.wheelContainer = null;
    }

    if (visible) {
      this.wheelContainer = document.createElement('div');
      this.wheelContainer.className = 'emote-wheel-overlay';
      this.wheelContainer.addEventListener('click', () => this.toggleEmoteWheel(false));

      const card = document.createElement('div');
      card.className = 'emote-wheel-card';
      card.addEventListener('click', (e) => e.stopPropagation());
      this.wheelContainer.appendChild(card);

      const title = document.createElement('h3');
      title.className = 'emote-wheel-title';
      title.textContent = 'Choose an Emote';
      card.appendChild(title);

      const grid = document.createElement('div');
      grid.className = 'emote-wheel-grid';
      card.appendChild(grid);

      for (const emote of EMOTES) {
        const btn = document.createElement('button');
        btn.className = 'emote-wheel-btn';
        btn.textContent = emote.label;
        btn.addEventListener('click', () => this.triggerSoloEmote(emote.id));
        grid.appendChild(btn);
      }

      root.appendChild(this.wheelContainer);
    }
  }

  private showPairedEmotesMenu(): void {
    const root = document.getElementById('ui-root');
    if (!root) return;

    this.clearPairedMenu();

    this.pairedMenuContainer = document.createElement('div');
    this.pairedMenuContainer.className = 'paired-menu-overlay';
    this.pairedMenuContainer.addEventListener('click', () => this.clearPairedMenu());

    const card = document.createElement('div');
    card.className = 'paired-menu-card';
    card.addEventListener('click', (e) => e.stopPropagation());
    this.pairedMenuContainer.appendChild(card);

    const title = document.createElement('h3');
    title.textContent = 'Cooperative Emotes';
    card.appendChild(title);

    const list = document.createElement('div');
    list.className = 'paired-menu-list';
    card.appendChild(list);

    for (const emote of PAIRED_EMOTES) {
      const btn = document.createElement('button');
      btn.className = 'paired-menu-btn';
      btn.textContent = emote.label;
      btn.addEventListener('click', () => this.requestPairedEmote(emote.id));
      list.appendChild(btn);
    }

    root.appendChild(this.pairedMenuContainer);
  }

  private clearPairedMenu(): void {
    if (this.pairedMenuContainer) {
      this.pairedMenuContainer.remove();
      this.pairedMenuContainer = null;
    }
  }

  private showPairedPrompt(): void {
    const root = document.getElementById('ui-root');
    if (!root || !this.pendingRequest) return;

    this.clearPairedPrompt();

    const pInfo = this.partnerInfo();
    const name = pInfo?.name ?? 'Your friend';
    const config = PAIRED_EMOTES.find((p) => p.id === this.pendingRequest?.kind);
    const label = config ? config.label : this.pendingRequest.kind;

    this.promptContainer = document.createElement('div');
    this.promptContainer.className = 'paired-prompt-banner';
    this.promptContainer.textContent = `${name} wants to do a ${label}! Press E to accept.`;

    root.appendChild(this.promptContainer);

    // Auto-timeout after 4.5s
    setTimeout(() => {
      this.clearPairedPrompt();
      this.pendingRequest = null;
    }, 4500);
  }

  private clearPairedPrompt(): void {
    if (this.promptContainer) {
      this.promptContainer.remove();
      this.promptContainer = null;
    }
  }

  private toggleChatInput(): void {
    const root = document.getElementById('ui-root');
    if (!root) return;

    if (this.chatInputOpen) {
      const input = document.getElementById('chat-input-box') as HTMLInputElement;
      if (input) {
        const text = input.value.trim();
        if (text) {
          this.conn.send({ t: 'chat', text });
        }
        input.blur();
      }
      this.closeChatInput();
    } else {
      this.chatInputOpen = true;
      const wrap = document.createElement('div');
      wrap.id = 'chat-input-wrapper';
      wrap.className = 'chat-input-wrapper';

      const input = document.createElement('input');
      input.id = 'chat-input-box';
      input.className = 'chat-input-box';
      input.maxLength = 120;
      input.placeholder = 'Type a message...';

      wrap.appendChild(input);
      root.appendChild(wrap);
      input.focus();
    }
  }

  private closeChatInput(): void {
    const wrap = document.getElementById('chat-input-wrapper');
    if (wrap) wrap.remove();
    this.chatInputOpen = false;
  }

  private addSpeechBubble(target: THREE.Object3D, text: string): void {
    const root = document.getElementById('ui-root');
    if (!root) return;

    // Remove existing bubble on this target if any
    const oldIdx = this.bubbles.findIndex((b) => b.target === target);
    if (oldIdx !== -1) {
      this.bubbles[oldIdx].el.remove();
      this.bubbles.splice(oldIdx, 1);
    }

    const el = document.createElement('div');
    el.className = 'speech-bubble';
    el.textContent = text;
    root.appendChild(el);

    this.bubbles.push({ el, target, text, age: 0 });
  }

  update(dt: number, game: Game): void {
    // 1. Process active solo emote lifetimes
    if (this.activeEmoteId && !this.activePaired) {
      this.activeEmoteTime += dt;
      if (this.activeEmoteTime >= this.emoteDuration) {
        this.activeEmoteId = null;
      }
    }

    // 2. Process active cooperative emote lifetimes
    if (this.activePaired) {
      this.activePaired.elapsed += dt;
      const config = PAIRED_EMOTES.find((p) => p.id === this.activePaired?.kind);
      const limit = config ? config.duration : 2.0;

      // Cancel if players walk away
      const activePartner = this.partner();
      if (activePartner) {
        const d = this.localPlayer.position.distanceTo(activePartner.position);
        if (d > 2.0 && config && config.id !== 'holdhands' && config.id !== 'piggyback') {
          this.cancelPairedEmote();
        }
      }

      if (this.activePaired.elapsed >= limit) {
        this.stopPairedEmote();
      }
    }

    // 3. Project and update Speech Bubble positions in screen coordinates
    const tempV = new THREE.Vector3();
    const uiRoot = document.getElementById('ui-root');
    if (!uiRoot) return;

    for (let i = this.bubbles.length - 1; i >= 0; i--) {
      const b = this.bubbles[i];
      b.age += dt;

      if (b.age >= 4.0) {
        b.el.remove();
        this.bubbles.splice(i, 1);
        continue;
      }

      b.target.getWorldPosition(tempV);
      tempV.y += 1.8; // place bubble above head
      tempV.project(game.camera);

      const behindCamera = tempV.z > 1.0;
      if (behindCamera) {
        b.el.style.display = 'none';
      } else {
        b.el.style.display = 'block';
        const x = (tempV.x * 0.5 + 0.5) * window.innerWidth;
        const y = (-tempV.y * 0.5 + 0.5) * window.innerHeight;
        
        b.el.style.left = `${x}px`;
        b.el.style.top = `${y}px`;
      }
    }

    // 4. Drive procedural skeletal wiggles based on emotes
    this.driveEmoteAnimations(dt);
  }

  private driveEmoteAnimations(dt: number): void {
    const leftArm = this.localPlayer.getObjectByName('left_arm');
    const rightArm = this.localPlayer.getObjectByName('right_arm');
    const leftLeg = this.localPlayer.getObjectByName('left_leg');
    const rightLeg = this.localPlayer.getObjectByName('right_leg');
    const headGroup = this.localPlayer.getObjectByName('head_group');
    const bodyGroup = this.localPlayer.getObjectByName('body_group');

    if (!this.activeEmoteId) return;

    const time = this.activeEmoteTime + (this.activePaired?.elapsed ?? 0);

    switch (this.activeEmoteId) {
      case 'wave': {
        if (rightArm) {
          rightArm.rotation.z = -1.6; // lift arm
          rightArm.rotation.x = Math.sin(time * 16) * 0.35; // wave back/forth
        }
        break;
      }
      case 'dance': {
        if (bodyGroup) {
          bodyGroup.rotation.z = Math.sin(time * 10) * 0.22; // sway side to side
          bodyGroup.position.y = Math.abs(Math.sin(time * 10)) * 0.15; // bounce
        }
        break;
      }
      case 'cheer': {
        if (leftArm && rightArm) {
          leftArm.rotation.z = 1.8;
          rightArm.rotation.z = -1.8;
          leftArm.rotation.x = Math.sin(time * 12) * 0.2;
          rightArm.rotation.x = -Math.sin(time * 12) * 0.2;
        }
        if (bodyGroup) {
          bodyGroup.position.y = Math.abs(Math.sin(time * 8)) * 0.3; // high jump wiggles
        }
        break;
      }
      case 'heart': {
        // heart hands above head
        if (leftArm && rightArm) {
          leftArm.rotation.z = 1.3;
          leftArm.rotation.x = 0.5;
          rightArm.rotation.z = -1.3;
          rightArm.rotation.x = 0.5;
        }
        if (headGroup) {
          headGroup.rotation.y = Math.sin(time * 4) * 0.08;
        }
        break;
      }
      case 'shrug': {
        if (leftArm && rightArm) {
          leftArm.rotation.z = 0.5;
          rightArm.rotation.z = -0.5;
        }
        if (headGroup) {
          headGroup.rotation.x = 0.15;
          headGroup.rotation.y = Math.sin(time * 2) * 0.05;
        }
        break;
      }
      case 'cry': {
        if (headGroup) {
          headGroup.rotation.x = 0.25; // look down
        }
        if (leftArm && rightArm) {
          leftArm.rotation.z = 0.8;
          leftArm.rotation.x = 0.6 + Math.sin(time * 12) * 0.1; // hands covering face
          rightArm.rotation.z = -0.8;
          rightArm.rotation.x = 0.6 + Math.sin(time * 12) * 0.1;
        }
        break;
      }
      case 'sit': {
        // sit down on ground
        if (bodyGroup) bodyGroup.position.y = -0.22;
        if (leftLeg) { leftLeg.rotation.x = -Math.PI / 2; leftLeg.rotation.y = -0.25; }
        if (rightLeg) { rightLeg.rotation.x = -Math.PI / 2; rightLeg.rotation.y = 0.25; }
        break;
      }
      case 'sleep': {
        // lay down
        if (bodyGroup) {
          bodyGroup.rotation.z = Math.PI / 2;
          bodyGroup.position.y = -0.45;
        }
        break;
      }
      // Synced cooperative animations
      case 'paired_hug': {
        // reach out both arms
        if (leftArm && rightArm) {
          leftArm.rotation.z = 0.4;
          leftArm.rotation.x = 0.5;
          rightArm.rotation.z = -0.4;
          rightArm.rotation.x = 0.5;
        }
        // slight forward bow
        if (bodyGroup) {
          bodyGroup.rotation.x = 0.08;
        }
        break;
      }
      case 'paired_highfive': {
        // lift arm to high-five
        if (this.activePaired?.role === 'initiator') {
          if (rightArm) {
            rightArm.rotation.z = -1.4;
            rightArm.rotation.x = 0.4;
          }
        } else {
          if (leftArm) {
            leftArm.rotation.z = 1.4;
            leftArm.rotation.x = 0.4;
          }
        }
        break;
      }
      case 'paired_holdhands': {
        // hold hands
        if (this.activePaired?.role === 'initiator') {
          if (rightArm) {
            rightArm.rotation.z = -0.3;
            rightArm.rotation.x = 0.15;
          }
        } else {
          if (leftArm) {
            leftArm.rotation.z = 0.3;
            leftArm.rotation.x = 0.15;
          }
        }
        break;
      }
      case 'paired_piggyback': {
        if (this.activePaired?.role === 'initiator') {
          // carrier: lean forward, arms back holding legs
          if (bodyGroup) bodyGroup.rotation.x = 0.2;
          if (leftArm && rightArm) {
            leftArm.rotation.x = -0.5;
            rightArm.rotation.x = -0.5;
          }
        } else {
          // rider: sit elevated, wave
          if (bodyGroup) {
            bodyGroup.position.y = 0.9; // raise mesh
            bodyGroup.position.z = -0.2;
          }
          if (rightArm) {
            rightArm.rotation.z = -1.5;
            rightArm.rotation.x = Math.sin(time * 10) * 0.25;
          }
        }
        break;
      }
      case 'paired_headpat': {
        if (this.activePaired?.role === 'initiator') {
          // extend arm out and bob it up/down
          if (rightArm) {
            rightArm.rotation.z = -1.1;
            rightArm.rotation.x = 0.3 + Math.sin(time * 12) * 0.15;
          }
        } else {
          // sit / look happy
          if (headGroup) {
            headGroup.rotation.x = 0.1;
          }
        }
        break;
      }
      case 'paired_shareumbrella': {
        // hold arm up
        if (rightArm) {
          rightArm.rotation.z = -1.6;
          rightArm.rotation.x = 0.2;
        }
        break;
      }
      case 'paired_sittogether': {
        // both sit
        if (bodyGroup) bodyGroup.position.y = -0.22;
        if (leftLeg) { leftLeg.rotation.x = -Math.PI / 2; leftLeg.rotation.y = -0.25; }
        if (rightLeg) { rightLeg.rotation.x = -Math.PI / 2; rightLeg.rotation.y = 0.25; }
        break;
      }
    }
  }

  destroy(): void {
    this.toggleEmoteWheel(false);
    this.clearPairedMenu();
    this.clearPairedPrompt();
    this.closeChatInput();
    for (const b of this.bubbles) b.el.remove();
    this.bubbles = [];
  }
}
