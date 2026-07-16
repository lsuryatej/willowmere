import * as THREE from 'three';
import type { CharacterConfig } from '../../shared/protocol';
import { BODY_COLORS, SPECIES, ACCESSORIES } from '../../shared/constants';
import { createCharacterMesh } from '../entities/character';
import { Game, type GameSystem } from '../game/Game';

export function mountCreator(
  uiRoot: HTMLElement,
  game: Game,
  onDone: (config: CharacterConfig) => void,
  onCancel: () => void,
): void {
  const root = document.createElement('div');
  root.className = 'creator-overlay';
  uiRoot.appendChild(root);

  const card = document.createElement('div');
  card.className = 'creator-card';
  root.appendChild(card);

  const heading = document.createElement('h2');
  heading.className = 'creator-title';
  heading.textContent = 'Create your creature';
  card.appendChild(heading);

  const content = document.createElement('div');
  content.className = 'creator-content';
  card.appendChild(content);

  // Initial State
  const config: CharacterConfig = {
    species: 'rabbit',
    bodyColor: BODY_COLORS[0],
    accentColor: BODY_COLORS[2], // default pastel accent
    accessory: 'none',
  };

  // 3D Preview setup
  let previewMesh = createCharacterMesh(config);
  game.scene.add(previewMesh);

  // Cache initial camera state
  const prevCamPos = game.camera.position.clone();
  
  // Position camera for head-to-toe preview
  game.camera.position.set(0, 1.8, 5.5);
  game.camera.lookAt(0, 0.85, 3);

  // Slow rotation system
  const rotateSystem: GameSystem = {
    update(dt) {
      previewMesh.rotation.y += dt * 0.6;
    },
  };
  game.addSystem(rotateSystem);

  function updatePreview(): void {
    game.scene.remove(previewMesh);
    // dispose geometry/materials
    previewMesh.traverse((child) => {
      if (child instanceof THREE.Mesh) {
        child.geometry.dispose();
      }
    });
    previewMesh = createCharacterMesh(config);
    game.scene.add(previewMesh);
  }

  // UI Sections
  // 1. Species
  const speciesLabel = document.createElement('label');
  speciesLabel.className = 'creator-label';
  speciesLabel.textContent = 'Species';
  content.appendChild(speciesLabel);

  const speciesGrid = document.createElement('div');
  speciesGrid.className = 'creator-grid';
  content.appendChild(speciesGrid);

  for (const s of SPECIES) {
    const btn = document.createElement('button');
    btn.className = `creator-btn ${config.species === s ? 'active' : ''}`;
    btn.textContent = s.charAt(0).toUpperCase() + s.slice(1);
    btn.addEventListener('click', () => {
      config.species = s;
      document.querySelectorAll('.creator-grid button').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      updatePreview();
    });
    speciesGrid.appendChild(btn);
  }

  // 2. Body Color
  const bodyLabel = document.createElement('label');
  bodyLabel.className = 'creator-label';
  bodyLabel.textContent = 'Body Color';
  content.appendChild(bodyLabel);

  const bodyColorsRow = document.createElement('div');
  bodyColorsRow.className = 'creator-colors-row';
  content.appendChild(bodyColorsRow);

  for (const color of BODY_COLORS) {
    const chip = document.createElement('button');
    chip.className = `creator-color-chip ${config.bodyColor === color ? 'active' : ''}`;
    chip.style.backgroundColor = color;
    chip.addEventListener('click', () => {
      config.bodyColor = color;
      bodyColorsRow.querySelectorAll('.creator-color-chip').forEach((c) => c.classList.remove('active'));
      chip.classList.add('active');
      updatePreview();
    });
    bodyColorsRow.appendChild(chip);
  }

  // 3. Accent Color
  const accentLabel = document.createElement('label');
  accentLabel.className = 'creator-label';
  accentLabel.textContent = 'Accent Color (Belly & Ears)';
  content.appendChild(accentLabel);

  const accentColorsRow = document.createElement('div');
  accentColorsRow.className = 'creator-colors-row';
  content.appendChild(accentColorsRow);

  for (const color of BODY_COLORS) {
    const chip = document.createElement('button');
    chip.className = `creator-color-chip ${config.accentColor === color ? 'active' : ''}`;
    chip.style.backgroundColor = color;
    chip.addEventListener('click', () => {
      config.accentColor = color;
      accentColorsRow.querySelectorAll('.creator-color-chip').forEach((c) => c.classList.remove('active'));
      chip.classList.add('active');
      updatePreview();
    });
    accentColorsRow.appendChild(chip);
  }

  // 4. Accessory
  const accLabel = document.createElement('label');
  accLabel.className = 'creator-label';
  accLabel.textContent = 'Accessory';
  content.appendChild(accLabel);

  const accGrid = document.createElement('div');
  accGrid.className = 'creator-grid';
  content.appendChild(accGrid);

  for (const acc of ACCESSORIES) {
    const btn = document.createElement('button');
    btn.className = `creator-btn ${config.accessory === acc ? 'active' : ''}`;
    btn.textContent = acc.charAt(0).toUpperCase() + acc.slice(1);
    btn.addEventListener('click', () => {
      config.accessory = acc;
      accGrid.querySelectorAll('.creator-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      updatePreview();
    });
    accGrid.appendChild(btn);
  }

  // Actions
  const actions = document.createElement('div');
  actions.className = 'creator-actions';
  card.appendChild(actions);

  const cancelBtn = document.createElement('button');
  cancelBtn.className = 'lobby-btn';
  cancelBtn.textContent = 'Back';
  cancelBtn.addEventListener('click', () => {
    cleanup();
    onCancel();
  });
  actions.appendChild(cancelBtn);

  const confirmBtn = document.createElement('button');
  confirmBtn.className = 'lobby-btn lobby-btn-primary';
  confirmBtn.textContent = 'Confirm & Play';
  confirmBtn.addEventListener('click', () => {
    cleanup();
    onDone(config);
  });
  actions.appendChild(confirmBtn);

  function cleanup(): void {
    root.remove();
    game.scene.remove(previewMesh);
    previewMesh.traverse((child) => {
      if (child instanceof THREE.Mesh) {
        child.geometry.dispose();
      }
    });

    // Remove rotate system
    const idx = game.systems.indexOf(rotateSystem);
    if (idx !== -1) game.systems.splice(idx, 1);

    // Reset camera position
    game.camera.position.copy(prevCamPos);
  }
}
