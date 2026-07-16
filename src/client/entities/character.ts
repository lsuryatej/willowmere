import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { CharacterConfig } from '../../shared/protocol';
import { PALETTE } from '../../shared/constants';

// Procedural Chibi Character Builder.
// Creates a compound mesh using Three.js primitives.
// Exposes named groups and pivot nodes so that movement.ts or emotes.ts
// can drive ears, tails, limbs, and squash/stretch bobs.

export function createCharacterMesh(config: CharacterConfig): THREE.Group {
  const root = new THREE.Group();
  root.name = 'character';

  // Common materials
  const bodyMat = new THREE.MeshToonMaterial({ color: config.bodyColor });
  const accentMat = new THREE.MeshToonMaterial({ color: config.accentColor });
  const eyeMat = new THREE.MeshToonMaterial({ color: 0x111111 });
  const noseMat = new THREE.MeshToonMaterial({ color: 0x332222 });
  const cheekMat = new THREE.MeshToonMaterial({ color: PALETTE.blossom, transparent: true, opacity: 0.8 });

  // 1. Rig/Anim groups: we nest them so they can be driven procedurally
  const bodyGroup = new THREE.Group();
  bodyGroup.name = 'body_group'; // used for squash & stretch scaling
  root.add(bodyGroup);

  // 2. Base Body: a cute stubby capsule
  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.35, 0.6, 8, 16), bodyMat);
  torso.position.y = 0.55;
  torso.castShadow = true;
  torso.receiveShadow = true;
  bodyGroup.add(torso);

  // Belly patch (accent color)
  const belly = new THREE.Mesh(new THREE.SphereGeometry(0.24, 16, 12), accentMat);
  belly.scale.set(1, 1.25, 0.45);
  belly.position.set(0, 0.5, 0.28);
  bodyGroup.add(belly);

  // 3. Head: slightly oversized sphere for chibi look
  const headGroup = new THREE.Group();
  headGroup.name = 'head_group';
  headGroup.position.set(0, 0.95, 0);
  bodyGroup.add(headGroup);

  const head = new THREE.Mesh(new THREE.SphereGeometry(0.38, 16, 16), bodyMat);
  head.castShadow = true;
  head.receiveShadow = true;
  headGroup.add(head);

  // Eyes
  const eyeGeo = new THREE.SphereGeometry(0.045, 8, 8);
  const leftEye = new THREE.Mesh(eyeGeo, eyeMat);
  leftEye.position.set(-0.16, 0.06, 0.32);
  leftEye.name = 'left_eye';
  headGroup.add(leftEye);

  const rightEye = new THREE.Mesh(eyeGeo, eyeMat);
  rightEye.position.set(0.16, 0.06, 0.32);
  rightEye.name = 'right_eye';
  headGroup.add(rightEye);

  // Cheeks (pink blush)
  const cheekGeo = new THREE.SphereGeometry(0.045, 8, 8);
  cheekGeo.scale(1, 0.5, 0.2);
  const leftCheek = new THREE.Mesh(cheekGeo, cheekMat);
  leftCheek.position.set(-0.22, -0.02, 0.31);
  headGroup.add(leftCheek);

  const rightCheek = new THREE.Mesh(cheekGeo, cheekMat);
  rightCheek.position.set(0.22, -0.02, 0.31);
  headGroup.add(rightCheek);

  // 4. Species specific features
  const leftEarPivot = new THREE.Group();
  leftEarPivot.name = 'left_ear';
  const rightEarPivot = new THREE.Group();
  rightEarPivot.name = 'right_ear';
  headGroup.add(leftEarPivot, rightEarPivot);

  const tailPivot = new THREE.Group();
  tailPivot.name = 'tail';
  tailPivot.position.set(0, 0.35, -0.32);
  bodyGroup.add(tailPivot);

  // Snout / Nose base
  let snout: THREE.Mesh | null = null;
  let nose: THREE.Mesh | null = null;

  switch (config.species) {
    case 'bear': {
      // Round ears
      leftEarPivot.position.set(-0.25, 0.28, 0);
      rightEarPivot.position.set(0.25, 0.28, 0);

      const earL = new THREE.Mesh(new THREE.SphereGeometry(0.12, 12, 12), bodyMat);
      const earR = new THREE.Mesh(new THREE.SphereGeometry(0.12, 12, 12), bodyMat);
      earL.scale.set(1.1, 1, 0.7);
      earR.scale.set(1.1, 1, 0.7);
      leftEarPivot.add(earL);
      rightEarPivot.add(earR);

      // Inner ears
      const innerL = new THREE.Mesh(new THREE.SphereGeometry(0.07, 8, 8), accentMat);
      innerL.position.set(0, 0, 0.05);
      leftEarPivot.add(innerL);
      const innerR = new THREE.Mesh(new THREE.SphereGeometry(0.07, 8, 8), accentMat);
      innerR.position.set(0, 0, 0.05);
      rightEarPivot.add(innerR);

      // Bear snout
      snout = new THREE.Mesh(new THREE.SphereGeometry(0.12, 12, 12), accentMat);
      snout.scale.set(1.3, 0.9, 0.85);
      snout.position.set(0, -0.04, 0.32);

      nose = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.04, 0.04), noseMat);
      nose.position.set(0, 0.03, 0.41);

      // Tiny round tail
      const tail = new THREE.Mesh(new THREE.SphereGeometry(0.08, 8, 8), bodyMat);
      tailPivot.add(tail);
      break;
    }
    case 'rabbit': {
      // Long tall ears
      leftEarPivot.position.set(-0.16, 0.34, 0);
      rightEarPivot.position.set(0.16, 0.34, 0);

      const earL = new THREE.Mesh(new THREE.CapsuleGeometry(0.08, 0.38, 8, 12), bodyMat);
      earL.position.y = 0.22;
      earL.scale.set(1, 1, 0.6);
      leftEarPivot.add(earL);

      const earR = new THREE.Mesh(new THREE.CapsuleGeometry(0.08, 0.38, 8, 12), bodyMat);
      earR.position.y = 0.22;
      earR.scale.set(1, 1, 0.6);
      rightEarPivot.add(earR);

      // Inner ears
      const innerL = new THREE.Mesh(new THREE.CapsuleGeometry(0.045, 0.3, 6, 8), accentMat);
      innerL.position.set(0, 0.2, 0.04);
      innerL.scale.set(1, 1, 0.45);
      leftEarPivot.add(innerL);

      const innerR = new THREE.Mesh(new THREE.CapsuleGeometry(0.045, 0.3, 6, 8), accentMat);
      innerR.position.set(0, 0.2, 0.04);
      innerR.scale.set(1, 1, 0.45);
      rightEarPivot.add(innerR);

      // Tiny nose
      nose = new THREE.Mesh(new THREE.SphereGeometry(0.03, 8, 8), noseMat);
      nose.position.set(0, -0.02, 0.36);

      // Fluffy round tail
      const tail = new THREE.Mesh(new THREE.SphereGeometry(0.09, 8, 8), accentMat);
      tailPivot.add(tail);
      break;
    }
    case 'fox': {
      // Pointed ears
      leftEarPivot.position.set(-0.2, 0.28, 0);
      leftEarPivot.rotation.z = 0.25;
      rightEarPivot.position.set(0.2, 0.28, 0);
      rightEarPivot.rotation.z = -0.25;

      const earL = new THREE.Mesh(new THREE.ConeGeometry(0.12, 0.26, 4), bodyMat);
      earL.rotation.y = Math.PI / 4;
      earL.position.y = 0.12;
      leftEarPivot.add(earL);

      const earR = new THREE.Mesh(new THREE.ConeGeometry(0.12, 0.26, 4), bodyMat);
      earR.rotation.y = Math.PI / 4;
      earR.position.y = 0.12;
      rightEarPivot.add(earR);

      // Inner ears (tuft)
      const innerL = new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.18, 4), accentMat);
      innerL.rotation.y = Math.PI / 4;
      innerL.position.set(0, 0.1, 0.03);
      leftEarPivot.add(innerL);

      const innerR = new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.18, 4), accentMat);
      innerR.rotation.y = Math.PI / 4;
      innerR.position.set(0, 0.1, 0.03);
      rightEarPivot.add(innerR);

      // Pointy fox snout
      snout = new THREE.Mesh(new THREE.ConeGeometry(0.12, 0.22, 6), bodyMat);
      snout.rotation.x = Math.PI / 2;
      snout.position.set(0, -0.06, 0.44);

      // Dark nose tip
      nose = new THREE.Mesh(new THREE.SphereGeometry(0.035, 8, 8), noseMat);
      nose.position.set(0, -0.06, 0.54);

      // Fluffy big fox tail (white tipped)
      const tailBase = new THREE.Mesh(new THREE.CapsuleGeometry(0.13, 0.35, 8, 12), bodyMat);
      tailBase.position.y = -0.15;
      tailBase.rotation.x = -Math.PI / 4;
      tailPivot.add(tailBase);

      const tailTip = new THREE.Mesh(new THREE.SphereGeometry(0.11, 8, 8), accentMat);
      tailTip.position.set(0, -0.32, -0.28);
      tailPivot.add(tailTip);
      break;
    }
    case 'cat': {
      // Small triangles on top
      leftEarPivot.position.set(-0.22, 0.3, 0);
      leftEarPivot.rotation.z = 0.15;
      rightEarPivot.position.set(0.22, 0.3, 0);
      rightEarPivot.rotation.z = -0.15;

      const earL = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.22, 4), bodyMat);
      earL.rotation.y = Math.PI / 4;
      earL.position.y = 0.1;
      leftEarPivot.add(earL);

      const earR = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.22, 4), bodyMat);
      earR.rotation.y = Math.PI / 4;
      earR.position.y = 0.1;
      rightEarPivot.add(earR);

      // Inner ears
      const innerL = new THREE.Mesh(new THREE.ConeGeometry(0.07, 0.14, 4), accentMat);
      innerL.rotation.y = Math.PI / 4;
      innerL.position.set(0, 0.08, 0.02);
      leftEarPivot.add(innerL);

      const innerR = new THREE.Mesh(new THREE.ConeGeometry(0.07, 0.14, 4), accentMat);
      innerR.rotation.y = Math.PI / 4;
      innerR.position.set(0, 0.08, 0.02);
      rightEarPivot.add(innerR);

      // Tiny cat muzzle
      snout = new THREE.Mesh(new THREE.SphereGeometry(0.08, 8, 8), accentMat);
      snout.scale.set(1.4, 0.85, 0.5);
      snout.position.set(0, -0.06, 0.35);

      nose = new THREE.Mesh(new THREE.SphereGeometry(0.025, 8, 8), noseMat);
      nose.position.set(0, -0.04, 0.39);

      // Long thin curved tail
      const tail = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.55, 6), bodyMat);
      tail.position.set(0, -0.22, -0.15);
      tail.rotation.x = -Math.PI / 3;
      tailPivot.add(tail);
      break;
    }
    case 'capybara': {
      // Tiny ears, flat head
      leftEarPivot.position.set(-0.25, 0.24, 0);
      rightEarPivot.position.set(0.25, 0.24, 0);

      const earL = new THREE.Mesh(new THREE.SphereGeometry(0.07, 8, 8), bodyMat);
      const earR = new THREE.Mesh(new THREE.SphereGeometry(0.07, 8, 8), bodyMat);
      leftEarPivot.add(earL);
      rightEarPivot.add(earR);

      // Large square blocky nose (snout)
      snout = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.24, 0.32), bodyMat);
      snout.position.set(0, -0.06, 0.28);
      headGroup.add(snout);

      // Nostril patch
      nose = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.09, 0.05), noseMat);
      nose.position.set(0, 0.04, 0.44);

      // Capybaras have no visible tail! Leave tailPivot empty.
      break;
    }
    case 'redpanda': {
      // Fluffy ears and ringed tail
      leftEarPivot.position.set(-0.24, 0.28, 0);
      leftEarPivot.rotation.z = 0.2;
      rightEarPivot.position.set(0.24, 0.28, 0);
      rightEarPivot.rotation.z = -0.2;

      // Big triangular ears
      const earL = new THREE.Mesh(new THREE.ConeGeometry(0.13, 0.24, 4), bodyMat);
      earL.rotation.y = Math.PI / 4;
      earL.position.y = 0.1;
      leftEarPivot.add(earL);

      const earR = new THREE.Mesh(new THREE.ConeGeometry(0.13, 0.24, 4), bodyMat);
      earR.rotation.y = Math.PI / 4;
      earR.position.y = 0.1;
      rightEarPivot.add(earR);

      // White inner ear highlights
      const innerL = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.16, 4), accentMat);
      innerL.rotation.y = Math.PI / 4;
      innerL.position.set(0, 0.08, 0.02);
      leftEarPivot.add(innerL);

      const innerR = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.16, 4), accentMat);
      innerR.rotation.y = Math.PI / 4;
      innerR.position.set(0, 0.08, 0.02);
      rightEarPivot.add(innerR);

      // Cute white muzzle
      snout = new THREE.Mesh(new THREE.SphereGeometry(0.1, 10, 8), accentMat);
      snout.scale.set(1.3, 0.85, 0.7);
      snout.position.set(0, -0.05, 0.34);

      nose = new THREE.Mesh(new THREE.SphereGeometry(0.03, 8, 8), noseMat);
      nose.position.set(0, -0.03, 0.4);

      // Thick striped tail! We merge cylinders of body and accent colors
      const segments: THREE.BufferGeometry[] = [];
      const segLength = 0.1;
      const tailRad = 0.12;
      for (let i = 0; i < 5; i++) {
        const seg = new THREE.CylinderGeometry(tailRad, tailRad, segLength, 8);
        seg.translate(0, -i * segLength, 0);
        colorGeo(seg, i % 2 === 0 ? new THREE.Color(config.bodyColor) : new THREE.Color(config.accentColor));
        segments.push(seg);
      }
      const stripedTailGeo = mergeGeometries(segments, false);
      const stripedTailMesh = new THREE.Mesh(stripedTailGeo, new THREE.MeshToonMaterial({ vertexColors: true }));
      stripedTailMesh.rotation.x = -Math.PI / 3.5;
      stripedTailMesh.position.set(0, -0.1, -0.1);
      tailPivot.add(stripedTailMesh);
      break;
    }
  }

  // Add snout/nose to headGroup if they exist and haven't been added
  if (snout && !snout.parent) headGroup.add(snout);
  if (nose && !nose.parent) {
    if (snout) {
      snout.add(nose);
      // reposition nose relative to snout center
      nose.position.sub(snout.position);
    } else {
      headGroup.add(nose);
    }
  }

  // 5. Limbs (stubby cute cylinders)
  const limbGeo = new THREE.CylinderGeometry(0.09, 0.07, 0.28, 8);
  limbGeo.translate(0, -0.14, 0);

  // Left Leg
  const legL = new THREE.Mesh(limbGeo, bodyMat);
  legL.position.set(-0.16, 0.28, 0);
  legL.name = 'left_leg';
  legL.castShadow = true;
  bodyGroup.add(legL);

  // Right Leg
  const legR = new THREE.Mesh(limbGeo, bodyMat);
  legR.position.set(0.16, 0.28, 0);
  legR.name = 'right_leg';
  legR.castShadow = true;
  bodyGroup.add(legR);

  // Left Arm
  const armL = new THREE.Mesh(limbGeo, bodyMat);
  armL.position.set(-0.34, 0.58, 0);
  armL.rotation.z = 0.15;
  armL.name = 'left_arm';
  armL.castShadow = true;
  bodyGroup.add(armL);

  // Right Arm
  const armR = new THREE.Mesh(limbGeo, bodyMat);
  armR.position.set(0.34, 0.58, 0);
  armR.rotation.z = -0.15;
  armR.name = 'right_arm';
  armR.castShadow = true;
  bodyGroup.add(armR);


  // 6. Accessories
  const accGroup = new THREE.Group();
  accGroup.name = 'accessory_group';

  switch (config.accessory) {
    case 'scarf': {
      // A soft, thick torus around the neck
      const scarfMat = new THREE.MeshToonMaterial({ color: PALETTE.accent });
      const scarf = new THREE.Mesh(new THREE.TorusGeometry(0.24, 0.08, 8, 16), scarfMat);
      scarf.rotation.x = Math.PI / 2;
      scarf.position.set(0, 0.72, 0);
      scarf.scale.set(1.2, 1, 0.85); // oval-ish around capsule neck
      bodyGroup.add(scarf);
      break;
    }
    case 'flower': {
      // Placed on head, offset to the right ear
      const centerMat = new THREE.MeshToonMaterial({ color: PALETTE.lantern });
      const petalMat = new THREE.MeshToonMaterial({ color: 0xffffff });

      const flowerGroup = new THREE.Group();
      flowerGroup.position.set(0.22, 0.26, 0.16);
      flowerGroup.rotation.set(-0.3, 0.2, 0.5);

      const center = new THREE.Mesh(new THREE.SphereGeometry(0.045, 8, 8), centerMat);
      flowerGroup.add(center);

      for (let i = 0; i < 5; i++) {
        const angle = (i / 5) * Math.PI * 2;
        const petal = new THREE.Mesh(new THREE.SphereGeometry(0.04, 6, 6), petalMat);
        petal.scale.set(1.3, 0.6, 0.45);
        petal.position.set(Math.cos(angle) * 0.06, Math.sin(angle) * 0.06, 0);
        petal.rotation.z = angle;
        flowerGroup.add(petal);
      }

      headGroup.add(flowerGroup);
      break;
    }
    case 'glasses': {
      // Two round frames in front of the eyes
      const frameMat = new THREE.MeshToonMaterial({ color: 0x222222 });
      const glassesGroup = new THREE.Group();
      glassesGroup.position.set(0, 0.06, 0.32); // align with eye Y/Z

      const ringGeo = new THREE.TorusGeometry(0.09, 0.015, 6, 16);
      const ringL = new THREE.Mesh(ringGeo, frameMat);
      ringL.position.x = -0.16;
      glassesGroup.add(ringL);

      const ringR = new THREE.Mesh(ringGeo, frameMat);
      ringR.position.x = 0.16;
      glassesGroup.add(ringR);

      // bridge
      const bridge = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.01, 0.18, 4), frameMat);
      bridge.rotation.z = Math.PI / 2;
      glassesGroup.add(bridge);

      headGroup.add(glassesGroup);
      break;
    }
  }

  // Helper function to apply color to vertices
  function colorGeo(geo: THREE.BufferGeometry, c: THREE.Color): THREE.BufferGeometry {
    const count = geo.attributes.position.count;
    const arr = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      arr[i * 3] = c.r;
      arr[i * 3 + 1] = c.g;
      arr[i * 3 + 2] = c.b;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
    if (!geo.attributes.uv) geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
    geo.computeVertexNormals();
    return geo;
  }

  // Ensure all shadow settings propagate
  root.traverse((child) => {
    if (child instanceof THREE.Mesh) {
      child.castShadow = true;
      child.receiveShadow = true;
    }
  });

  return root;
}
