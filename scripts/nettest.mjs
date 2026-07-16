#!/usr/bin/env node
// Headless network smoke test for Phase 1 (networking + rooms).
// Self-contained: spawns its own server child process on a scratch port and
// data dir (env override), so it never touches a dev server or real data.
// Plain node/bun compatible on purpose — no TypeScript imports here, so it
// runs the same whether invoked via `bun run nettest` or `node scripts/nettest.mjs`.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');
const TSX_CLI = join(ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs');
const SERVER_ENTRY = join(ROOT, 'src', 'server', 'index.ts');

// Mirrors src/shared/constants.ts (kept literal here so this script has no
// TypeScript-loader dependency).
const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const ROOM_CODE_LENGTH = 5;

let passCount = 0;
let failCount = 0;

function pass(label) {
  passCount++;
  console.log(`PASS: ${label}`);
}

function fail(label, detail) {
  failCount++;
  console.log(`FAIL: ${label}${detail ? ` — ${detail}` : ''}`);
}

function assert(condition, label, detail) {
  if (condition) pass(label);
  else fail(label, detail);
}

function placeholderCharacter() {
  return { species: 'rabbit', bodyColor: '#e8b4a0', accentColor: '#d9c2a7', accessory: 'none' };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

class TestClient {
  constructor(url) {
    this.ws = new WebSocket(url);
    this.waiters = [];
    this.ws.on('message', (raw) => {
      let msg;
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        return;
      }
      for (let i = this.waiters.length - 1; i >= 0; i--) {
        const w = this.waiters[i];
        if (w.predicate(msg)) {
          this.waiters.splice(i, 1);
          w.resolve(msg);
        }
      }
    });
  }

  ready() {
    return new Promise((resolve, reject) => {
      if (this.ws.readyState === WebSocket.OPEN) {
        resolve();
        return;
      }
      this.ws.once('open', resolve);
      this.ws.once('error', reject);
    });
  }

  send(msg) {
    this.ws.send(JSON.stringify(msg));
  }

  waitFor(predicate, label, timeoutMs = 5000) {
    return new Promise((resolve, reject) => {
      const entry = {
        predicate,
        resolve: (msg) => {
          clearTimeout(timer);
          resolve(msg);
        },
      };
      const timer = setTimeout(() => {
        const idx = this.waiters.indexOf(entry);
        if (idx !== -1) this.waiters.splice(idx, 1);
        reject(new Error(`timed out waiting for ${label}`));
      }, timeoutMs);
      this.waiters.push(entry);
    });
  }

  // Clean close (client-initiated FIN, mirrors a browser tab closing or the
  // Connection layer tearing down deliberately).
  close() {
    try {
      this.ws.close();
    } catch {
      // already closed
    }
  }

  // Abrupt death (mirrors a network blip, tab suspension, or laptop-lid-close
  // — no close handshake at all) by destroying the underlying TCP socket.
  destroy() {
    try {
      this.ws._socket?.destroy();
    } catch {
      // already gone
    }
  }
}

function startServer(port, dataDir, extraEnv = {}) {
  const child = spawn(process.execPath, [TSX_CLI, SERVER_ENTRY], {
    cwd: ROOT,
    env: { ...process.env, WILLOWMERE_PORT: String(port), WILLOWMERE_DATA_DIR: dataDir, ...extraEnv },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let stderrBuf = '';
  child.stderr.on('data', (d) => {
    stderrBuf += d.toString();
  });

  // Kept for the lifetime of the process (not just until 'listening'), so
  // tests can inspect the room's [room CODE] JOIN/LEAVE/RECLAIM log lines —
  // e.g. to assert a reclaim thrash loop never happened.
  let stdoutBuf = '';
  child.stdout.on('data', (d) => {
    stdoutBuf += d.toString();
  });

  const ready = new Promise((resolve, reject) => {
    const onData = () => {
      if (stdoutBuf.includes('listening')) {
        child.stdout.off('data', onData);
        resolve();
      }
    };
    child.stdout.on('data', onData);
    onData(); // in case 'listening' already arrived before this listener attached
    child.once('exit', (code) => {
      reject(new Error(`server exited early (code ${code}). stderr:\n${stderrBuf}`));
    });
    setTimeout(() => reject(new Error(`server did not report ready in time. stderr:\n${stderrBuf}`)), 8000);
  });

  return { child, ready, getStderr: () => stderrBuf, getStdout: () => stdoutBuf };
}

// -- Scenario 1: create/join/state/disconnect/reconnect/restart ---------------
async function runMainScenario() {
  const port = 20000 + Math.floor(Math.random() * 10000);
  const dataDir = mkdtempSync(join(tmpdir(), 'willowmere-nettest-'));
  const url = `ws://localhost:${port}`;

  let server = startServer(port, dataDir);
  await server.ready;

  const clients = [];
  const track = (c) => {
    clients.push(c);
    return c;
  };

  try {
    // -- create room -------------------------------------------------------
    const a = track(new TestClient(url));
    await a.ready();
    const createdPromise = a.waitFor((m) => m.t === 'room_created' || m.t === 'join_error', 'room_created');
    a.send({ t: 'create_room', name: 'Ash', character: placeholderCharacter() });
    const created = await createdPromise;
    assert(created.t === 'room_created', 'create room succeeds');
    const code = created.code;
    assert(
      typeof code === 'string' && code.length === ROOM_CODE_LENGTH && [...code].every((c) => ROOM_CODE_ALPHABET.includes(c)),
      'room code is 5 letters from the unambiguous alphabet',
      code,
    );
    assert(typeof created.token === 'string' && created.token.length > 0, 'room_created carries a reconnect token');
    const aId = created.you.id;
    const tokenA = created.token;

    // -- join room -----------------------------------------------------------
    const b = track(new TestClient(url));
    await b.ready();
    const joinedPromise = b.waitFor((m) => m.t === 'joined' || m.t === 'join_error', 'joined');
    const peerJoinedPromise = a.waitFor((m) => m.t === 'peer_joined', 'peer_joined on host');
    b.send({ t: 'join_room', code, name: 'Birch', character: placeholderCharacter() });
    const joined = await joinedPromise;
    assert(joined.t === 'joined', 'second client joins the room');
    assert(joined.peer?.name === 'Ash', 'joiner sees host as peer', JSON.stringify(joined.peer));
    assert(typeof joined.token === 'string' && joined.token.length > 0, 'joined carries a reconnect token');
    const peerJoined = await peerJoinedPromise;
    assert(peerJoined.peer?.name === 'Birch', 'host receives peer_joined for joiner');

    const bId = joined.you.id;
    const tokenB = joined.token;
    assert(aId !== bId, 'two different players are assigned distinct seats/playerIds', `${aId} vs ${bId}`);

    // -- exchange state both ways --------------------------------------------
    const bSeesAState = b.waitFor((m) => m.t === 'peer_state' && m.id === aId, 'peer_state (A->B)');
    a.send({ t: 'state', s: { p: [1, 0, 0], ry: 0, v: [0, 0, 0], anim: 'idle', t: Date.now() } });
    const aState = await bSeesAState;
    assert(aState.s.p[0] === 1, 'B receives A state via peer_state');

    const aSeesBState = a.waitFor((m) => m.t === 'peer_state' && m.id === bId, 'peer_state (B->A)');
    b.send({ t: 'state', s: { p: [2, 0, 5], ry: 1.2, v: [0, 0, 0], anim: 'run', t: Date.now() } });
    const bState = await aSeesBState;
    assert(bState.s.p[1] === 0 && bState.s.p[2] === 5, 'A receives B state via peer_state');

    // -- disconnect one client -> world pauses for survivor ------------------
    let pausedPromise = a.waitFor((m) => m.t === 'world' && m.world.paused === true, 'world.paused = true', 4000);
    b.close();
    let pausedWorld = await pausedPromise;
    assert(pausedWorld.world.paused === true, 'world pauses for survivor on disconnect');

    // -- reconnect with token reclaims the SAME identity, not a new one -------
    const b2 = track(new TestClient(url));
    await b2.ready();
    let rejoinedPromise = b2.waitFor((m) => m.t === 'joined' || m.t === 'join_error', 'joined (token reclaim)');
    let resumedPromise = a.waitFor((m) => m.t === 'world' && m.world.paused === false, 'world.paused = false', 4000);
    b2.send({ t: 'join_room', code, name: 'Birch', character: placeholderCharacter(), token: tokenB });
    let rejoined = await rejoinedPromise;
    assert(rejoined.t === 'joined', 'token reclaim succeeds');
    assert(rejoined.peer?.name === 'Ash', 'reclaimed session still sees host as peer');
    assert(rejoined.you.id === bId, 'token reclaim keeps the SAME playerId (not a new identity)', rejoined.you.id);
    assert(rejoined.token === tokenB, 'reclaim returns the same token back to its holder');
    let resumedWorld = await resumedPromise;
    assert(resumedWorld.world.paused === false, 'world resumes once both players are back');

    // -- abrupt socket death (no close handshake) -> token rejoin recovers ---
    pausedPromise = a.waitFor((m) => m.t === 'world' && m.world.paused === true, 'world.paused = true (after destroy)', 6000);
    b2.destroy();
    pausedWorld = await pausedPromise;
    assert(pausedWorld.world.paused === true, 'world pauses for survivor after abrupt socket death');

    const b3 = track(new TestClient(url));
    await b3.ready();
    rejoinedPromise = b3.waitFor((m) => m.t === 'joined' || m.t === 'join_error', 'joined (after abrupt death)');
    resumedPromise = a.waitFor((m) => m.t === 'world' && m.world.paused === false, 'world.paused = false (after destroy recovery)', 4000);
    b3.send({ t: 'join_room', code, name: 'Birch', character: placeholderCharacter(), token: tokenB });
    rejoined = await rejoinedPromise;
    assert(rejoined.t === 'joined', 'token rejoin after abrupt socket death succeeds');
    assert(rejoined.you.id === bId, 'identity preserved after abrupt-death reconnect');
    resumedWorld = await resumedPromise;
    assert(resumedWorld.world.paused === false, 'world unpauses after abrupt-death reconnect');

    // -- third player, no token, both seats live -> full ----------------------
    const c = track(new TestClient(url));
    await c.ready();
    const cRejectedPromise = c.waitFor((m) => m.t === 'joined' || m.t === 'join_error', 'join_error (full)');
    c.send({ t: 'join_room', code, name: 'Cedar', character: placeholderCharacter() });
    const cResult = await cRejectedPromise;
    assert(cResult.t === 'join_error' && cResult.reason === 'full', 'third player with no token is rejected as full', JSON.stringify(cResult));

    // -- server restart recovery: both clients reclaim their seats -----------
    // Give the debounced persistence writer (1.5s) time to flush the latest
    // seat/token state to disk before we pull the rug out.
    await sleep(1800);
    server.child.kill();
    await new Promise((resolve) => server.child.once('exit', resolve));

    server = startServer(port, dataDir);
    await server.ready;

    const a2 = track(new TestClient(url));
    await a2.ready();
    const aRestoredPromise = a2.waitFor((m) => m.t === 'joined' || m.t === 'join_error', 'joined (host, post-restart)');
    a2.send({ t: 'join_room', code, name: 'Ash', character: placeholderCharacter(), token: tokenA });
    const aRestored = await aRestoredPromise;
    assert(aRestored.t === 'joined', 'host reclaims seat after server restart');
    assert(aRestored.you.id === aId, 'host identity survives server restart', aRestored.you.id);

    const b4 = track(new TestClient(url));
    await b4.ready();
    const bRestoredPromise = b4.waitFor((m) => m.t === 'joined' || m.t === 'join_error', 'joined (joiner, post-restart)');
    const worldResumedAfterRestart = a2.waitFor((m) => m.t === 'world' && m.world.paused === false, 'world resumes post-restart', 4000);
    b4.send({ t: 'join_room', code, name: 'Birch', character: placeholderCharacter(), token: tokenB });
    const bRestored = await bRestoredPromise;
    assert(bRestored.t === 'joined', 'joiner reclaims seat after server restart');
    assert(bRestored.you.id === bId, 'joiner identity survives server restart', bRestored.you.id);
    assert(bRestored.peer?.name === 'Ash', 'joiner sees host as peer after restart', JSON.stringify(bRestored.peer));
    const worldAfterRestart = await worldResumedAfterRestart;
    assert(worldAfterRestart.world.paused === false, 'world unpauses once both players reclaim seats after restart');
  } catch (err) {
    fail('main scenario: unexpected error', err instanceof Error ? err.message : String(err));
  } finally {
    for (const c of clients) c.close();
    server.child.kill();
    rmSync(dataDir, { recursive: true, force: true });
  }
}

// -- Scenario 2: grace period expiry frees a seat for a new player ------------
async function runGraceExpiryScenario() {
  const port = 20000 + Math.floor(Math.random() * 10000);
  const dataDir = mkdtempSync(join(tmpdir(), 'willowmere-nettest-grace-'));
  const url = `ws://localhost:${port}`;
  const GRACE_MS = 300;

  const server = startServer(port, dataDir, { WILLOWMERE_GRACE_MS: String(GRACE_MS) });
  await server.ready;

  const clients = [];
  const track = (c) => {
    clients.push(c);
    return c;
  };

  try {
    const x = track(new TestClient(url));
    await x.ready();
    const createdPromise = x.waitFor((m) => m.t === 'room_created' || m.t === 'join_error', 'room_created');
    x.send({ t: 'create_room', name: 'Ash', character: placeholderCharacter() });
    const created = await createdPromise;
    assert(created.t === 'room_created', 'grace test: room created');
    const code = created.code;

    const y = track(new TestClient(url));
    await y.ready();
    const joinedPromise = y.waitFor((m) => m.t === 'joined' || m.t === 'join_error', 'joined');
    y.send({ t: 'join_room', code, name: 'Birch', character: placeholderCharacter() });
    const joined = await joinedPromise;
    assert(joined.t === 'joined', 'grace test: second player joins');

    y.close();
    await sleep(GRACE_MS + 400); // let the reservation lapse well past the (shortened) grace window

    const z = track(new TestClient(url));
    await z.ready();
    const zResultPromise = z.waitFor((m) => m.t === 'joined' || m.t === 'join_error', 'joined (post-grace claim)');
    z.send({ t: 'join_room', code, name: 'Cedar', character: placeholderCharacter() });
    const zResult = await zResultPromise;
    assert(zResult.t === 'joined', 'a third player can claim a seat once its grace period has expired', JSON.stringify(zResult));
    assert(zResult.peer?.name === 'Ash', 'seat-claimer sees the still-present host as peer');
  } catch (err) {
    fail('grace expiry scenario: unexpected error', err instanceof Error ? err.message : String(err));
  } finally {
    for (const c of clients) c.close();
    server.child.kill();
    rmSync(dataDir, { recursive: true, force: true });
  }
}

// -- Scenario 3: a shared token (the two-tabs-one-browser bug) does not thrash -
// Regression test for the bug where localStorage (shared across tabs of the
// same origin) let two tabs present the SAME reconnect token, so the server
// saw one seat "reclaimed" twice and evicted each socket in an infinite
// RECLAIM loop. The fix moved the client's token store to sessionStorage
// (per-tab), but this test exercises the server-side defense-in-depth
// directly: even if two live sockets DO present the same token, the
// displaced one must be told plainly (kicked/replaced) and must never get
// reclaimed back and forth.
async function runSharedTokenScenario() {
  const port = 20000 + Math.floor(Math.random() * 10000);
  const dataDir = mkdtempSync(join(tmpdir(), 'willowmere-nettest-shared-token-'));
  const url = `ws://localhost:${port}`;

  const server = startServer(port, dataDir);
  await server.ready;

  const clients = [];
  const track = (c) => {
    clients.push(c);
    return c;
  };

  try {
    // -- client A joins and gets token T --------------------------------------
    const a = track(new TestClient(url));
    await a.ready();
    const createdPromise = a.waitFor((m) => m.t === 'room_created' || m.t === 'join_error', 'room_created');
    a.send({ t: 'create_room', name: 'Ash', character: placeholderCharacter() });
    const created = await createdPromise;
    assert(created.t === 'room_created', 'shared-token test: room created');
    const code = created.code;
    const token = created.token;

    // -- a second live socket presents the SAME token T (simulates two tabs
    // sharing one localStorage entry, pre-fix) -------------------------------
    const b = track(new TestClient(url));
    await b.ready();
    const kickedPromise = a.waitFor((m) => m.t === 'kicked', 'kicked (displaced by shared token)');
    const bJoinedPromise = b.waitFor((m) => m.t === 'joined' || m.t === 'join_error', 'joined (shared token reclaim)');
    b.send({ t: 'join_room', code, name: 'Ash', character: placeholderCharacter(), token });
    const [kicked, bJoined] = await Promise.all([kickedPromise, bJoinedPromise]);
    assert(kicked.reason === 'replaced', 'displaced socket receives kicked with reason=replaced', JSON.stringify(kicked));
    assert(bJoined.t === 'joined', 'the socket presenting the shared token reclaims the seat');
    assert(bJoined.you.id === created.you.id, 'reclaim via shared token keeps the same playerId', bJoined.you.id);

    // -- the displaced client (A) must not rejoin on its own; this raw test
    // client has no reconnect logic (that lives in src/client/net/session.ts,
    // which goes terminal on 'kicked' and never resends join_room), so the
    // true regression check is server-side: no further RECLAIM churn should
    // appear in the logs even after waiting past a couple of reconnect-retry
    // intervals' worth of time. ------------------------------------------------
    await sleep(2000);
    const reclaimCount = (server.getStdout().match(new RegExp(`\\[room ${code}\\] RECLAIM`, 'g')) || []).length;
    assert(reclaimCount === 1, 'exactly one RECLAIM happens — no reconnect-eviction thrash loop', `saw ${reclaimCount}`);

    const displacedLiveLogged = server.getStdout().includes(`[room ${code}] RECLAIM Ash (${created.you.id}) slot=`) &&
      server.getStdout().includes('displacedLive=true');
    assert(displacedLiveLogged, 'RECLAIM log records that it displaced a live socket');

    // A's socket should have been closed by the server (after 'kicked'), not
    // left dangling as a phantom live occupant.
    await sleep(200);
    assert(a.ws.readyState !== WebSocket.OPEN, 'displaced socket is actually closed by the server');
  } catch (err) {
    fail('shared-token scenario: unexpected error', err instanceof Error ? err.message : String(err));
  } finally {
    for (const c of clients) c.close();
    server.child.kill();
    rmSync(dataDir, { recursive: true, force: true });
  }
}

async function main() {
  await runMainScenario();
  await runGraceExpiryScenario();
  await runSharedTokenScenario();

  console.log(`\n${passCount} passed, ${failCount} failed`);
  process.exit(failCount === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error('FAIL: fatal error', err);
  process.exit(1);
});
