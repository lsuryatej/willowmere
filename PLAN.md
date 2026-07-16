# Willowmere — implementation plan
Read GDD.md first. This file defines architecture, file ownership, phases, and the testing contract.

## Stack
- **TypeScript everywhere.** Client: Vite + Three.js (procedural geometry only, zero external assets). Server: Node + `ws`. Runner: bun (npm-compatible).
- One package. `src/client`, `src/server`, `src/shared`. UI is a DOM overlay (plain CSS in `src/client/ui/styles.css`), not in-canvas.
- Scripts: `bun run dev` (client+server via concurrently), `dev:client` (vite, port 5173), `dev:server` (tsx watch, ws on 8787), `typecheck`, `build`.

## Hard rules for all implementers
1. `src/shared/protocol.ts` and `src/shared/constants.ts` are the contract. Extend them if needed; never fork their concepts locally. Zone coordinates, palette, species, timing constants all live in constants.
2. No emojis in code, UI text, or content. No pure `#000`/`#fff`. Use `PALETTE` from constants.
3. No external assets, CDNs, or new heavyweight deps. Characters/props are Three.js primitives; audio is WebAudio synthesis.
4. Failure states must be funny, never blocking (see GDD pillars).
5. `bun run typecheck` must pass before you finish. Do not start dev servers or browsers yourself; the orchestrator verifies runtime.
6. Own only your phase's files (listed below). If you must touch a shared file (`Game.ts`, `main.ts`), only add registrations/wiring, never restructure.
7. Match existing code style; comments only for non-obvious constraints.

## Architecture
- **Server** (`src/server/`): `index.ts` (ws listener, message routing), `room.ts` (room lifecycle, 2-player cap, pause/resume, 10Hz world tick: clock + weather + NPC schedule state), `persistence.ts` (JSON per room code under `src/server/data/`, gitignored; save on change, debounced).
- **Client net** (`src/client/net/`): `connection.ts` (connect, reconnect w/ backoff, typed send/receive), `remoteState.ts` (interpolation buffer for partner transform, 100ms delay, 250ms extrapolation cap).
- **Game loop** (`src/client/game/Game.ts`): owns scene/camera/renderer/clock, `systems: GameSystem[]` updated per frame. Systems register in `main.ts`.
- **Determinism**: decoration scatter (flowers/grass/trees) is seeded (seed comes from server on join) so both clients render an identical world.
- **Events**: all interactions are `EventMsg` over ws (reliable, ordered by TCP). Server validates lightly (e.g. both players actually near the crank) and rebroadcasts + mutates world/progression state.

## Phases

### Phase 0 — scaffold (orchestrator) DONE when: typecheck passes, vite build passes, server boots.
Docs, package.json, configs, shared contract, Game skeleton, stub server.

### Phase 1 — networking + rooms (agent: sonnet)
Owns: `src/server/**`, `src/client/net/**`, title-screen room flow in `src/client/ui/lobby.ts`.
Deliver: create/join with 5-letter codes (unambiguous alphabet), both players see each other's cube-placeholder move smoothly (interp), pause-on-disconnect overlay + resume, persistence round-trip (join same code later → state restored), world clock/weather broadcast.
Include `scripts/nettest.mjs`: headless node script that spawns two ws clients, creates/joins a room, exchanges state, asserts pause on disconnect. Exit 0 on pass.

### Phase 2 — world + atmosphere (agent: sonnet)
Owns: `src/client/world/**`.
Deliver: terrain with gentle hills + all GDD zones at constants' coordinates, river (animated shader-ish material fine), bridge (static raised state for now), village buildings + shared cottage, forest, campfire hill, floating island, seeded decoration scatter, sky gradient + sun/moon + day/night driven by server clock (fallback local clock if offline), weather particles (petals/rain/fog), fireflies + lantern glow at night, grass sway. Target 60fps: instanced meshes for scatter, merged geometry for static props.

### Phase 3 — characters + movement + emotes (agent: sonnet)
Owns: `src/client/entities/**`, `src/client/systems/{input,camera,movement,emotes}*`, character creator UI in `src/client/ui/creator.ts`.
Deliver: 6 species builders, customization + creator screen, movement per GDD feel targets (accel, coyote time, squash/stretch, lean), follow camera, procedural idle/run/jump animation, emote wheel + solo emotes, paired emote request/accept flow synced over net, chat bubbles, remote partner rendered as their actual character with animation state sync.

### Phase 4 — co-op activities + interaction framework (agent: sonnet)
Owns: `src/client/systems/{interaction,coop}*`, activity implementations, server-side event validation additions in `room.ts` (additive only).
Deliver: proximity prompt system, then every activity in the GDD catalog table, with the listed funny failures. Simultaneity via 500ms server-side windows. Bridge/flower states persist. Photo mode + scrapbook data capture.

### Phase 5 — NPCs + quests + progression (agent: sonnet; dialogue/content data files: haiku)
Owns: `src/client/npc/**`, `src/client/ui/{dialogue,questlog,scrapbook}*`, server NPC/quest state (additive).
Deliver: 5 NPCs per GDD (schedules, moods, memory flags, quests, ambient pair chatter), notice-board daily requests, stickers, Fen's shop, unlock flow, scrapbook UI with synced page turns, cottage decorating mode.

### Phase 6 — audio + menus + polish (agent: haiku, sonnet fallback)
Owns: `src/client/audio/**`, `src/client/ui/{title,pause,settings}*`, HUD polish.
Deliver: generative piano + reactive layers per GDD, all UI screens styled (pastel, rounded, SVG icons), settings (volume, music toggle, camera sensitivity), quest toasts, milestone auto-photos.

## Testing contract (token-smart)
**Orchestrator verifies after each phase (cheap):** `bun run typecheck`, `vite build`, server boot, `scripts/nettest.mjs`, one browser boot with console-error check, ONE screenshot per visual phase, a two-tab connect smoke test via JS console (no screenshots).
**User verifies (cheap for a human, expensive for tokens):** movement/camera FEEL, every paired emote and co-op activity in two windows side by side, latency feel with a real remote partner, audio vibe, "does it make you smile". A per-phase manual checklist is appended to CHECKLIST.md as phases complete.

## Roadmap after slice (not now)
More biomes (pumpkin village, crystal cave, snowy mountains, beach, bamboo forest, swamp, harbor, tree village), pets, tandem bicycle, kites, snowmen, murals, festivals/seasonal events, gliding, giant creature ferry, mobile/gamepad support.
