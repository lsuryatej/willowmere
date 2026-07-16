import * as THREE from 'three';
import type { Game, GameSystem } from '../game/Game';

export class CameraSystem implements GameSystem {
  target: THREE.Object3D | null = null;

  // Spherical orbit parameters
  private radius = 8;
  private theta = 0; // horizontal angle (yaw)
  private phi = Math.PI / 3; // vertical angle (pitch) - polar angle from Y axis

  private targetRadius = 8;
  private targetTheta = 0;
  private targetPhi = Math.PI / 3.2;

  private readonly minRadius = 3;
  private readonly maxRadius = 10;
  // phi = 0 is straight down from above; phi = PI/2 is horizontal
  private readonly minPhi = 0.3; 
  private readonly maxPhi = Math.PI / 2 - 0.1;

  private isDragging = false;

  constructor() {
    window.addEventListener('mousedown', this.onMouseDown);
    window.addEventListener('mousemove', this.onMouseMove);
    window.addEventListener('mouseup', this.onMouseUp);
    window.addEventListener('wheel', this.onWheel, { passive: false });
    window.addEventListener('contextmenu', this.onContextMenu);
  }

  private onMouseDown = (e: MouseEvent): void => {
    // Only drag with Right Click (button 2) as configured
    if (e.button === 2) {
      this.isDragging = true;
    }
  };

  private onMouseUp = (e: MouseEvent): void => {
    if (e.button === 2) {
      this.isDragging = false;
    }
  };

  private onMouseMove = (e: MouseEvent): void => {
    if (this.isDragging) {
      // Sensitivity factor
      const sens = 0.0055;
      this.targetTheta -= e.movementX * sens;
      this.targetPhi = Math.max(this.minPhi, Math.min(this.maxPhi, this.targetPhi + e.movementY * sens));
    }
  };

  private onWheel = (e: WheelEvent): void => {
    // Prevent browser zooming
    e.preventDefault();
    const zoomSens = 0.005;
    this.targetRadius = Math.max(this.minRadius, Math.min(this.maxRadius, this.targetRadius + e.deltaY * zoomSens));
  };

  private onContextMenu = (e: MouseEvent): void => {
    // Prevent standard context menu on right click so dragging works cleanly
    e.preventDefault();
  };

  update(dt: number, game: Game): void {
    if (!this.target) return;

    const lerpFactor = Math.min(dt * 7.5, 1);
    this.radius = THREE.MathUtils.lerp(this.radius, this.targetRadius, lerpFactor);
    this.theta = THREE.MathUtils.lerp(this.theta, this.targetTheta, lerpFactor);
    this.phi = THREE.MathUtils.lerp(this.phi, this.targetPhi, lerpFactor);

    // Compute relative camera position from spherical coordinates
    // Y is up
    const x = this.radius * Math.sin(this.phi) * Math.sin(this.theta);
    const y = this.radius * Math.cos(this.phi);
    const z = this.radius * Math.sin(this.phi) * Math.cos(this.theta);

    const targetPos = this.target.position;
    const lookOffset = new THREE.Vector3(0, 0.9, 0); // look at player chest/head
    const desiredPos = targetPos.clone().add(lookOffset).add(new THREE.Vector3(x, y, z));

    // Smooth follow
    game.camera.position.lerp(desiredPos, lerpFactor);

    // Focus on target
    game.camera.lookAt(targetPos.clone().add(lookOffset));
  }

  // Get current horizontal angle (yaw) - useful for orienting movement input relative to camera!
  getYaw(): number {
    return this.theta;
  }

  destroy(): void {
    window.removeEventListener('mousedown', this.onMouseDown);
    window.removeEventListener('mousemove', this.onMouseMove);
    window.removeEventListener('mouseup', this.onMouseUp);
    window.removeEventListener('wheel', this.onWheel);
    window.removeEventListener('contextmenu', this.onContextMenu);
  }
}
