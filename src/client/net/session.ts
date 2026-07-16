// Owns the reconnect-and-reclaim contract for an in-progress room session:
// persists {code -> {token, playerId}} in sessionStorage so a dropped socket
// (server restart, network blip, tab suspension) can silently rejoin the
// same seat/identity instead of the client becoming a stranger. Replaces the
// old ad-hoc onStatus rejoin hack that used to live in lobby.ts.
//
// sessionStorage, not localStorage: localStorage is shared by every tab of
// the same origin, so two tabs joining the same room would overwrite each
// other's entry and both end up presenting the SAME token/playerId — the
// server then sees one seat "reclaimed" by two live sockets and thrashes
// (each reclaim evicts the other tab, which auto-reconnects and reclaims
// straight back). sessionStorage is per-tab, so each tab genuinely holds its
// own seat — which is also the correct semantics: a seat belongs to a play
// session, not to a browser profile. It still survives page reloads (the
// case that matters for reconnect) and is cleared on tab close (correct:
// closing the tab is leaving).
import type { CharacterConfig, ServerMsg } from '../../shared/protocol';
import type { Connection } from './connection';

const SESSIONS_KEY = 'willowmere:sessions';
const REJOIN_BASE_MS = 500;
const REJOIN_MAX_MS = 4000;
const REJOIN_BACKOFF_FACTOR = 1.6;
// Sustained-failure window before we stop retrying and tell the player
// honestly instead of pretending the cozy world is still running.
const GIVEUP_MS = 30_000;

interface StoredSession {
  token: string;
  playerId: string;
}

function loadAll(): Record<string, StoredSession> {
  try {
    const raw = sessionStorage.getItem(SESSIONS_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, StoredSession>) : {};
  } catch {
    return {};
  }
}

export function getStoredToken(code: string): string | undefined {
  return loadAll()[code]?.token;
}

export function storeSession(code: string, token: string, playerId: string): void {
  const all = loadAll();
  all[code] = { token, playerId };
  try {
    sessionStorage.setItem(SESSIONS_KEY, JSON.stringify(all));
  } catch {
    // sessionStorage unavailable (private mode, quota) — reconnect degrades
    // to "new identity each time", which is still better than a crash.
  }
}

// Own-connection state, distinct from "is my partner here" — the cozy pause
// overlay is driven by world.paused, this is purely "is my socket okay".
// 'kicked' is terminal (our token reclaim got displaced by another socket,
// e.g. this same room reopened in another tab/window) — distinct from 'lost'
// (transient failure we gave up retrying) because the correct next step is
// "you're done here", not "try refreshing".
export type OwnConnState = 'ok' | 'reconnecting' | 'lost' | 'kicked';

export interface ReconnectHandle {
  onOwnState(handler: (state: OwnConnState) => void): () => void;
}

export function keepSessionAlive(
  conn: Connection,
  code: string,
  name: string,
  character: CharacterConfig,
): ReconnectHandle {
  const ownStateHandlers = new Set<(state: OwnConnState) => void>();
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let retryDelayMs = REJOIN_BASE_MS;
  let notJoinedSince: number | null = null;
  let giveupTimer: ReturnType<typeof setInterval> | null = null;
  let awaitingRejoin = false;
  // Once true, this session is done for good (kicked by a token reclaim
  // elsewhere) — onStatus/onMessage below must stop reacting entirely so a
  // Connection-level reconnect never resurrects a rejoin attempt.
  let terminated = false;

  function setOwnState(state: OwnConnState): void {
    for (const h of ownStateHandlers) h(state);
  }

  function clearRetry(): void {
    if (retryTimer) clearTimeout(retryTimer);
    retryTimer = null;
  }

  function stopGiveupTimer(): void {
    if (giveupTimer) clearInterval(giveupTimer);
    giveupTimer = null;
  }

  function ensureDownTracking(): void {
    if (notJoinedSince === null) notJoinedSince = Date.now();
    if (giveupTimer) return;
    giveupTimer = setInterval(() => {
      if (notJoinedSince !== null && Date.now() - notJoinedSince > GIVEUP_MS) {
        awaitingRejoin = false;
        clearRetry();
        stopGiveupTimer();
        setOwnState('lost');
      }
    }, 1000);
  }

  function markJoined(): void {
    notJoinedSince = null;
    stopGiveupTimer();
    clearRetry();
    setOwnState('ok');
  }

  function attemptRejoin(): void {
    awaitingRejoin = true;
    conn.send({ t: 'join_room', code, name, character, token: getStoredToken(code) });
  }

  function scheduleRetry(): void {
    clearRetry();
    retryTimer = setTimeout(() => {
      retryTimer = null;
      attemptRejoin();
    }, retryDelayMs);
    retryDelayMs = Math.min(retryDelayMs * REJOIN_BACKOFF_FACTOR, REJOIN_MAX_MS);
  }

  conn.onStatus((status) => {
    if (terminated) return;
    if (status === 'open') {
      retryDelayMs = REJOIN_BASE_MS;
      ensureDownTracking();
      setOwnState('reconnecting');
      attemptRejoin();
    } else {
      clearRetry();
      awaitingRejoin = false;
      ensureDownTracking();
      setOwnState('reconnecting');
    }
  });

  conn.onMessage((msg: ServerMsg) => {
    if (terminated) return;
    if (msg.t === 'joined' && msg.code === code) {
      if (!awaitingRejoin) return; // this is our very first join, handled by lobby's own flow
      awaitingRejoin = false;
      storeSession(code, msg.token, msg.you.id);
      markJoined();
    } else if (msg.t === 'join_error') {
      if (!awaitingRejoin) return;
      awaitingRejoin = false;
      if (msg.reason === 'bad_input') return; // not transient; nothing to retry
      // 'full' or 'not_found' during a reconnect attempt is very likely
      // transient (server mid-restart hasn't flushed persistence yet, or a
      // zombie socket hasn't been reaped yet) — keep retrying until GIVEUP_MS.
      ensureDownTracking();
      scheduleRetry();
    } else if (msg.t === 'kicked') {
      // Our seat got reclaimed elsewhere (e.g. this room reopened in another
      // tab). Terminal: stop retrying and stop the Connection's own
      // auto-reconnect too, or we'd reopen a socket, rejoin with the same
      // token, and get kicked right back out — the exact thrash this message
      // exists to prevent.
      terminated = true;
      awaitingRejoin = false;
      clearRetry();
      stopGiveupTimer();
      setOwnState('kicked');
      conn.close();
    }
  });

  return {
    onOwnState: (h) => {
      ownStateHandlers.add(h);
      return () => ownStateHandlers.delete(h);
    },
  };
}
