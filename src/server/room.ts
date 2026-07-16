// Room lifecycle: creation, join/reclaim/disconnect, the 2-player seat
// reservation, pause/resume, and the 10Hz world tick (day clock + weather).
// Also relays state/event/chat messages between the two players. index.ts
// owns the room registry + ws routing + heartbeat; this file owns everything
// about a single room's behavior.
import { randomUUID } from 'node:crypto';
import type { WebSocket } from 'ws';
import {
  DAY_LENGTH_SEC,
  NET,
  RECONNECT_GRACE_MS,
  ROOM_CODE_ALPHABET,
  ROOM_CODE_LENGTH,
  WEATHER_KINDS,
  WEATHER_MAX_SEC,
  WEATHER_MIN_SEC,
  ZONES,
  SIMUL_WINDOW_MS,
  type Weather,
} from '../shared/constants';
import {
  encode,
  type CharacterConfig,
  type GameEvent,
  type PlayerInfo,
  type PlayerState,
  type Progression,
  type ServerMsg,
  type WorldState,
} from '../shared/protocol';
import { loadRoom, saveRoomDebounced, type PersistedRoom, type PersistedSeat } from './persistence';

// 'ws' readyState is a literal-typed number (CONNECTING=0, OPEN=1, ...); using
// the literal here avoids interop headaches importing the WebSocket value.
const WS_OPEN = 1;

// Overridable so scripts/nettest.mjs can shrink the grace window to test
// expiry behavior synchronously.
export let graceMs = Number(process.env.WILLOWMERE_GRACE_MS) || RECONNECT_GRACE_MS;
export function setGraceMs(v: number): void {
  graceMs = v;
}

interface Seat {
  playerId: string;
  token: string;
  info: PlayerInfo;
  ws: WebSocket | null;
  disconnectedAt: number | null;
  position?: [number, number, number];
}

export function defaultProgression(): Progression {
  return {
    stickers: 0,
    unlocks: [],
    memories: {},
    scrapbook: [],
    cottage: [],
    questLog: [],
    dayIndex: 0,
  };
}

function randomPlayerId(): string {
  return Math.random().toString(36).slice(2, 10);
}

export function generateRoomCode(exists: (code: string) => boolean): string {
  let code = '';
  do {
    code = Array.from(
      { length: ROOM_CODE_LENGTH },
      () => ROOM_CODE_ALPHABET[Math.floor(Math.random() * ROOM_CODE_ALPHABET.length)],
    ).join('');
  } while (exists(code));
  return code;
}

export function validateEvent(
  room: Room,
  fromId: string,
  kind: string,
  data: Record<string, unknown>,
): boolean {
  const seat = room.seats.find((s) => s?.playerId === fromId);
  if (!seat) return false;
  const p = seat.position || [0, 0, 0];

  const distTo = (tx: number, tz: number) => {
    const dx = p[0] - tx;
    const dz = p[2] - tz;
    return Math.sqrt(dx * dx + dz * dz);
  };

  switch (kind) {
    case 'coop/bridge_crank': {
      const side = data.side as 'west' | 'east';
      const crankX = side === 'west' ? ZONES.riverX - 5.0 : ZONES.riverX + 5.0;
      if (distTo(crankX, ZONES.bridge.z) > 4.5) return false;

      const now = Date.now();
      if (side === 'west') room.westCrankTime = now;
      else room.eastCrankTime = now;

      if (Math.abs(room.westCrankTime - room.eastCrankTime) <= SIMUL_WINDOW_MS) {
        room.world.flags.bridgeLowered = true;
        room.markDirty();
        room.broadcast({ t: 'world', world: room.world });
      } else {
        room.broadcast({ t: 'event', ev: { kind: 'coop/bridge_wobble', from: fromId, data: { side } } });
      }
      return true;
    }
    case 'coop/flower_water': {
      const spot = data.spot as 'A' | 'B';
      const spotX = spot === 'A' ? ZONES.giantFlower.x - 1.2 : ZONES.giantFlower.x + 1.2;
      if (distTo(spotX, ZONES.giantFlower.z) > 4.0) return false;

      const now = Date.now();
      if (spot === 'A') room.waterATime = now;
      else room.waterBTime = now;

      if (Math.abs(room.waterATime - room.waterBTime) <= SIMUL_WINDOW_MS) {
        room.world.flags.flowerBloomed = true;
        room.markDirty();
        room.broadcast({ t: 'world', world: room.world });
      } else {
        setTimeout(() => {
          if (Math.abs(room.waterATime - room.waterBTime) > SIMUL_WINDOW_MS) {
            room.broadcast({ t: 'event', ev: { kind: 'coop/flower_sneeze', from: fromId, data: { fromId } } });
          }
        }, SIMUL_WINDOW_MS + 50);
      }
      return true;
    }
    case 'coop/fish_cast': {
      if (distTo(ZONES.fishingSpot.x, ZONES.fishingSpot.z) > 5.0) return false;
      room.fishCastTime.set(fromId, Date.now());
      return true;
    }
    case 'coop/fish_reel': {
      if (distTo(ZONES.fishingSpot.x, ZONES.fishingSpot.z) > 5.0) return false;
      const now = Date.now();
      const castTime = room.fishCastTime.get(fromId) || 0;
      room.fishCastTime.delete(fromId);

      const partnerSeat = room.seats.find((s) => s && s.playerId !== fromId);
      const partnerId = partnerSeat?.playerId || '';
      
      const timeDiff = Math.abs(now - room.lastFishReelTime);
      if (timeDiff <= 400 && room.lastFishReelPlayer === partnerId) {
        room.broadcast({ t: 'event', ev: { kind: 'coop/fish_rare', from: fromId, data: { playerIdA: fromId, playerIdB: partnerId } } });
        room.prog.stickers++;
        room.markDirty();
      } else {
        room.lastFishReelTime = now;
        room.lastFishReelPlayer = fromId;

        const duration = now - castTime;
        if (duration > 2000 && duration < 7000) {
          room.broadcast({ t: 'event', ev: { kind: 'coop/fish_common', from: fromId, data: { fromId } } });
        } else {
          room.broadcast({ t: 'event', ev: { kind: 'coop/fish_junk', from: fromId, data: { fromId } } });
        }
      }
      return true;
    }
    case 'coop/seesaw_sit': {
      if (distTo(ZONES.seesaw.x, ZONES.seesaw.z) > 4.5) return false;
      const side = data.side as 'east' | 'west';
      
      if (room.seesawSitterId && room.seesawSitterId !== fromId && room.seesawSide !== side) {
        room.broadcast({ t: 'event', ev: { kind: 'coop/seesaw_launch', from: fromId, data: { side: room.seesawSide } } });
        room.seesawSitterId = fromId;
        room.seesawSide = side;
      } else {
        room.seesawSitterId = fromId;
        room.seesawSide = side;
      }
      return true;
    }
    case 'coop/seesaw_leave': {
      if (room.seesawSitterId === fromId) {
        room.seesawSitterId = null;
        room.seesawSide = null;
      }
      return true;
    }
    case 'coop/sleep_vote': {
      if (distTo(ZONES.campfire.x, ZONES.campfire.z) > 7.0) return false;
      room.sleepVotedIds.add(fromId);

      const activeSeats = room.seats.filter((s) => s && s.ws !== null);
      if (room.sleepVotedIds.size >= activeSeats.length) {
        room.sleepVotedIds.clear();
        room.world.timeOfDay = 0.28;
        room.broadcast({ t: 'world', world: room.world });
        room.markDirty();
      }
      return true;
    }
    case 'coop/note_pin': {
      const nx = data.x as number;
      const nz = data.z as number;
      if (distTo(nx, nz) > 5.0) return false;
      room.broadcast({ t: 'event', ev: { kind: 'coop/note_pinned', from: fromId, data } });
      return true;
    }
    case 'coop/crown_weave': {
      const activePartner = room.seats.find((s) => s && s.playerId !== fromId);
      if (!activePartner) return false;
      const p2 = activePartner.position || [0, 0, 0];
      const dist = Math.sqrt((p[0] - p2[0]) ** 2 + (p[2] - p2[2]) ** 2);
      if (dist > 3.0) return false;

      room.broadcast({ t: 'event', ev: { kind: 'coop/crown_weave', from: fromId, data: { fromId } } });
      return true;
    }
  }
  return true;
}

export type JoinResult =
  | { ok: true; info: PlayerInfo; peer: PlayerInfo | null; token: string; reclaimed: boolean }
  | { ok: false; reason: 'full' };

export class Room {
  readonly code: string;
  readonly seats: (Seat | null)[] = [null, null];
  world: WorldState;
  prog: Progression;

  // Phase 4 activity tracking
  westCrankTime = 0;
  eastCrankTime = 0;
  waterATime = 0;
  waterBTime = 0;
  fishCastTime = new Map<string, number>();
  lastFishReelTime = 0;
  lastFishReelPlayer = '';
  seesawSitterId: string | null = null;
  seesawSide: 'east' | 'west' | null = null;
  sleepVotedIds = new Set<string>();

  private everHadTwo = false;
  private weatherTimerSec: number;
  private tickHandle: ReturnType<typeof setInterval> | null = null;
  private tickCount = 0;
  private emptySince: number | null = null;

  constructor(code: string, restored?: PersistedRoom | null) {
    this.code = code;
    const seed = restored?.seed ?? Math.floor(Math.random() * 2 ** 31);
    this.world = {
      timeOfDay: 0.28, // soft mid-morning start
      weather: 'clear',
      seed,
      paused: false,
      flags: restored?.flags ?? {},
    };
    this.prog = restored?.prog ?? defaultProgression();
    this.weatherTimerSec = WEATHER_MIN_SEC + Math.random() * (WEATHER_MAX_SEC - WEATHER_MIN_SEC);

    if (restored?.seats) {
      const now = Date.now();
      for (let i = 0; i < this.seats.length; i++) {
        const s = restored.seats[i];
        if (!s) continue;
        this.seats[i] = { playerId: s.playerId, token: s.token, info: s.info, ws: null, disconnectedAt: now };
      }
      // A restored room with both seats present was mid-session when the
      // server went down; treat it as such so pause state (and the grace
      // window for reclaiming) behaves the same as a live disconnect would.
      this.everHadTwo = this.seats[0] !== null && this.seats[1] !== null;
    }

    this.startTick();
    this.updatePauseState();
  }

  private startTick(): void {
    const intervalMs = 1000 / NET.worldTickHz;
    this.tickHandle = setInterval(() => this.tick(intervalMs / 1000), intervalMs);
  }

  stopTick(): void {
    if (this.tickHandle) clearInterval(this.tickHandle);
    this.tickHandle = null;
  }

  private tick(dtSec: number): void {
    if (!this.world.paused) {
      this.world.timeOfDay = (this.world.timeOfDay + dtSec / DAY_LENGTH_SEC) % 1;
      this.weatherTimerSec -= dtSec;
      if (this.weatherTimerSec <= 0) {
        this.rollWeather();
        this.weatherTimerSec = WEATHER_MIN_SEC + Math.random() * (WEATHER_MAX_SEC - WEATHER_MIN_SEC);
      }
    }
    this.tickCount++;
    // Autosave every ~5s while someone's connected, so persistence works even
    // before any real progression event exists to trigger markDirty().
    if (this.liveCount > 0 && this.tickCount % (NET.worldTickHz * 5) === 0) {
      this.markDirty();
    }
    this.broadcast({ t: 'world', world: this.world });
  }

  private rollWeather(): void {
    const options = WEATHER_KINDS.filter((w) => w !== this.world.weather);
    this.world.weather = options[Math.floor(Math.random() * options.length)] as Weather;
  }

  /** Seats currently occupied (live or held in the reconnect grace window). */
  get connectedCount(): number {
    return this.seats.filter((s) => s !== null).length;
  }

  /** Seats with an actually-open socket right now. */
  get liveCount(): number {
    return this.seats.filter((s) => s?.ws && s.ws.readyState === WS_OPEN).length;
  }

  // Frees seats that no longer deserve to be reserved: a socket that's non-
  // null but not OPEN (closed/closing without ever firing our close handler —
  // shouldn't normally happen now that we heartbeat, but cheap to guard), and
  // seats whose holder has been gone longer than the grace window (now
  // claimable by anyone, per GDD).
  private evictStale(): void {
    const now = Date.now();
    for (let i = 0; i < this.seats.length; i++) {
      const seat = this.seats[i];
      if (!seat) continue;
      if (seat.ws && seat.ws.readyState !== WS_OPEN) {
        seat.ws = null;
        seat.disconnectedAt = now;
      }
      if (seat.ws === null && seat.disconnectedAt !== null && now - seat.disconnectedAt > graceMs) {
        this.seats[i] = null;
      }
    }
  }

  private afterConnect(): void {
    if (this.seats[0] && this.seats[1]) this.everHadTwo = true;
    this.emptySince = null;
    this.updatePauseState();
  }

  // paused == true whenever this room has ever had both players and at least
  // one seat currently lacks a live socket (occupied-but-disconnected, or the
  // seat is empty outright). Resumes only once both seats are live again.
  private updatePauseState(): void {
    if (!this.everHadTwo) return;
    const shouldPause = this.seats.some((s) => !s?.ws || s.ws.readyState !== WS_OPEN);
    if (shouldPause !== this.world.paused) {
      this.world.paused = shouldPause;
      this.broadcast({ t: 'world', world: this.world });
    }
  }

  join(ws: WebSocket, name: string, character: CharacterConfig, token?: string): JoinResult {
    this.evictStale();

    // 1. Token reclaim: always succeeds for the holder, even if the seat
    // currently has a live socket (same player on a new tab/socket — evict
    // the old one, it's stale now).
    if (token) {
      const idx = this.seats.findIndex((s) => s?.token === token);
      if (idx !== -1) {
        const seat = this.seats[idx] as Seat;
        // Displacing a socket that's genuinely still live (not just a stale
        // handle evictStale missed) means the SAME token just showed up
        // twice at once — a second tab/window, or the old tab reconnecting
        // right as the new one claimed the seat. Tell it plainly and
        // terminally so it doesn't auto-reconnect and reclaim straight back;
        // see src/client/net/session.ts for the client-side half of this.
        const displacedLive = seat.ws !== null && seat.ws !== ws && seat.ws.readyState === WS_OPEN;
        if (displacedLive) {
          this.send(seat.ws as WebSocket, { t: 'kicked', reason: 'replaced' });
          (seat.ws as WebSocket).close();
        }
        seat.ws = ws;
        seat.disconnectedAt = null;
        seat.info = { id: seat.playerId, name: name.slice(0, 12) || seat.info.name, character };
        this.afterConnect();
        const peerSeat = this.seats[idx === 0 ? 1 : 0];
        console.log(
          `[room ${this.code}] RECLAIM ${seat.info.name} (${seat.playerId}) slot=${idx} displacedLive=${displacedLive} live=${this.liveCount}`,
        );
        return { ok: true, info: seat.info, peer: peerSeat?.info ?? null, token: seat.token, reclaimed: true };
      }
    }

    // 2/3. Genuinely free seat (evictStale above already reclaimed any
    // expired-grace or zombie seats into the null pool).
    const idx = this.seats.findIndex((s) => s === null);
    if (idx === -1) return { ok: false, reason: 'full' };

    const playerId = randomPlayerId();
    const newToken = randomUUID();
    const info: PlayerInfo = { id: playerId, name: name.slice(0, 12) || 'Friend', character };
    this.seats[idx] = { playerId, token: newToken, info, ws, disconnectedAt: null };
    this.afterConnect();
    const peerSeat = this.seats[idx === 0 ? 1 : 0];
    console.log(`[room ${this.code}] JOIN ${info.name} (${info.id}) slot=${idx} live=${this.liveCount}`);
    return { ok: true, info, peer: peerSeat?.info ?? null, token: newToken, reclaimed: false };
  }

  // Socket dropped (close/terminate). The seat stays reserved for GRACE_MS —
  // this does NOT free it. World pauses (if applicable) but progression and
  // identity are untouched.
  disconnect(ws: WebSocket): void {
    const idx = this.seats.findIndex((s) => s?.ws === ws);
    if (idx === -1) return;
    const seat = this.seats[idx] as Seat;
    seat.ws = null;
    seat.disconnectedAt = Date.now();

    if (this.liveCount === 0) this.emptySince = Date.now();

    console.log(
      `[room ${this.code}] LEAVE ${seat.info.name} (${seat.playerId}) count=${this.connectedCount} live=${this.liveCount}`,
    );
    this.broadcast({ t: 'peer_left', peerId: seat.playerId });
    this.updatePauseState();
  }

  isEmptyFor(ms: number): boolean {
    return this.emptySince !== null && Date.now() - this.emptySince > ms;
  }

  private send(ws: WebSocket, msg: ServerMsg): void {
    if (ws.readyState === WS_OPEN) ws.send(encode(msg));
  }

  broadcast(msg: ServerMsg, exceptWs?: WebSocket): void {
    for (const seat of this.seats) {
      if (seat?.ws && seat.ws !== exceptWs) this.send(seat.ws, msg);
    }
  }

  relayState(fromWs: WebSocket, s: PlayerState): void {
    const seat = this.seats.find((sl) => sl?.ws === fromWs);
    if (!seat) return;
    seat.position = s.p;
    this.broadcast({ t: 'peer_state', id: seat.playerId, s }, fromWs);
  }

  relayEvent(fromWs: WebSocket, kind: string, data: Record<string, unknown>): void {
    const seat = this.seats.find((sl) => sl?.ws === fromWs);
    if (!seat) return;
    if (!validateEvent(this, seat.playerId, kind, data)) return;
    const ev: GameEvent = { kind, from: seat.playerId, data };
    this.broadcast({ t: 'event', ev });
  }

  relayChat(fromWs: WebSocket, text: string): void {
    const seat = this.seats.find((sl) => sl?.ws === fromWs);
    if (!seat) return;
    this.broadcast({ t: 'chat', from: seat.playerId, text: text.slice(0, 240) });
  }

  markDirty(): void {
    const seats: (PersistedSeat | null)[] = this.seats.map((s) =>
      s ? { playerId: s.playerId, token: s.token, info: s.info } : null,
    );
    saveRoomDebounced(this.code, { seed: this.world.seed, flags: this.world.flags, prog: this.prog, seats });
  }
}

export function tryLoadPersisted(code: string): PersistedRoom | null {
  return loadRoom(code);
}
