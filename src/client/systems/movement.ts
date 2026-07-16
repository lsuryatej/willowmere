import * as THREE from 'three';
import type { Game, GameSystem } from '../game/Game';
import type { InputSystem } from './input';
import type { CameraSystem } from './camera';
import type { World } from '../world';
import { MOVE, PALETTE } from '../../shared/constants';

interface Puff {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  age: number;
}

export class MovementSystem implements GameSystem {
  private localPlayer: THREE.Group;
  private input: InputSystem;
  private cameraSys: CameraSystem;
  private world: World;

  readonly velocity = new THREE.Vector3();
  private isGrounded = true;
  private timeSinceLastGroundedMs = 0;

  // Squash/stretch scaling Y
  private scaleY = 1.0;
  private targetScaleY = 1.0;
  private landSquashTime = 0;

  // Animation clocks
  private animTime = 0;

  // Particles
  private puffs: Puff[] = [];
  private puffMat = new THREE.MeshBasicMaterial({ color: PALETTE.uiBg, transparent: true, opacity: 0.65 });
  private puffGeo = new THREE.BoxGeometry(0.15, 0.15, 0.15);

  constructor(localPlayer: THREE.Group, input: InputSystem, cameraSys: CameraSystem, world: World) {
    this.localPlayer = localPlayer;
    this.input = input;
    this.cameraSys = cameraSys;
    this.world = world;
  }

  update(dt: number, game: Game): void {
    const currentX = this.localPlayer.position.x;
    const currentZ = this.localPlayer.position.z;
    const groundY = this.world.getGroundHeight(currentX, currentZ);

    // 1. Ground detection & Y positioning
    const feetY = this.localPlayer.position.y - 0.85;
    const tolerance = 0.05;

    if (feetY <= groundY + tolerance && this.velocity.y <= 0) {
      if (!this.isGrounded) {
        this.isGrounded = true;
        this.timeSinceLastGroundedMs = 0;
        this.landSquashTime = 0.18; // squash for 180ms on land
        this.spawnLandingPuff(game.scene);
      }
      this.localPlayer.position.y = groundY + 0.85;
      this.velocity.y = 0;
    } else {
      this.isGrounded = false;
      this.timeSinceLastGroundedMs += dt * 1000;
      this.velocity.y += MOVE.gravity * dt;
    }

    // 2. Jump trigger with Coyote time (120ms window)
    if (this.input.isPressed(' ')) {
      const canJump = this.isGrounded || (this.timeSinceLastGroundedMs <= MOVE.coyoteMs);
      if (canJump && this.velocity.y <= 0.01) {
        this.velocity.y = MOVE.jumpVelocity;
        this.isGrounded = false;
        this.timeSinceLastGroundedMs = MOVE.coyoteMs + 10; // exhaust coyote time
        this.scaleY = 1.38; // initial stretch
      }
    }

    // 3. Horizontal input & movement translation
    let moveX = 0;
    let moveZ = 0;
    if (this.input.isPressed('w') || this.input.isPressed('arrowup')) moveZ -= 1;
    if (this.input.isPressed('s') || this.input.isPressed('arrowdown')) moveZ += 1;
    if (this.input.isPressed('a') || this.input.isPressed('arrowleft')) moveX -= 1;
    if (this.input.isPressed('d') || this.input.isPressed('arrowright')) moveX += 1;

    const inputDir = new THREE.Vector3(moveX, 0, moveZ);
    let moving = false;
    let targetSpeed = 0;
    const moveDir = new THREE.Vector3();

    if (inputDir.lengthSq() > 0) {
      inputDir.normalize();
      
      // Calculate relative to Camera Yaw Angle
      const theta = this.cameraSys.getYaw();
      const sin = Math.sin(theta);
      const cos = Math.cos(theta);
      moveDir.set(
        inputDir.x * cos + inputDir.z * sin,
        0,
        -inputDir.x * sin + inputDir.z * cos
      );
      moveDir.normalize();
      moving = true;

      // Speed configuration: frolic (+15%) vs normal
      const isFrolic = this.input.isPressed('shift');
      targetSpeed = MOVE.runSpeed * (isFrolic ? MOVE.frolicMultiplier : 1.0);
    }

    // 4. Horizontal velocity damping & acceleration
    const accel = moving ? MOVE.accel : MOVE.decel;
    const targetVelX = moveDir.x * targetSpeed;
    const targetVelZ = moveDir.z * targetSpeed;
    this.velocity.x = THREE.MathUtils.lerp(this.velocity.x, targetVelX, dt * accel);
    this.velocity.z = THREE.MathUtils.lerp(this.velocity.z, targetVelZ, dt * accel);

    // Apply translations
    this.localPlayer.position.x += this.velocity.x * dt;
    this.localPlayer.position.z += this.velocity.z * dt;
    if (!this.isGrounded) {
      this.localPlayer.position.y += this.velocity.y * dt;
    }

    // 5. Rotation facing & Body leans
    const speedSq = this.velocity.x * this.velocity.x + this.velocity.z * this.velocity.z;
    const bodyGroup = this.localPlayer.getObjectByName('body_group');

    if (speedSq > 0.01) {
      const targetAngle = Math.atan2(this.velocity.x, this.velocity.z);
      let diff = targetAngle - this.localPlayer.rotation.y;
      while (diff < -Math.PI) diff += Math.PI * 2;
      while (diff > Math.PI) diff -= Math.PI * 2;
      this.localPlayer.rotation.y += diff * dt * 14;

      const speed = Math.sqrt(speedSq);
      const maxSpeed = MOVE.runSpeed * MOVE.frolicMultiplier;
      const speedRatio = speed / maxSpeed;

      if (bodyGroup) {
        // Lean forward when running
        bodyGroup.rotation.x = speedRatio * 0.14;
        // Roll lean into turns
        bodyGroup.rotation.z = -diff * speedRatio * 0.18;
      }
    } else {
      if (bodyGroup) {
        bodyGroup.rotation.x = THREE.MathUtils.lerp(bodyGroup.rotation.x, 0, dt * 10);
        bodyGroup.rotation.z = THREE.MathUtils.lerp(bodyGroup.rotation.z, 0, dt * 10);
      }
    }

    // 6. Procedural animations & Squash/Stretch
    this.animTime += dt;
    const leftLeg = this.localPlayer.getObjectByName('left_leg');
    const rightLeg = this.localPlayer.getObjectByName('right_leg');
    const leftArm = this.localPlayer.getObjectByName('left_arm');
    const rightArm = this.localPlayer.getObjectByName('right_arm');
    const tail = this.localPlayer.getObjectByName('tail');
    const leftEar = this.localPlayer.getObjectByName('left_ear');
    const rightEar = this.localPlayer.getObjectByName('right_ear');

    const isMoving = speedSq > 0.1;
    const isFrolic = isMoving && this.input.isPressed('shift');

    if (!this.isGrounded) {
      // Jump pose
      if (leftLeg) leftLeg.rotation.x = -0.35;
      if (rightLeg) rightLeg.rotation.x = -0.35;
      if (leftArm) { leftArm.rotation.x = 0.5; leftArm.rotation.z = 0.45; }
      if (rightArm) { rightArm.rotation.x = 0.5; rightArm.rotation.z = -0.45; }

      // Stretch on rise, squash on fall
      this.targetScaleY = this.velocity.y > 0 ? 1.2 : 0.88;
    } else if (this.landSquashTime > 0) {
      this.landSquashTime -= dt;
      this.targetScaleY = 0.72; // heavy landing squash
    } else if (isMoving) {
      // Running / Frolicking gait
      const freq = isFrolic ? 15 : 10;
      const legSwing = Math.sin(this.animTime * freq) * 0.65;
      if (leftLeg) leftLeg.rotation.x = legSwing;
      if (rightLeg) rightLeg.rotation.x = -legSwing;
      if (leftArm) { leftArm.rotation.x = -legSwing * 0.7; leftArm.rotation.z = 0.2; }
      if (rightArm) { rightArm.rotation.x = legSwing * 0.7; rightArm.rotation.z = -0.2; }

      if (bodyGroup) {
        bodyGroup.position.y = Math.abs(Math.sin(this.animTime * freq)) * 0.1;
      }

      if (tail) {
        tail.rotation.z = Math.sin(this.animTime * freq) * 0.3;
        tail.rotation.x = -Math.PI / 4 + Math.cos(this.animTime * freq * 0.5) * 0.08;
      }

      if (leftEar) leftEar.rotation.z = 0.15 + Math.sin(this.animTime * freq * 1.5) * 0.1;
      if (rightEar) rightEar.rotation.z = -0.15 - Math.sin(this.animTime * freq * 1.5) * 0.1;

      // Small volume wobble
      this.targetScaleY = 1.0 - Math.abs(Math.sin(this.animTime * freq)) * 0.05;
    } else {
      // Idle Breathing
      if (bodyGroup) bodyGroup.position.y = 0;
      const breathe = Math.sin(this.animTime * 2.8) * 0.025;
      this.targetScaleY = 1.0 + breathe;

      if (leftLeg) leftLeg.rotation.x = 0;
      if (rightLeg) rightLeg.rotation.x = 0;
      if (leftArm) { leftArm.rotation.x = 0; leftArm.rotation.z = 0.15; }
      if (rightArm) { rightArm.rotation.x = 0; rightArm.rotation.z = -0.15; }

      if (tail) {
        tail.rotation.z = Math.sin(this.animTime * 1.2) * 0.08;
        tail.rotation.x = THREE.MathUtils.lerp(tail.rotation.x, 0, dt * 5);
      }

      // Intermittent ear twitches
      const leftTwitch = Math.sin(this.animTime * 0.4) * 0.02 + (Math.sin(this.animTime * 6.5) > 0.94 ? 0.22 : 0);
      const rightTwitch = -Math.sin(this.animTime * 0.4) * 0.02 - (Math.sin(this.animTime * 6.5) < -0.94 ? 0.22 : 0);
      if (leftEar) leftEar.rotation.z = 0.15 + leftTwitch;
      if (rightEar) rightEar.rotation.z = -0.15 + rightTwitch;
    }

    // Apply scale matrix to preserve volume
    this.scaleY = THREE.MathUtils.lerp(this.scaleY, this.targetScaleY, dt * 14);
    if (bodyGroup) {
      bodyGroup.scale.set(2 - this.scaleY, this.scaleY, 2 - this.scaleY);
    }

    // 7. Particle updates
    this.updatePuffs(dt, game.scene);
  }

  private spawnLandingPuff(scene: THREE.Scene): void {
    const px = this.localPlayer.position.x;
    const py = this.localPlayer.position.y - 0.85;
    const pz = this.localPlayer.position.z;

    const count = 6;
    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2;
      const mesh = new THREE.Mesh(this.puffGeo, this.puffMat);
      mesh.position.set(px, py + 0.08, pz);
      
      const speed = rngRange(0.8, 1.4);
      const vel = new THREE.Vector3(Math.cos(angle) * speed, rngRange(0.2, 0.6), Math.sin(angle) * speed);

      scene.add(mesh);
      this.puffs.push({ mesh, vel, age: 0 });
    }
  }

  private updatePuffs(dt: number, scene: THREE.Scene): void {
    const lifespan = 0.28; // 280ms
    for (let i = this.puffs.length - 1; i >= 0; i--) {
      const p = this.puffs[i];
      p.mesh.position.addScaledVector(p.vel, dt);
      p.age += dt;
      
      const t = p.age / lifespan;
      if (t >= 1.0) {
        scene.remove(p.mesh);
        this.puffs.splice(i, 1);
      } else {
        p.mesh.scale.setScalar((1 - t) * 1.1);
      }
    }
  }

  destroy(scene: THREE.Scene): void {
    for (const p of this.puffs) {
      scene.remove(p.mesh);
    }
    this.puffs = [];
  }
}

function rngRange(min: number, max: number): number {
  return min + Math.random() * (max - min);
}
