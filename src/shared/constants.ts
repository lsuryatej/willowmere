// Single source of truth for palette, world layout, species, and timing.
// GDD.md describes intent; this file is what code must agree on.

export const SERVER_PORT = 8787;
export const SERVER_URL_DEV = `ws://localhost:${SERVER_PORT}`;

// -- Palette (soft pastels; never pure black/white) --------------------------
export const PALETTE = {
  skyDay: '#bfe3f2',
  skyDawn: '#f8d9c4',
  skyDusk: '#f6c9c0',
  skyNight: '#2e3357',
  grass: '#a8d8a0',
  meadow: '#c3e6b4',
  blossom: '#f6c6d8',
  path: '#ead9b0',
  water: '#9fd6d2',
  wood: '#c9a17e',
  woodDark: '#a5825f',
  roof: '#e8a8a0',
  stone: '#cfc8c0',
  accent: '#f09a7e',
  lantern: '#ffd9a0',
  ink: '#3a3a45',
  uiBg: '#fdf8f2',
  uiCard: '#ffffffee',
} as const;

// Pastel body colors offered in the character creator.
export const BODY_COLORS = [
  '#e8b4a0', '#d9c2a7', '#e7a6b4', '#b8cfe0', '#c9b8dd',
  '#a9cbb0', '#e6d3a3', '#d8a8a8', '#b9d6cf', '#e0c0d8',
] as const;

export const SPECIES = ['bear', 'rabbit', 'fox', 'cat', 'capybara', 'redpanda'] as const;
export type Species = (typeof SPECIES)[number];

export const ACCESSORIES = ['none', 'scarf', 'flower', 'glasses'] as const;
export type Accessory = (typeof ACCESSORIES)[number];

// -- World layout (meters; origin at village plaza center, +x east, +z south) --
export const WORLD_SIZE = 220;
export const ZONES = {
  plaza: { x: 0, z: 0, r: 22 },
  bakery: { x: -10, z: -12 },
  junipersPorch: { x: 12, z: -10 },
  sharedCottage: { x: -14, z: 10 },
  noticeBoard: { x: 4, z: -4 },
  meadow: { x: -60, z: 0, r: 35 },
  giantFlower: { x: -45, z: -15 },
  seesaw: { x: -62, z: 18 },
  crownPatch: { x: -70, z: -8 },
  riverX: 38, // river runs north-south at this x, width ~10
  bridge: { x: 38, z: -8 },
  dock: { x: 33, z: 22 },
  fishingSpot: { x: 44, z: 30 },
  duckNest: { x: 34, z: 38 },
  forest: { x: 0, z: -65, r: 32 },
  honeyTree: { x: -8, z: -58 },
  fenStall: { x: 10, z: -62 },
  campfireHill: { x: 48, z: 55, r: 18 },
  campfire: { x: 48, z: 55 },
  emberSleepSpot: { x: 56, z: 60 },
  floatingIsland: { x: -60, z: 20, y: 25, r: 12 },
} as const;

// -- Movement feel -----------------------------------------------------------
export const MOVE = {
  runSpeed: 6,
  frolicMultiplier: 1.15,
  accel: 24,
  decel: 30,
  jumpVelocity: 7.5,
  gravity: -20,
  coyoteMs: 120,
  carrySpeedMultiplier: 0.55,
} as const;

// -- Timing / world ----------------------------------------------------------
export const DAY_LENGTH_SEC = 1200; // 20 min full cycle; 0=midnight, 0.5=noon
export const WEATHER_KINDS = ['clear', 'petals', 'rain', 'fog'] as const;
export type Weather = (typeof WEATHER_KINDS)[number];
export const WEATHER_MIN_SEC = 180;
export const WEATHER_MAX_SEC = 360;

// Latency-friendly coordination windows (ms)
export const SIMUL_WINDOW_MS = 500; // "at the same time" tolerance (cranks, watering)
export const FISHING_SYNC_MS = 400; // both reel within this = rare fish

export const NET = {
  stateHz: 15,
  interpDelayMs: 100,
  extrapolateMaxMs: 250,
  worldTickHz: 10,
} as const;

// -- Reconnect / liveness ------------------------------------------------------
// A disconnected player's seat stays reserved for them (by token) this long
// before it becomes claimable by anyone else. Overridable via
// WILLOWMERE_GRACE_MS so nettest.mjs can shrink it for expiry tests.
export const RECONNECT_GRACE_MS = 120_000;
// ws ping cadence; a socket that misses one pong cycle is terminated so its
// seat is freed promptly instead of lingering as a "full" zombie.
export const HEARTBEAT_INTERVAL_MS = 15_000;

export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; // no I/O
export const ROOM_CODE_LENGTH = 5;

export const NPC_IDS = ['maple', 'puddle', 'fen', 'ember', 'juniper'] as const;
export type NpcId = (typeof NPC_IDS)[number];
