// WebSocket message contract between client and server.
// All messages are JSON. Extend here; never define ad-hoc message shapes elsewhere.

import type { Accessory, NpcId, Species, Weather } from './constants';

// -- Player identity & appearance ---------------------------------------------
export interface CharacterConfig {
  species: Species;
  bodyColor: string; // hex from BODY_COLORS
  accentColor: string; // belly/inner-ear hex
  accessory: Accessory;
}

export interface PlayerInfo {
  id: string; // server-assigned, stable within a room session
  name: string; // 1-12 chars
  character: CharacterConfig;
}

// -- Player state (client-authoritative, 15Hz) ---------------------------------
export interface PlayerState {
  p: [number, number, number]; // position
  ry: number; // yaw radians
  v: [number, number, number]; // velocity, for extrapolation
  anim: string; // 'idle' | 'run' | 'frolic' | 'jump' | 'fall' | 'sit' | 'carry' | emote ids
  emote?: string; // active emote id, if any
  t: number; // client send time, ms
}

// -- World state (server-authoritative) ----------------------------------------
export interface WorldState {
  timeOfDay: number; // 0..1
  weather: Weather;
  seed: number; // decoration scatter seed, fixed per room
  paused: boolean;
  flags: Record<string, boolean | number | string>; // persistent world flags, e.g. bridgeLowered
}

export interface NpcSnapshot {
  id: NpcId;
  pos: [number, number, number];
  activity: string; // schedule-driven, e.g. 'baking' | 'strolling' | 'sleeping'
  mood: string;
}

export interface Progression {
  stickers: number;
  unlocks: string[]; // cosmetic/furniture/emote ids
  memories: Record<string, number | boolean | string>; // NPC memory flags, quest counters
  scrapbook: ScrapbookEntry[];
  cottage: PlacedFurniture[];
  questLog: DailyQuest[];
  dayIndex: number; // increments each in-game dawn; drives daily resets
}

export interface ScrapbookEntry {
  id: string;
  kind: 'auto' | 'manual';
  caption: string;
  timestamp: number;
  note?: string;
}

export interface PlacedFurniture {
  itemId: string;
  p: [number, number, number];
  ry: number;
}

export interface DailyQuest {
  id: string;
  template: 'deliver' | 'water' | 'find' | 'decorate' | 'npc';
  description: string;
  done: boolean;
  stickers: number;
}

// -- Game events (reliable, relayed + validated by server) ----------------------
// kind namespaces: coop/* (activities), emote/* (paired emotes), npc/* (dialogue,
// quests), prog/* (stickers, unlocks, scrapbook), note/* (pinned notes), chat.
export interface GameEvent {
  kind: string;
  from: string; // player id, filled by server
  data: Record<string, unknown>;
}

// -- Client -> Server -----------------------------------------------------------
export type ClientMsg =
  | { t: 'create_room'; name: string; character: CharacterConfig }
  // token: reconnect token from a prior join_room/create_room for this code,
  // if the client has one saved. Lets the server reclaim the same seat/identity
  // instead of minting a stranger. Omit for a genuinely fresh join.
  | { t: 'join_room'; code: string; name: string; character: CharacterConfig; token?: string }
  | { t: 'leave_room' }
  | { t: 'state'; s: PlayerState }
  | { t: 'event'; kind: string; data: Record<string, unknown> }
  | { t: 'chat'; text: string }
  | { t: 'ping'; t0: number };

// -- Server -> Client -----------------------------------------------------------
export type ServerMsg =
  // token: secret reconnect token for this seat, given only to its owner.
  // Client stores it (localStorage) and replays it on join_room to reclaim
  // this exact seat/identity after a socket drop, server restart, etc.
  | { t: 'room_created'; code: string; you: PlayerInfo; world: WorldState; prog: Progression; token: string }
  | {
      t: 'joined';
      code: string;
      you: PlayerInfo;
      peer: PlayerInfo | null;
      world: WorldState;
      prog: Progression;
      token: string;
    }
  | { t: 'join_error'; reason: 'not_found' | 'full' | 'bad_input' }
  | { t: 'peer_joined'; peer: PlayerInfo }
  | { t: 'peer_left'; peerId: string }
  | { t: 'peer_state'; id: string; s: PlayerState }
  | { t: 'world'; world: WorldState } // clock/weather/pause/flags updates, 10Hz-ish (delta ok)
  | { t: 'npcs'; npcs: NpcSnapshot[] }
  | { t: 'event'; ev: GameEvent } // rebroadcast (including back to sender for confirmed effects)
  | { t: 'prog'; prog: Progression } // progression changed (debounced full sync; small data)
  | { t: 'chat'; from: string; text: string }
  | { t: 'pong'; t0: number }
  // Terminal: sent to a live socket that a token reclaim just displaced (same
  // seat opened elsewhere, e.g. another tab). The recipient must stop its
  // keepalive/reconnect loop instead of rejoining and reclaiming right back —
  // that ping-pong is exactly the thrash a shared token used to cause.
  | { t: 'kicked'; reason: 'replaced' };

export function encode(msg: ClientMsg | ServerMsg): string {
  return JSON.stringify(msg);
}

export function decodeClient(raw: string): ClientMsg | null {
  try {
    const m = JSON.parse(raw);
    return typeof m?.t === 'string' ? (m as ClientMsg) : null;
  } catch {
    return null;
  }
}

export function decodeServer(raw: string): ServerMsg | null {
  try {
    const m = JSON.parse(raw);
    return typeof m?.t === 'string' ? (m as ServerMsg) : null;
  } catch {
    return null;
  }
}
