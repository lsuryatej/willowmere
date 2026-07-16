// WebSocket listener + message routing. Room lifecycle lives in room.ts,
// disk I/O in persistence.ts — this file just wires connections to rooms and
// runs the heartbeat that reaps dead sockets.
import { WebSocketServer, type WebSocket } from 'ws';
import { HEARTBEAT_INTERVAL_MS, SERVER_PORT } from '../shared/constants';
import { decodeClient, encode } from '../shared/protocol';
import { generateRoomCode, Room, tryLoadPersisted } from './room';

// Overridable so scripts/nettest.mjs can boot an isolated server instance.
const PORT = Number(process.env.WILLOWMERE_PORT) || SERVER_PORT;
const EMPTY_ROOM_TTL_MS = 10 * 60 * 1000;

const rooms = new Map<string, Room>();

interface ConnState {
  room: Room | null;
  isAlive: boolean;
}

const connections = new Map<WebSocket, ConnState>();
const wss = new WebSocketServer({ port: PORT });

wss.on('connection', (ws) => {
  connections.set(ws, { room: null, isAlive: true });

  ws.on('pong', () => {
    const state = connections.get(ws);
    if (state) state.isAlive = true;
  });

  ws.on('message', (raw) => {
    const msg = decodeClient(raw.toString());
    if (!msg) return;
    const state = connections.get(ws);
    if (!state) return;

    switch (msg.t) {
      case 'create_room': {
        if (!msg.name || !msg.character) return;
        const code = generateRoomCode((c) => rooms.has(c));
        const room = new Room(code);
        rooms.set(code, room);
        const result = room.join(ws, msg.name, msg.character);
        if (result.ok) {
          state.room = room;
          ws.send(
            encode({
              t: 'room_created',
              code,
              you: result.info,
              world: room.world,
              prog: room.prog,
              token: result.token,
            }),
          );
          room.markDirty();
        }
        break;
      }

      case 'join_room': {
        const code = (msg.code ?? '').trim().toUpperCase();
        if (!msg.name || !msg.character || !code) {
          ws.send(encode({ t: 'join_error', reason: 'bad_input' }));
          return;
        }

        let room = rooms.get(code);
        if (!room) {
          const persisted = tryLoadPersisted(code);
          if (!persisted) {
            ws.send(encode({ t: 'join_error', reason: 'not_found' }));
            return;
          }
          room = new Room(code, persisted);
          rooms.set(code, room);
        }

        const result = room.join(ws, msg.name, msg.character, msg.token);
        if (!result.ok) {
          ws.send(encode({ t: 'join_error', reason: result.reason }));
          return;
        }
        state.room = room;
        ws.send(
          encode({
            t: 'joined',
            code,
            you: result.info,
            peer: result.peer,
            world: room.world,
            prog: room.prog,
            token: result.token,
          }),
        );
        if (result.peer) room.broadcast({ t: 'peer_joined', peer: result.info }, ws);
        room.markDirty();
        break;
      }

      case 'leave_room': {
        if (state.room) {
          state.room.disconnect(ws);
          state.room.markDirty();
          state.room = null;
        }
        break;
      }

      case 'state': {
        state.room?.relayState(ws, msg.s);
        break;
      }

      case 'event': {
        state.room?.relayEvent(ws, msg.kind, msg.data);
        break;
      }

      case 'chat': {
        state.room?.relayChat(ws, msg.text);
        break;
      }

      case 'ping': {
        ws.send(encode({ t: 'pong', t0: msg.t0 }));
        break;
      }
    }
  });

  ws.on('close', () => {
    const state = connections.get(ws);
    if (state?.room) {
      state.room.disconnect(ws);
      state.room.markDirty();
    }
    connections.delete(ws);
  });
});

// Heartbeat: a socket that misses one full ping/pong cycle is presumed dead
// (tab suspension, network blip that TCP hasn't noticed yet, etc.) and gets
// terminated, which fires 'close' and starts that seat's reconnect grace
// window promptly instead of it lingering as a phantom "full" occupant.
setInterval(() => {
  for (const [ws, state] of connections) {
    if (!state.isAlive) {
      ws.terminate();
      continue;
    }
    state.isAlive = false;
    ws.ping();
  }
}, HEARTBEAT_INTERVAL_MS);

// Sweep rooms that have sat empty a while so their tick intervals don't leak
// forever; persisted data on disk survives regardless.
setInterval(() => {
  for (const [code, room] of rooms) {
    if (room.isEmptyFor(EMPTY_ROOM_TTL_MS)) {
      room.stopTick();
      rooms.delete(code);
    }
  }
}, 60_000);

console.log(`[willowmere] server listening on ws://localhost:${PORT}`);
