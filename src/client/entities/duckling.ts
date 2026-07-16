import * as THREE from 'three';
import { PALETTE } from '../../shared/constants';

export function createDucklingMesh(): THREE.Group {
  const g = new THREE.Group();
  g.name = 'duckling';

  const bodyMat = new THREE.MeshToonMaterial({ color: 0xffeb60 }); // soft yellow
  const billMat = new THREE.MeshToonMaterial({ color: PALETTE.accent }); // orange bill
  const eyeMat = new THREE.MeshToonMaterial({ color: 0x222222 });

  // Body
  const body = new THREE.Mesh(new THREE.SphereGeometry(0.18, 10, 8), bodyMat);
  body.position.y = 0.15;
  body.castShadow = true;
  body.receiveShadow = true;
  g.add(body);

  // Head
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.12, 10, 8), bodyMat);
  head.position.set(0, 0.28, 0.08);
  head.castShadow = true;
  g.add(head);

  // Bill
  const bill = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.04, 0.08), billMat);
  bill.position.set(0, 0.27, 0.2);
  g.add(bill);

  // Eyes
  const eyeL = new THREE.Mesh(new THREE.SphereGeometry(0.02, 6, 6), eyeMat);
  eyeL.position.set(-0.06, 0.3, 0.15);
  const eyeR = new THREE.Mesh(new THREE.SphereGeometry(0.02, 6, 6), eyeMat);
  eyeR.position.set(0.06, 0.3, 0.15);
  g.add(eyeL, eyeR);

  // Tiny stubby legs
  const legGeo = new THREE.CylinderGeometry(0.015, 0.015, 0.06, 4);
  const legL = new THREE.Mesh(legGeo, billMat);
  legL.position.set(-0.06, 0.03, 0);
  const legR = new THREE.Mesh(legGeo, billMat);
  legR.position.set(0.06, 0.03, 0);
  g.add(legL, legR);

  // Named groups for procedural walk wiggles
  body.name = 'body';
  head.name = 'head';

  return g;
}
