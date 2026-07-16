// JSON persistence per room code, debounced. Keeps world flags + progression
// (and the decoration seed, for cross-session determinism) alive across
// reconnects and server restarts. One file per room code under data/.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { PlayerInfo, Progression } from '../shared/protocol';

const __dirname = dirname(fileURLToPath(import.meta.url));
// Overridable so scripts/nettest.mjs can point at a scratch directory instead
// of polluting real room data.
const DATA_DIR = process.env.WILLOWMERE_DATA_DIR ?? join(__dirname, 'data');

// Seat identity, persisted so a server restart lets both clients reclaim
// their exact seat with their saved token instead of becoming strangers.
export interface PersistedSeat {
  playerId: string;
  token: string;
  info: PlayerInfo;
}

export interface PersistedRoom {
  seed: number;
  flags: Record<string, boolean | number | string>;
  prog: Progression;
  seats: (PersistedSeat | null)[];
}

const SAVE_DEBOUNCE_MS = 1500;
const pending = new Map<string, ReturnType<typeof setTimeout>>();

function ensureDir(): void {
  if (!existsSync(DATA_DIR)) mkdirSync(DATA_DIR, { recursive: true });
}

function filePath(code: string): string {
  return join(DATA_DIR, `${code}.json`);
}

export function loadRoom(code: string): PersistedRoom | null {
  try {
    const raw = readFileSync(filePath(code), 'utf8');
    return JSON.parse(raw) as PersistedRoom;
  } catch {
    return null;
  }
}

export function saveRoomNow(code: string, data: PersistedRoom): void {
  ensureDir();
  writeFileSync(filePath(code), JSON.stringify(data), 'utf8');
}

// Coalesces rapid mutations (e.g. progression changing repeatedly) into one
// disk write per debounce window instead of one write per change.
export function saveRoomDebounced(code: string, data: PersistedRoom): void {
  const existing = pending.get(code);
  if (existing) clearTimeout(existing);
  pending.set(
    code,
    setTimeout(() => {
      pending.delete(code);
      saveRoomNow(code, data);
    }, SAVE_DEBOUNCE_MS),
  );
}
