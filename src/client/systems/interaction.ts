import * as THREE from 'three';
import type { Game, GameSystem } from '../game/Game';
import type { InputSystem } from './input';

export interface InteractableData {
  interactable: boolean;
  promptText: string;
  radius?: number;
  holdTime?: number; // in seconds, 0 for instant
  onInteract: () => void;
}

export class InteractionSystem implements GameSystem {
  private localPlayer: THREE.Group;
  private input: InputSystem;
  private interactables: THREE.Object3D[] = [];

  // Current state
  private closest: THREE.Object3D | null = null;
  private holdProgress = 0; // 0..1
  private fired = false;

  // DOM Overlay
  private promptEl: HTMLDivElement | null = null;

  constructor(localPlayer: THREE.Group, input: InputSystem) {
    this.localPlayer = localPlayer;
    this.input = input;
  }

  register(obj: THREE.Object3D): void {
    if (!this.interactables.includes(obj)) {
      this.interactables.push(obj);
    }
  }

  unregister(obj: THREE.Object3D): void {
    const idx = this.interactables.indexOf(obj);
    if (idx !== -1) {
      this.interactables.splice(idx, 1);
    }
    if (this.closest === obj) {
      this.resetHold();
      this.closest = null;
      this.hidePrompt();
    }
  }

  update(dt: number, game: Game): void {
    // 1. Scan for closest interactable in radius
    let newClosest: THREE.Object3D | null = null;
    let minDist = Infinity;
    const localPos = this.localPlayer.position;

    for (const obj of this.interactables) {
      const radius = obj.userData.radius || 2.0;
      const d = obj.position.distanceTo(localPos);
      if (d <= radius && d < minDist) {
        minDist = d;
        newClosest = obj;
      }
    }

    // Abort active hold if closest target changes
    if (newClosest !== this.closest) {
      this.resetHold();
      this.closest = newClosest;
    }

    if (!this.closest) {
      this.hidePrompt();
      return;
    }

    // 2. Handle interaction input (E)
    const holdTime = this.closest.userData.holdTime || 0;
    const isPressing = this.input.isPressed('e');

    if (holdTime > 0) {
      if (isPressing && !this.fired) {
        this.holdProgress = Math.min(1.0, this.holdProgress + dt / holdTime);
        if (this.holdProgress >= 1.0) {
          this.fired = true;
          this.closest.userData.onInteract();
        }
      } else {
        // Reset progress on release
        if (!isPressing) {
          this.resetHold();
        }
      }
    } else {
      // Instant action
      if (isPressing && !this.fired) {
        this.fired = true;
        this.closest.userData.onInteract();
      } else if (!isPressing) {
        this.fired = false;
      }
    }

    // 3. Render and project the Prompt DOM Element
    this.renderPrompt(game);
  }

  private resetHold(): void {
    this.holdProgress = 0;
    this.fired = false;
  }

  private renderPrompt(game: Game): void {
    if (!this.closest) return;
    const root = document.getElementById('ui-root');
    if (!root) return;

    if (!this.promptEl) {
      this.promptEl = document.createElement('div');
      this.promptEl.className = 'proximity-prompt';
      this.promptEl.innerHTML = `
        <div class="prompt-key">E</div>
        <div class="prompt-text"></div>
        <svg class="prompt-progress" viewBox="0 0 36 36" style="display: none;">
          <path class="circle-bg" d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831" />
          <path class="circle" stroke-dasharray="0, 100" d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831" />
        </svg>
      `;
      root.appendChild(this.promptEl);
    }

    const textEl = this.promptEl.querySelector('.prompt-text') as HTMLDivElement;
    textEl.textContent = this.closest.userData.promptText || 'Interact';

    const svgEl = this.promptEl.querySelector('.prompt-progress') as SVGSVGElement;
    const holdTime = this.closest.userData.holdTime || 0;

    if (holdTime > 0) {
      svgEl.style.display = 'block';
      const circle = svgEl.querySelector('.circle') as SVGPathElement;
      circle.setAttribute('stroke-dasharray', `${this.holdProgress * 100}, 100`);
    } else {
      svgEl.style.display = 'none';
    }

    // Screen projection
    const tempV = new THREE.Vector3();
    this.closest.getWorldPosition(tempV);
    
    // Add custom height offset if specified, else float slightly above center
    const heightOffset = this.closest.userData.promptHeight || 0.8;
    tempV.y += heightOffset;
    tempV.project(game.camera);

    const behindCamera = tempV.z > 1.0;
    if (behindCamera) {
      this.promptEl.style.display = 'none';
    } else {
      this.promptEl.style.display = 'flex';
      const x = (tempV.x * 0.5 + 0.5) * window.innerWidth;
      const y = (-tempV.y * 0.5 + 0.5) * window.innerHeight;
      this.promptEl.style.left = `${x}px`;
      this.promptEl.style.top = `${y}px`;
    }
  }

  private hidePrompt(): void {
    if (this.promptEl) {
      this.promptEl.remove();
      this.promptEl = null;
    }
  }

  destroy(): void {
    this.hidePrompt();
    this.interactables = [];
    this.closest = null;
  }
}
