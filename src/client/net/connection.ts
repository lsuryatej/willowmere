// Thin typed wrapper over the browser WebSocket: connect, send, subscribe to
// server messages, reconnect with backoff, and periodic ping/pong RTT.
import { SERVER_URL_DEV } from '../../shared/constants';
import { decodeServer, encode, type ClientMsg, type ServerMsg } from '../../shared/protocol';

export type ConnectionStatus = 'connecting' | 'open' | 'closed';

type MessageHandler = (msg: ServerMsg) => void;
type StatusHandler = (status: ConnectionStatus) => void;

const PING_INTERVAL_MS = 4000;
const BASE_BACKOFF_MS = 500;
const MAX_BACKOFF_MS = 8000;
const BACKOFF_FACTOR = 1.6;

export class Connection {
  /** Last measured round-trip time in ms (0 until the first pong). */
  rttMs = 0;

  private readonly url: string;
  private ws: WebSocket | null = null;
  private readonly messageHandlers = new Set<MessageHandler>();
  private readonly statusHandlers = new Set<StatusHandler>();
  private backoffMs = BASE_BACKOFF_MS;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private readonly pendingPings = new Set<number>();
  private closedByUser = false;

  constructor(url: string = SERVER_URL_DEV) {
    this.url = url;
  }

  connect(): void {
    this.closedByUser = false;
    this.open();
  }

  private open(): void {
    this.setStatus('connecting');
    const ws = new WebSocket(this.url);
    this.ws = ws;

    ws.addEventListener('open', () => {
      this.backoffMs = BASE_BACKOFF_MS;
      this.setStatus('open');
      this.startPing();
    });

    ws.addEventListener('message', (ev) => {
      const raw = typeof ev.data === 'string' ? ev.data : '';
      const msg = decodeServer(raw);
      if (!msg) return;
      if (msg.t === 'pong') {
        if (this.pendingPings.has(msg.t0)) {
          this.rttMs = performance.now() - msg.t0;
          this.pendingPings.delete(msg.t0);
        }
        return;
      }
      for (const handler of this.messageHandlers) handler(msg);
    });

    ws.addEventListener('close', () => {
      this.stopPing();
      this.setStatus('closed');
      if (!this.closedByUser) this.scheduleReconnect();
    });

    ws.addEventListener('error', () => {
      ws.close();
    });
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer) return;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.backoffMs = Math.min(this.backoffMs * BACKOFF_FACTOR, MAX_BACKOFF_MS);
      this.open();
    }, this.backoffMs);
  }

  private startPing(): void {
    this.stopPing();
    this.pingTimer = setInterval(() => {
      const t0 = performance.now();
      this.pendingPings.add(t0);
      this.send({ t: 'ping', t0 });
    }, PING_INTERVAL_MS);
  }

  private stopPing(): void {
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.pingTimer = null;
    this.pendingPings.clear();
  }

  send(msg: ClientMsg): void {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(encode(msg));
  }

  onMessage(handler: MessageHandler): () => void {
    this.messageHandlers.add(handler);
    return () => this.messageHandlers.delete(handler);
  }

  onStatus(handler: StatusHandler): () => void {
    this.statusHandlers.add(handler);
    return () => this.statusHandlers.delete(handler);
  }

  private setStatus(status: ConnectionStatus): void {
    for (const handler of this.statusHandlers) handler(status);
  }

  close(): void {
    this.closedByUser = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.stopPing();
    this.ws?.close();
  }
}
