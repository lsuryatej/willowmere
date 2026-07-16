# Willowmere — a tiny world for two
Game design document. This is the source of truth for gameplay. PLAN.md covers implementation phases.

## Vision
A 2-player online cooperative cozy game. No combat, no timers, no failure punishment. Every activity needs light coordination or communication. Sessions should end with "I'm glad we played together." Tone: Studio Ghibli x Animal Crossing x It Takes Two, much simpler.

## Pillars (tie-breakers for every design decision)
1. **Together by design** — every mechanic is better (or only possible) with the partner.
2. **Failure is funny, never punishing** — a "failed" attempt produces a cute/comedic outcome and you keep going.
3. **The world is alive without you** — NPCs have routines and talk to each other whether or not players watch.
4. **Small warm moments over big content** — a shared umbrella beats a new dungeon.

## The vertical slice: Willowmere Valley
One interconnected 220x220m map (zone coordinates live in `src/shared/constants.ts`, the single source of truth):
- **Village plaza** (center): bakery, 3 cottages, the players' shared cottage, notice board, well.
- **Blossom meadow** (west): flowers everywhere, the Giant Flower, seesaw, flower-crown patch.
- **River** (north-south, east of village): two-crank bridge, rowboat dock, fishing spots, Puddle's nest.
- **Whisper forest** (north): tall pastel trees, honey tree, Fen's mushroom stall, fireflies at night.
- **Campfire hill** (southeast): campfire, log benches, Ember the dragon, best sunset view.
- **Floating island** (above meadow, ~25m up): picnic spot, rare flowers, reached by co-op only (seesaw launch or bloomed Giant Flower bounce; first player up drops a vine ladder for the partner).

Future biomes (roadmap only, not in slice): pumpkin village, crystal cave, snowy mountains, beach, bamboo forest, enchanted swamp, cozy harbor, giant tree village.

## Characters
Players are chibi creatures built from primitives (no external assets — everything procedural):
- Species: bear, rabbit, fox, cat, capybara, red panda (distinct ear/tail/snout geometry per species).
- Customization at first join: species, body color (pastel palette), belly/accent color, one accessory (none / scarf / flower / round glasses).
- Names are chosen by players (max 12 chars).

### Movement (feel targets)
- WASD run relative to camera, ~6 m/s; slight acceleration/decel, character leans into turns.
- Space jump with squash-and-stretch; coyote time 120ms; landing puff particle.
- Hold Shift = "frolic": +15% speed, hop-skip animation, tiny sparkle trail. It's a mood, not a sprint.
- Third-person follow camera: mouse-drag orbit, wheel zoom (3–10m), soft lag/damping. Never jerky.
- Procedural animation: idle breathing, ear wiggles, tail sway, run bob, blink.

### Emotes & partner interactions
- Q opens emote wheel: wave, dance, sit, cheer, sleep, shrug, heart-hands, cry-laugh.
- **Paired emotes** (press E near partner → choose): hug, high-five, hold hands (walk linked until either jumps), piggyback (carrier walks, rider waves), head-pat, share umbrella (auto-offered in rain), sit-together on benches.
  Flow: initiator picks → partner sees "Luna wants a hug — press E" → both play the synced animation. Declining is just walking away; no rejection UI.
- Enter = chat with speech bubble above head. 1–4 = quick emotes.
- P = photo mode (frames both players, saves to scrapbook).

## Co-op activity catalog (all in slice)
Every activity states its coordination requirement and its "funny failure".

| Activity | How it works | Coordination | Funny failure |
|---|---|---|---|
| Heavy carry (benches, furniture, giant pumpkin) | Both press E on opposite ends; object follows midpoint of players at reduced speed | Move in the same direction, agree on destination | Drift too far apart → object stretches cartoonishly, "boing", both plop down |
| Two-crank bridge | One crank per river bank; both hold E ~3s to lower bridge (persists once lowered) | Be in two places, act simultaneously | Cranking alone makes sad ratchet clicks and the bridge wobbles teasingly |
| Rowboat | Both sit in; each player's Space = one oar stroke; alternate rhythm to go straight, one-sided rowing turns | Rhythm and steering by voice/chat | Spinning in circles, ducks judge you |
| Giant Flower | Both hold E on two watering spots simultaneously for 3s → flower blooms into a bounce platform up to the floating island | Simultaneous action (500ms tolerance) | Solo watering makes the flower sneeze pollen on you |
| Synchronized fishing | Both cast at a glowing spot; bobber dips; both press within 400ms of each other = rare fish; solo press still lands a common fish | Timing together | Way-off timing hooks a boot or a very smug frog |
| Campfire | Sit (E) near fire; hold E to roast marshmallow, release when golden | Sharing the moment; one can fan flames while other roasts | Overheld marshmallow ignites dramatically; character eats it anyway, face covered in soot |
| Sleep at campfire | Both idle-sit 10s → doze with Zzz; time fast-forwards to morning | Both must settle down | One player fidgeting keeps waking the other (ear twitch) |
| Seesaw launch | One stands on seesaw end, other jumps from the ledge above onto the free end → launches partner up to the floating island | Aim and trust | Bad aim = gentle cartwheel into a flower bed, petals everywhere |
| Duckling herding | Puddle's 4 ducklings scatter; they waddle away from a single player but funnel forward when flanked from two sides | Positioning as a pair | Solo herding = ducklings orbit you mockingly |
| Flower crowns | Both pick 3 flowers in the meadow patch, meet, E to weave → each wears the crown made from the OTHER player's flowers | Gathering + exchange ritual | — (pure wholesome) |
| Village cleanup (daily) | Leaves/branches spawn after windy nights; heavy piles need the two-person carry | Splitting responsibilities | — |
| Notes | Write a note (small text) and pin it anywhere in the world; partner finds it later | Async communication | — |

## NPCs (5 in slice)
Shared NPC model: **schedule** (waypoints per time-of-day), **mood** (happy/worried/sleepy/shy — affects dialogue + animation), **memory flags** (persisted per room, gate dialogue variants), **quest hook**, **ambient chatter** (when two NPCs' schedules overlap, they exchange speech bubbles from a pair-specific line pool).

1. **Maple** — badger baker. Routine: bakery dawn→plaza noon→home dusk. Daily quest: forgot one ingredient (rotates: meadow berries / forest honey / dew from the Giant Flower — dew requires the co-op watering first). Memory: counts helps; after 3, calls players "the cinnamon twins" and gifts chef hats.
2. **Puddle** — anxious duck. Ducklings scatter most mornings (herding quest above). Mood swings frantic→grateful. Remembers WHICH player found the last duckling and favors them with follows.
3. **Fen** — shy mushroom merchant in the forest. Hides in their cap if anyone RUNS within 8m; approach walking to browse the shop (decorations/furniture, priced in stickers). Memory: after 3 calm visits, opens the "rare shelf" and starts telling terrible mushroom puns.
4. **Ember** — small sleepy dragon on campfire hill. Sleeps all day; snores emit periodic gusts that comically shove nearby players. Wakes at dusk. If both players dance (emote) in front of him, he happy-puffs and lights the campfire + every village lantern for the night. Remembers the first emote ever performed at him and occasionally mimics it.
5. **Grandma Juniper** — knits on her porch, plaza-adjacent. Asks for specific flower colors to dye yarn; reward: matching scarves for both players (first shared cosmetic). Ambient gossip about other NPCs ("Fen said three whole words to me today. Big day.").

Scripted ambient pairs: Maple brings Ember a pie at dusk; Puddle chases Fen at random (Fen hides, Puddle apologizes); Juniper waves at everyone who passes.

## World systems
- **Day/night**: 20-minute full cycle, server-authoritative clock. Sun/moon directional light, sky gradient (dawn peach → day blue → dusk rose → night deep indigo), warm windows + lanterns at night, fireflies in forest.
- **Weather** (server-rolled, changes every 3–6 min): clear / petal-breeze (drifting blossom particles) / rain (umbrella emote unlocks contextually, NPCs shelter, rain audio layer) / soft fog. Windy night → next-day cleanup piles.
- **Everything feels alive**: grass sways, butterflies/birds ambient, chimney smoke, water shimmer.

## Progression (shared, saved per room code)
- **Stickers** are the only currency, earned from quests, daily notice-board requests (2/day, template-generated: deliver / water / find / decorate), and first-time activity completions.
- Unlocks: cosmetics (hats, scarves, glasses), furniture + decorations for the shared cottage (free-place decorating mode inside), emotes, music variations for the cottage gramophone. **No weapons exist.**
- **Scrapbook**: auto-photos at milestone moments (first hug, flower bloom, first fish, dragon lighting) + manual P photos; page notes; viewable by both simultaneously (synced page turns).

## Audio
Procedural WebAudio (no assets): generative soft piano (pentatonic, sparse, slow), warm pad. Reactive layers: rain adds gentle rhodes + rain noise; night adds crickets + slower tempo; campfire adds crackle. Master volume + music toggle in settings.

## Networking & UX rules
- Exactly 2 players. One hosts → gets a 5-letter room code → shares it; friend joins from anywhere.
- WebSocket relay server, server-authoritative for: clock, weather, NPC state, quest/progression state, persistence. Player movement is client-authoritative, relayed at 15Hz, remote player interpolated (100ms buffer, 250ms max extrapolation). All "simultaneous" checks use ≥500ms tolerance windows to be latency-friendly.
- Disconnect → world pauses (clock stops, soft vignette, "Waiting for <name> under the willow tree…"), resumes on reconnect to same code. Progression saved server-side per room code (JSON), plus recent-rooms list client-side.
- Solo in room: you can walk around and chat with NPCs, but co-op tasks show "you'll need your favorite person for this."

## UI (DOM overlay, not in-canvas)
Screens: title (Create room / Join with code / recent rooms) → character creator → game HUD (context prompt, sticker count, clock/weather chip, chat, emote wheel, quest toasts) → pause menu (settings, scrapbook, controls). Pastel, rounded, generous whitespace, no emojis anywhere (custom SVG icons only), no pure black/white.
