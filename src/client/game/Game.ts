import * as THREE from 'three';
import { PALETTE } from '../../shared/constants';

export interface GameSystem {
  update(dt: number, game: Game): void;
}

// Owns the render loop, scene graph, and system list. Systems are registered
// in main.ts; phases add functionality by pushing systems, not by editing this.
export class Game {
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly renderer: THREE.WebGLRenderer;
  readonly systems: GameSystem[] = [];
  private clock = new THREE.Clock();
  paused = false;

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.camera = new THREE.PerspectiveCamera(55, 1, 0.1, 600);
    this.camera.position.set(0, 6, 12);
    this.scene.background = new THREE.Color(PALETTE.skyDay);
    this.scene.fog = new THREE.Fog(PALETTE.skyDay, 60, 220);
    this.resize();
    window.addEventListener('resize', () => this.resize());
  }

  addSystem(s: GameSystem): void {
    this.systems.push(s);
  }

  start(): void {
    this.renderer.setAnimationLoop(() => {
      const dt = Math.min(this.clock.getDelta(), 0.1);
      if (!this.paused) {
        for (const s of this.systems) s.update(dt, this);
      }
      this.renderer.render(this.scene, this.camera);
    });
  }

  private resize(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }
}
