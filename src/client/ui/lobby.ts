// Title screen + in-room chrome: create/join room, recent-rooms list, the
// room-code banner once inside, and the pause-on-disconnect overlay. Actual
// 3D spawning (capsules, movement, net wiring) is done by main.ts using the
// session this hands back — this file only owns DOM.
import { BODY_COLORS } from '../../shared/constants';
import type { CharacterConfig, PlayerInfo, Progression, WorldState } from '../../shared/protocol';
import { Connection } from '../net/connection';
import { getStoredToken, keepSessionAlive, storeSession, type OwnConnState } from '../net/session';
import { Game } from '../game/Game';

const RECENT_ROOMS_KEY = 'willowmere:recentRooms';
const NAME_KEY = 'willowmere:name';
const RECENT_ROOMS_MAX = 5;

export interface LobbySession {
  conn: Connection;
  code: string;
  you: PlayerInfo;
  peer: PlayerInfo | null;
  world: WorldState;
  prog: Progression;
  name: string;
  character: CharacterConfig;
}

interface RecentRoom {
  code: string;
  ts: number;
}

function loadRecentRooms(): RecentRoom[] {
  try {
    const raw = localStorage.getItem(RECENT_ROOMS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveRecentRoom(code: string): void {
  const rooms = loadRecentRooms().filter((r) => r.code !== code);
  rooms.unshift({ code, ts: Date.now() });
  localStorage.setItem(RECENT_ROOMS_KEY, JSON.stringify(rooms.slice(0, RECENT_ROOMS_MAX)));
}

export function mountLobby(uiRoot: HTMLElement, game: Game, onSession: (session: LobbySession) => void): void {
  const root = document.createElement('div');
  root.className = 'lobby';
  uiRoot.appendChild(root);

  const title = document.createElement('div');
  title.className = 'lobby-card';
  root.appendChild(title);

  const heading = document.createElement('h1');
  heading.className = 'lobby-title';
  heading.textContent = 'Willowmere';
  const sub = document.createElement('p');
  sub.className = 'lobby-subtitle';
  sub.textContent = 'a tiny world for two';
  title.appendChild(heading);
  title.appendChild(sub);

  const nameLabel = document.createElement('label');
  nameLabel.className = 'lobby-label';
  nameLabel.textContent = 'Your name';
  const nameInput = document.createElement('input');
  nameInput.className = 'lobby-input';
  nameInput.maxLength = 12;
  nameInput.placeholder = 'Willow';
  nameInput.value = localStorage.getItem(NAME_KEY) ?? '';
  nameLabel.appendChild(nameInput);
  title.appendChild(nameLabel);

  const errorText = document.createElement('p');
  errorText.className = 'lobby-error';
  title.appendChild(errorText);

  const createBtn = document.createElement('button');
  createBtn.className = 'lobby-btn lobby-btn-primary';
  createBtn.textContent = 'Create a room';
  title.appendChild(createBtn);

  const divider = document.createElement('div');
  divider.className = 'lobby-divider';
  divider.textContent = 'or';
  title.appendChild(divider);

  const joinRow = document.createElement('div');
  joinRow.className = 'lobby-join-row';
  const codeInput = document.createElement('input');
  codeInput.className = 'lobby-input lobby-code-input';
  codeInput.placeholder = 'CODE';
  codeInput.maxLength = 5;
  const joinBtn = document.createElement('button');
  joinBtn.className = 'lobby-btn';
  joinBtn.textContent = 'Join with code';
  joinRow.appendChild(codeInput);
  joinRow.appendChild(joinBtn);
  title.appendChild(joinRow);

  const recent = loadRecentRooms();
  if (recent.length > 0) {
    const recentLabel = document.createElement('p');
    recentLabel.className = 'lobby-label';
    recentLabel.textContent = 'Recent rooms';
    title.appendChild(recentLabel);

    const recentList = document.createElement('div');
    recentList.className = 'lobby-recent-list';
    for (const r of recent) {
      const chip = document.createElement('button');
      chip.className = 'lobby-chip';
      chip.textContent = r.code;
      chip.addEventListener('click', () => {
        codeInput.value = r.code;
        attemptJoin();
      });
      recentList.appendChild(chip);
    }
    title.appendChild(recentList);
  }

  codeInput.addEventListener('input', () => {
    codeInput.value = codeInput.value.toUpperCase().replace(/[^A-Z]/g, '');
  });

  let busy = false;

  function setError(text: string): void {
    errorText.textContent = text;
  }

  function setBusy(v: boolean): void {
    busy = v;
    createBtn.disabled = v;
    joinBtn.disabled = v;
    createBtn.textContent = v && pendingKind === 'create' ? 'Creating…' : 'Create a room';
    joinBtn.textContent = v && pendingKind === 'join' ? 'Joining…' : 'Join with code';
  }

  let pendingKind: 'create' | 'join' | null = null;

  function currentName(): string {
    const name = nameInput.value.trim().slice(0, 12);
    return name || 'Friend';
  }

  function attemptCreate(): void {
    if (busy) return;
    const name = currentName();
    localStorage.setItem(NAME_KEY, name);
    setError('');

    const cardEl = root.querySelector('.lobby-card') as HTMLDivElement;
    if (cardEl) cardEl.style.display = 'none';

    import('./creator').then(({ mountCreator }) => {
      mountCreator(uiRoot, game, (character) => {
        if (cardEl) cardEl.style.display = 'flex';
        pendingKind = 'create';
        setBusy(true);

        const conn = new Connection();
        const unsub = conn.onMessage((msg) => {
          if (msg.t === 'room_created') {
            unsub();
            saveRecentRoom(msg.code);
            storeSession(msg.code, msg.token, msg.you.id);
            enterRoom({ conn, code: msg.code, you: msg.you, peer: null, world: msg.world, prog: msg.prog, name, character });
          } else if (msg.t === 'join_error') {
            unsub();
            setBusy(false);
            setError(errorForReason(msg.reason));
            conn.close();
          }
        });
        conn.connect();
        const offStatus = conn.onStatus((status) => {
          if (status === 'open') {
            offStatus();
            conn.send({ t: 'create_room', name, character });
          }
        });
      }, () => {
        if (cardEl) cardEl.style.display = 'flex';
      });
    });
  }

  function attemptJoin(): void {
    if (busy) return;
    const code = codeInput.value.trim().toUpperCase();
    if (code.length !== 5) {
      setError('Room codes are 5 letters.');
      return;
    }
    const name = currentName();
    localStorage.setItem(NAME_KEY, name);
    setError('');

    const cardEl = root.querySelector('.lobby-card') as HTMLDivElement;
    if (cardEl) cardEl.style.display = 'none';

    import('./creator').then(({ mountCreator }) => {
      mountCreator(uiRoot, game, (character) => {
        if (cardEl) cardEl.style.display = 'flex';
        pendingKind = 'join';
        setBusy(true);

        const conn = new Connection();
        const unsub = conn.onMessage((msg) => {
          if (msg.t === 'joined') {
            unsub();
            saveRecentRoom(msg.code);
            storeSession(msg.code, msg.token, msg.you.id);
            enterRoom({ conn, code: msg.code, you: msg.you, peer: msg.peer, world: msg.world, prog: msg.prog, name, character });
          } else if (msg.t === 'join_error') {
            unsub();
            setBusy(false);
            setError(errorForReason(msg.reason));
            conn.close();
          }
        });
        conn.connect();
        const offStatus = conn.onStatus((status) => {
          if (status === 'open') {
            offStatus();
            conn.send({ t: 'join_room', code, name, character, token: getStoredToken(code) });
          }
        });
      }, () => {
        if (cardEl) cardEl.style.display = 'flex';
      });
    });
  }

  createBtn.addEventListener('click', attemptCreate);
  joinBtn.addEventListener('click', attemptJoin);
  codeInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') attemptJoin();
  });
  nameInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') attemptCreate();
  });

  function enterRoom(session: LobbySession): void {
    root.remove();
    mountInRoomChrome(uiRoot, session);
    onSession(session);
  }
}

function errorForReason(reason: 'not_found' | 'full' | 'bad_input'): string {
  switch (reason) {
    case 'not_found':
      return "That code didn't turn up a room. Double-check it?";
    case 'full':
      return "That room's already got two friends in it.";
    case 'bad_input':
      return 'Give yourself a name first.';
    default:
      return 'Something went sideways. Try again?';
  }
}

// Room-code banner + pause overlay, shown for the rest of the session.
function mountInRoomChrome(uiRoot: HTMLElement, session: LobbySession): void {
  const banner = document.createElement('div');
  banner.className = 'room-banner';
  const bannerCode = document.createElement('span');
  bannerCode.className = 'room-banner-code';
  bannerCode.textContent = session.code;
  const bannerHint = document.createElement('span');
  bannerHint.className = 'room-banner-hint';
  bannerHint.textContent = 'share this with your favorite person';
  banner.appendChild(bannerCode);
  banner.appendChild(bannerHint);
  uiRoot.appendChild(banner);

  // Cozy overlay: shown only when OUR connection is fine but the partner's
  // seat is vacant. Never shown for our own connection trouble — that gets
  // the small neutral indicator below instead (see GDD "Networking & UX
  // rules": don't dress up a technical problem as a wholesome one).
  const overlay = document.createElement('div');
  overlay.className = 'pause-overlay';
  overlay.hidden = true;
  const overlayText = document.createElement('p');
  overlayText.className = 'pause-overlay-text';
  overlay.appendChild(overlayText);
  uiRoot.appendChild(overlay);

  // Small, unobtrusive own-connection indicator.
  const connChip = document.createElement('div');
  connChip.className = 'conn-status-chip';
  connChip.hidden = true;
  uiRoot.appendChild(connChip);

  let peerName = session.peer?.name ?? 'your favorite person';
  let worldPaused = session.world.paused;
  let ownState: OwnConnState = 'ok';

  function setOverlayText(): void {
    overlayText.textContent = `Waiting for ${peerName} under the willow tree…`;
  }
  setOverlayText();

  function render(): void {
    if (ownState === 'kicked') {
      connChip.hidden = true;
      overlay.hidden = false;
      overlayText.textContent = 'This room is now open in another window.';
      return;
    }
    if (ownState === 'lost') {
      connChip.hidden = true;
      overlay.hidden = false;
      overlayText.textContent = "Couldn't reconnect to the room. Refresh to try again.";
      return;
    }
    if (ownState === 'reconnecting') {
      connChip.hidden = false;
      connChip.textContent = 'Reconnecting…';
      overlay.hidden = true; // don't show the cozy partner-waiting text for our own hiccup
      return;
    }
    connChip.hidden = true;
    setOverlayText();
    overlay.hidden = !worldPaused;
  }

  session.conn.onMessage((msg) => {
    if (msg.t === 'world') {
      worldPaused = msg.world.paused;
      render();
    } else if (msg.t === 'peer_joined') {
      peerName = msg.peer.name;
      render();
    } else if (msg.t === 'peer_left') {
      render();
    } else if (msg.t === 'joined' && msg.code === session.code) {
      if (msg.peer) peerName = msg.peer.name;
      worldPaused = msg.world.paused;
      render();
    }
  });

  // Session-owning reconnect layer: resends join_room with our saved token
  // on every socket reopen, retries through transient join_error (server
  // mid-restart, zombie socket not reaped yet) instead of stranding us on a
  // room-less open socket, and only gives up after a sustained window.
  const reconnect = keepSessionAlive(session.conn, session.code, session.name, session.character);
  reconnect.onOwnState((state) => {
    ownState = state;
    render();
  });

  render();
}
