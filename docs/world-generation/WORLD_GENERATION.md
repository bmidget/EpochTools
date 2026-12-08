# World Generation Reference

> **Source of truth:** this document together with `data/master/BaseCampaign/world-rules.json`, implemented by the **World Generator** app (`npm run dev:world-gen`, `packages/world-gen/src/worldGen.ts`). Sections 1–5 are the original description of the EpochDeckbuilder `WorldGenerator`; section 6 records how EpochTools implements it and the decisions it made where the original is silent.

This document defines how **EpochDeckbuilder** currently generates an overworld from a campaign's JSON data and a deterministic `worldSeed`. It serves as the baseline specification for the overworld layout, content placement, authored stages/monuments, towns, and progression validation.

---

## 1. High-Level Pipeline

World generation runs deterministically from `RunState.worldSeed` in two passes (`WorldGenerator.GenerateWorld`):

1. **Pass 1 — Macro Terraced Layout (`StageLayout`)**
   - Builds `5` horizontal terrace rows (`row 0` at the south/bottom → `row 4` at the north/top).
   - Places one **main stage** per row, snaking left/right and climbing north through **passages** (portal ramps between rows).
   - Places **side pocket** stages on overhanging space above/below long rows, plus optional dead-end zones.
2. **Pass 2 — Content, Towns, Stages & Monuments**
   - Distributes active **biomes** along the main travel spine.
   - Assigns guaranteed anchors (`Start`, `Boss`, static `Combat` zones, `Town` gates) and branch content (`Treasure`, `Field`, key-gated `Obstacles`).
   - Groups each stage into a **`StageCluster`** connected by directional **`StagePortal`s**.
   - Assigns authored **Monuments** and **Area Stages** (`stages/*.json`) to eligible clusters.
   - Runs a reachability simulation (`VerifyProgression`) to guarantee zero soft-locks.

---

## 2. Macro Layout & Sizing Constants

| Parameter | Value | Purpose |
| --- | --- | --- |
| `RowCount` | `5` | Number of terrace rows (`0` = Start row, `4` = Boss row) |
| `StageDepth` | `12 u` | Standard Z-depth of a procedural side-scrolling terrace strip |
| `ShortRowZones` | `2` | Route zones on alternating short middle rows |
| `LongRowZones` | `4` | Route zones on alternating long middle rows (creates overhangs for pockets) |
| `ZoneMinWidth` / `ZoneMaxWidth` | `11 u` – `26 u` | Width range for normal zones |
| `BossZoneWidth` | `28 u` | Width of the top-row Boss zone |
| `EdgeMargin` | `5.5 u` | Minimum clearance from chokepoint edges for passages, gates, and spawns |
| `StageGap` | `10 u` | Minimum solid rock gap between two stages on the same row |
| `PocketsMin` / `PocketsMaxExclusive` | `2` – `3` (`12` attempts) | Target number of side pocket stages per world |
| Target Walkable Area | `~3,600–4,400 u²` | Overall overworld footprint |

- **Staggered Rows:** Between `row 0` and `row 4`, short rows (`2` zones) alternate with long rows (`4` zones). This naturally creates open space above/below long rows where side pockets attach via north/south passages.
- **Passages & Portals:** Passages connecting two distinct `StageCluster`s become directional `StagePortal`s (`PortalDirection.North`), triggering a cluster transition when traversed.

---

## 3. Biomes, Route Content & Key-Gating

- **Biomes:** Active biomes from the run (e.g., `fire_mountain`, `forest`, `tundra`, `desert`) are mapped sequentially along the main spine from `Start` (`row 0`) to `Boss` (`row 4`).
- **Guaranteed Anchors:**
  - **Start Room:** First zone of `row 0`.
  - **Boss Room:** Final zone of `row 4`.
  - **Static Combat Zones:** `2` route zones with a standing enemy (one early, one late). Roaming enemies are spawned separately by the scene controller.
- **Branches & Obstacles:**
  - Dead-end branches and side pockets receive `Treasure` (key/reward items) or `Field` rooms.
  - Locked **obstacles** are only placed across branch entrances/passages when their required key tag is obtainable earlier in the world graph.
- **Progression Verification (`VerifyProgression`):**
  - Simulates walking from `Start`, collecting all reachable key items, unlocking matching obstacles, and repeating until fixed-point.
  - Every room (including all towns and the Boss) must be reachable; any unreachable room logs a soft-lock error.

---

## 4. Towns

- **3 Towns per World:** Placed behind back-wall `TownGateLayout`s on route zones (e.g., starting town on `row 0` Start, mid-world town, late-world ruined/inactive town).
- **Authored 2D Town Layouts (`towns/<id>.json`):**
  - Loaded from `StreamingAssets/Campaigns/<Campaign>/towns/*.json` (e.g., `canopy_hearth`, `cinder_watch`, `rime_outpost`, `sun_dune_oasis`).
  - Matched to a town gate by `townId`, layout `id`, or `biomeId`.
  - Deterministically rolled via `TownRules.RollTown(layout, stageDefs, seed)` (resolving optional buildings, mutually exclusive NPC `group` spots, and `required`/`chance`/`weight` rules), with optional left↔right mirroring (`TownRules.MirrorTown`).

---

## 5. Authored Stages & Monuments

Authored 3D stages and monuments are loaded from `stage-definitions.json` and `stages/*.json` (currently filtered to `kind == "area"` and `status == "production"`; caves and building interiors are deferred).

### 5.1 Cluster Assignment Rules
1. **Monuments (`isMonument: true`):**
   - Up to `4` unique monuments are rolled per world.
   - **Priority:** Side pocket clusters first, then mid-world clusters by row.
   - **Exclusions:** Never placed on the `Start` cluster or `Boss` cluster.
   - **Biome Matching:** Prefers a monument whose `biomeId` matches the cluster's biome (falls back to any unused monument if none match).
2. **Regular Area Stages (`isMonument: false`):**
   - Remaining unused production `area` stages are assigned to remaining non-start, non-boss clusters, preferring matching `biomeId`.

### 5.2 Deterministic Resolution & Rules
Each assigned stage is resolved via `StageRules.Resolve(stage, defs, clusterSeed, mirror)`:
- **Scale:** `1 brick = 1.2` world units (`StageRules.BrickSize = 1.2f`, matching 1-brick jump clearance).
- **Mirroring:** ~50% chance to flip E↔W (`StageRules.MirrorStage`) when `canBeMirrored !== false` (north never swaps with south).
- **Variation:** `StageRules.VaryStage` applies seeded variation respecting `layers.locks` (`#`), `locked: true`, `variation.allow`, and `variation.strength`.
- **NPCs & Foliage:** `StageRules.RollNpcs` resolves `npc_anchor` groups/weights; `StageRules.BuildFoliagePreview` populates random foliage while avoiding water, `avoidTerrain`, overlays, objects, connectors, entrances (+2 cells), and `keep_clear` zones.
- **Safety & Enemy Rules:** `monument.isSafeHaven`, `monument.allowRoamingEnemies == false`, and `no_enemies` hotspots suppress combat and roaming enemy spawns in that cluster.

### 5.3 Isolated Island Footprints & Camera
Because authored stages and monuments (`34×22` to `56×36` bricks → ~`41u × 26u` to `67u × 43u`) are much larger and deeper in Z than the `12u` procedural terrace strips:
- Each authored cluster is placed on its own **isolated diorama island origin** (`AuthoredOrigin`, without distorting procedural row Z-pitch) with JSON-matched `AuthoredBounds` (`width * 1.2` × `depth * 1.2`).
- Entering a `StagePortal` into an authored cluster teleports the player to `AuthoredEntrySpawn` (derived from `stage.entrances[]`).
- The camera switches from the standard locked-Z side-scrolling rail to a **2D bounded camera** (`MinX..MaxX`, asymmetric `MinZ..MaxZ` insets for the pitched 2.5D frustum) with **standing-floor Y tracking** (ignoring upward jump arcs, tracking downward immediately on ledge drops).
- `StageBackdropGenerator` scales behind `AuthoredZMax` across the full authored width, and `OverworldMinimap` normalizes the player's island coordinates back onto the cluster's minimap footprint.

---

## 6. EpochTools Reference Implementation (source of truth)

The **World Generator** (`npm run dev:world-gen` → http://127.0.0.1:4107, `packages/world-gen/`) generates worlds
from this document (🛠 Generate) and plays them (▶ What can I do now, section 6.4). It is the reference
implementation from now on.

- **Rules:** `data/master/BaseCampaign/world-rules.json` holds every constant (edit it in the tool's Rules tab).
  - Each rule is documented in `worldRuleSpecs()`.
  - Each is marked **spec** (from sections 1–5) or **tool decision** (the original is silent, so EpochTools chose).
- **Generator:** `packages/world-gen/src/worldGen.ts`. It is pure and deterministic: every step draws from its own
  seeded stream (`<seed>|layout|<attempt>`, `|pockets`, `|biomes`, `|gate|<role>`, `|town|<role>`,
  `|cluster|<id>`, `|combat`, `|content`, `|obstacles`), so one rule change does not reshuffle unrelated steps.
- **Random numbers:** FNV-1a + Mulberry32, bit-identical to `SeedUtility` (`shared/src/loader.ts`).
- **Inputs:** `packages/world-gen/src/worldStore.ts` builds them from:
  - `epochs.json` (biomes), `manifest.json` (`activeBiomeCount`);
  - `items.json` (key items = items with an `overworldKeyTag`);
  - `towns.json` + `towns/*.json` (2D layouts);
  - `stages/*.json`, `monuments.json` (safety and scenarios);
  - `placeables/` (obstacle visuals).

### 6.1 Steps, in order (each one writes to the world's `trace`)

1. **Layout** (Pass 1). Up to `layoutAttempts` tries, each one building:
   - **Rows:** `rowCount` rows with `rowZones[r]` zones each. Widths are uniform in `zoneMin…zoneMaxWidth`; the
     last zone of the last row is `bossZoneWidth`.
   - **Snaking:** even rows run west → east, odd rows east → west.
   - **Passages:** a row's first zone sits over the passage from the row below, with the passage `edgeMargin` inside
     both zones. The exit passage lies within 3 u of the row's outer end, still inside the margin.
   - **Dead ends:** each row after row 0 grows one at its arrival end with `deadEndChance`.
   - **Side pockets:** the target is a seeded integer in `[pocketsMin, pocketsMaxExclusive)`, with up to
     `pocketAttempts` attempts. Each attempt picks a long row and a side (above / below) and computes the **free
     intervals** on that band (every stage widened by `stageGap`). It then places the pocket in a free interval
     over a route zone of the long row, joined by a north / south passage `edgeMargin` inside both.
   - **Acceptance:** the walkable area (Σ zone width × `stageDepth`, pockets included) must be in `targetArea` and
     the pocket target must be met. Otherwise the layout is re-rolled, keeping the closest one.
2. **Biomes:** the campaign biomes are shuffled and the first `activeCount` (0 = manifest) are spread evenly along
   the spine. Dead ends and pockets take their attached zone's biome.
3. **Clusters:** one per row (the row's main stage, dead ends included) and one per pocket.
   - Start cluster = row 0; Boss cluster = the last row.
   - A cluster's biome is the one covering most of its width.
4. **Town gates** (`towns.gates`):
   - **Zone:** each gate takes the spine zone at `at` (share of the spine) — never the Boss zone, one gate per zone,
     nearest free zone otherwise.
   - **Position:** the gate x is seeded inside the margins, on the back wall.
   - **Town:** a `towns.json` town of the zone's biome, else the first unused town.
   - **Layout:** matched by `towns.match` (townId → layout id → biomeId).
   - **Build:** rolled with `rollTown(layout, seed = "<seed>|town|<role>")` (optional buildings, NPC groups /
     weights), props rolled with `rollTownProps`, mirrored with `towns.mirrorChance` (`mirrorTown`).

   The built layout is `towns[].resolved`, and `towns[].roll` explains every roll (`explainTownRoll`, which replays
   `rollTown` exactly — tested).
5. **Authored stages:**
   - **Eligible stages:** kind in `authored.kinds`, production only unless the preview toggle is on.
   - **Eligible clusters:** every cluster except Start and Boss; with `avoidTownClusters`, town clusters are excluded
     too. Pockets come first, then rows by index.
   - **Monuments:** up to `maxMonuments` (a shuffled pool), preferring the cluster's biome.
   - **Area stages:** then fill the remaining clusters the same way.
   - **Per stage:**
     - cluster seed `<seed>|cluster|<id>`;
     - mirror with `authored.mirrorChance` when `canBeMirrored`;
     - island bounds = bricks × `brickSize`;
     - entry spawn = the entrance on the side the portal arrives from (mirror-aware), else the first required
       entrance;
     - safety = `isSafeHaven`, `allowRoamingEnemies: false` or a `no_enemies` hot spot;
     - resolution = `varyStage`, `rollNpcs`, `foliagePreview` from the Stage Creator;
     - optional monument scenario, picked by weight.
6. **Static combat** (`anchors.combatZones`): each picks a free route zone in its `[from, to]` share of the spine.
   It never picks a town gate zone or a safe cluster, and falls back to any free route zone.
7. **NPCs** (`placeWorldNpcs`, `world.npcs`) — scattered by the existing rules, nothing invented:
   - **Towns:** every NPC place the town roll filled (`rollTown`: required / chance / group / weight) gets its NPC —
     the layout's named `npcId`, else an open place ("Townsfolk").
   - **Authored stages:** the NPC places the Stage Creator resolved for the placed stage (`rollNpcs`), with their
     `when` presence; a rolled monument scenario brings its `npcId`.
   - **Wanderers:** residents of campaign towns that are *not* in this world (shuffled, `<seed>|npcs`) fill the open
     places — stage places first, then town places. A campaign NPC stands in one place only.
8. **Branch content:**
   - Key items (shuffled) go to branch rooms (dead ends and pockets), or onto the route if there are more keys than
     branches.
   - Other branch rooms become Treasure with `treasureChance`, else Field.
9. **Obstacles:** each branch entrance tries a lock with `obstacleChance`. It tries each key (shuffled, never the
   branch's own key) and keeps the first one for which **VerifyProgression still reaches every room** — i.e. the key
   is obtainable earlier. The obstacle's look is the placeable whose interaction is `obstacle` with that
   `requiredKeyTag` (production preferred).
10. **Portals:** every passage between two clusters; `North` unless it leads to a pocket below (`South`).
11. **VerifyProgression:** BFS from Start over walk edges and passages. An obstacle opens once its key tag is held;
    keys are collected from reached rooms; the loop repeats until no new key appears (at most `maxIterations`).
    Each pass is recorded (`progression.iterations`: rooms reached, obstacles unlocked, keys collected).
12. **Checks** (`worldChecks`):
    - area;
    - row count;
    - pocket count;
    - Boss width;
    - zone widths;
    - stage gap per band;
    - passage edge margins;
    - towns with layouts;
    - monument count and never on Start / Boss;
    - combat count;
    - biome coverage;
    - no soft-locks.

    The Audit tab runs them over many seeds.

### 6.2 Tool decisions (confirm against the game)

| Rule | Decision | Why |
| --- | --- | --- |
| `layout.rowZones` | `[2, 4, 2, 4, 2]` | The original only says short and long middle rows alternate. |
| `layout.rowSpacing` | 6 u | Map coordinates only; the original has no rock between terraces. |
| `layout.deadEndChance` | 0.35 at each row's arrival end (rows 1…n) | Dead ends are only called "optional". Row 0 never gets one (Start stays the first zone). |
| `layout.layoutAttempts` | 24, acceptance includes pockets | Keeps area and pocket targets at 100 % over audits. |
| `towns.gates[].at` | 0 / 0.5 / 0.85 of the spine | The original names start, mid and late towns but no positions. |
| `towns.mirrorChance` | 0.5 | Mirroring is optional in the original; the chance is not given. |
| `authored.avoidTownClusters` | true | Otherwise a monument island would swallow a town gate. |
| `authored.rollScenarios` | true | EpochTools extension: the placed monument's scenario is part of the world. |
| `content.treasureChance` / `obstacleChance` | 0.5 / 0.6 | Not specified. |
| Entry spawn side | the portal's arrival side, mirror-aware | The original derives it from `stage.entrances[]` without saying which one. |
| Combat fallback | any free route zone when the range has none (e.g. a safe monument covers it) | Keeps 2 standing enemies per world. |
| NPC wanderers | residents of absent towns fill open NPC places (stages first) | The original does not place NPCs; this keeps every campaign NPC reachable in some world. |
| Landmark position | a biome's landmarks (`epochs.json` `landmarkIds`) stand in its first spine zone | `landmarkTransformations` give no position. |
| Entering a town | an explicit action (`visited:<townId>`) that its doors, perches, items and NPCs need | Towns are separate 2D scenes behind a gate. |
| Clearing an obstacle | an explicit action (`world:cleared:<edge>`) needing the key tag | VerifyProgression opens it as soon as the key is held; play makes the player do it. |

### 6.3 World JSON (`POST /api/world/generate`, Download JSON, `data/playground/worlds/<seed>.json`)

```jsonc
{
  "schemaVersion": 1, "generatorVersion": 2, "seed": "LOOP_1", "rulesHash": "…", "contentHash": "…",
  "biomes": [{ "id", "name", "color" }],                          // spine order, Start → Boss
  "rows": [{ "index", "kind": "short|long", "zoneCount", "dir": "east|west", "x0", "x1", "z0", "z1", "zones": [ids], "clusterId" }],
  "zones": [{ "id", "row", "band?", "index", "x0", "x1", "width", "z0", "z1",
              "role": "start|boss|route|dead_end|pocket", "onSpine", "spineIndex?", "attachedTo?", "clusterId", "biomeId",
              "content": [{ "kind": "start|boss|town|combat|key|treasure|field", "label", … }] }],
  "edges": [{ "id", "type": "walk|passage", "from", "to", "x?", "direction?": "north|south", "branch?", "portal?",
              "obstacle?": { "keyTag", "itemId", "placeableId" } }],
  "spine": [zone ids, Start → Boss],
  "clusters": [{ "id", "kind": "row|pocket", "zones", "biomeId", "bounds", "start?", "boss?", "town?", "safe?",
                 "authored?": { "stageId", "name", "isMonument", "monumentId", "why", "seed", "mirror", "bounds", "entry", "safe",
                                "scenario?", "resolution?": { "variation", "npcs", "foliage" } } }],
  "portals": [{ "id", "edgeId", "fromCluster", "toCluster", "direction": "North|South", "x" }],
  "towns": [{ "id", "role", "state": "active|ruined", "zoneId", "gateX", "townId", "layoutId", "matchedBy", "seed",
              "roll": { "buildings", "npcs" }, "props", "mirrored", "mirrorRoll", "resolved": { …the built 2D town layout… } }],
  "anchors": { "start", "boss", "combat": [zone ids] },
  "items": [{ "itemId", "name", "keyTag", "zoneId" }],
  "obstacles": [{ "edgeId", "zoneId", "keyTag", "itemId", "keyZoneId", "placeableId" }],
  "npcs": [{ "id", "npcId|null", "name", "rule", "group", "wanderer?", "scenarioId?", "when?",
             "place": { "kind": "town|stage|scenario", "zoneId", "label", "townGateId?", "spotId?", "x?", "y?",
                        "clusterId?", "stageId?", "anchorId?", "at?" } }],
  "progression": { "ok", "iterations": [{ "reached", "unlocked", "keys" }], "unreachable", "reachedOrder", "keys" },
  "stats": { "walkableArea", "layoutAttempt", "bounds", "zones", "pockets", "pocketTarget", "deadEnds", "monuments", "areaStages", "npcs", "namedNpcs" },
  "checks": [{ "id", "label", "ok", "detail" }],
  "trace": [{ "step", "message", "refs": [ids], "level?" }]
}
```

### 6.4 ▶ What can I do now (`packages/world-gen/src/worldPlay.ts`)

A **play state** — `{ epochId, loop, flags, keyTags, traits, landmarks, history }` — is evaluated against every rule
in the generated world. Nothing is invented: each action comes from an existing rule and says where it is, what it
needs and what it does.

| Source | Actions | Needs | Does |
| --- | --- | --- | --- |
| World key items | Pick up | reach the room | key tag + `item:<id>` |
| Key-gated obstacles | Clear | reach the near side + the key tag | `world:cleared:<edge>` (the branch opens) |
| Towns | Visit; enter buildings (interiors); eavesdrop perches (`towns.json` `eavesdropPerches`); placed items by their interaction kind (readable, loot, switch, obstacle, transform, door, light, rest, perch, shop…) | reach the gate zone; town things also need `visited:<townId>`; items their `requiredKeyTag` | the flags the rules give (`trigger.setsFlags`, `setsFlag`, one-shot `used:` flags) |
| Monuments | Visit; the rolled scenario | reach; the scenario's `requiredKeyTag` | the monument's / scenario's `setsFlags` |
| Authored stages | Hot spots (`trigger_zone`, `event_trigger`, `safe_rest`, `loot`, `enemy_spawn`), objects with `trigger` / `when`, entrances with `leadsTo` | reach; present only while `when` holds | `trigger.setsFlags`, events |
| NPCs (`world.npcs`) | Talk | reach (+ visit for town NPCs); present while `when` holds | the line the narrative sim's 3-tier rules pick (tier 1 flags + loop, tier 2 traits + item tags, tier 3 epoch crisis) and its `setsFlags` |
| Landmarks (`landmarkTransformations`) | Transform | the trigger epoch + `requiredActionTag` + the current state | the new state + `<landmark>:<state>` |
| Quests | progress, not actions | each step's `requiredFlag` | — the list names the actions that set it |

- **Status:** *can do now* · *one step away* (exactly one requirement missing) · *blocked* · *done* (a one-shot that
  was done, or nothing new would happen) · *hidden now* (its `when` flags do not hold, e.g. the harbor ship until
  the bell sets `harbor:ship_docked`).
- **Reach:** BFS from Start; obstacles stay shut until their `world:cleared:<edge>` flag is set.
- **Dialogue parity:** `playDialogue` is tested line for line against `DialogueResolver.resolveNpcDialogue` /
  `explainNpcDialogue` on random states.
- **Changes:** doing an action (or setting a flag / key tag / epoch by hand — `satisfyPlayRequirement`) re-evaluates
  everything; `playChanges` lists what opened up or closed. A greedy play-through of 15 seeds reaches every room and
  collects every key (tested).
- **In the tool** (▶ What can I do now): the map turns grey and quiet; only what can be done now glows — one marker
  per thing, one per town (with a count) and one per authored stage. Clicking a marker (or a glowing thing in a 2D
  town, or a room) opens the **Sequencer** in a sheet under the map: the Narrative Sim's sequencer
  (`seqBuildTree` / `seqChildren` / `seqLayout` from `packages/narrative-sim/src/clientLogic.ts`, unchanged) walking
  this world's cause → effect graph (`worldSequenceGraph`: actions, flags, key tags, NPC lines, quest steps, places;
  reach is folded in as `world:cleared:<edge>` flags). Every box has its live status; missing pieces are buttons;
  ▶ Do it applies the action and everything re-evaluates while the sheet stays open.
- **Paths:** `worldCriticalPath(world)` — the fewest key pickups and obstacle clears from Start to the Boss;
  `worldCriticalPath(world, { all: true })` — the completion path (every key and branch room, then the Boss). Each step
  is a plain action that is possible in order (tested on 25 seeds).
- **Play audit:** `auditWorldPlay(world, ctx)` plays to a fixed point over every epoch and loop and reports whether the
  Boss is reached, which quests cannot complete, flags something reads but nothing in the world sets, and actions no
  play-through can do (Audit tab → "Also play each world", `npm run world -- audit --play`).

### 6.5 Engine contract (the world generator as the game's source of truth)

| What | Where |
| --- | --- |
| Identity: `seed` + `rulesHash` + `contentHash` + `generatorVersion` → the same world, bit for bit | `generateWorld` output, the package |
| `WORLD_GENERATOR_VERSION` — bump when the world for an unchanged seed / rules / content changes | `packages/world-gen/src/worldGen.ts` |
| The package the game loads: `epoch.world` v1 (rooms, connections, clusters + stages, built towns, spawns, NPCs, items, obstacles, landmarks, paths; no debug data) | `worldPackage.ts`, `docs/unity-importer/schemas/world-package.schema.json` |
| Loader checks | `validateWorldPackage` |
| Conformance vectors for ports (RNG vectors; per seed: layout, biomes, towns, clusters, combat, items, obstacles, NPCs, paths, package digest) | `docs/unity-importer/conformance/world_conformance.json`, `npm run world:export` (tests fail when stale) |
| Command line | `npm run world -- generate [--package] · play · audit [--play] · check`, `npm run world:export` |
| Hand-off | `docs/unity-importer/WORLD_AGENT_INSTRUCTIONS.md` |

Next engine features, in the order they pay off:

1. **Constraints / pins** in the rules (`require` / `exclude` stages, towns or monuments per seed; "the Boss biome is
   X"), solved by re-rolling only the affected streams — for authored campaigns and bug repro.
2. **One generator for every tool:** the Narrative Sim's `WorldSimulator` still builds its own simplified worlds;
   switch it to `generateWorld` so playthroughs, audits and the sequencer all run on the same worlds.
3. **Stage-level placement** (wild rooms): scatter production placeables and the obstacle visuals with
   `scatterPlaceables` / `dressing.json`, and put key items / NPCs on concrete spots instead of room centres.
4. **Difficulty pacing:** per-room difficulty from the spine index and biome, recorded in the package.
5. **Streaming hints:** cluster adjacency and portal order for loading the next stage ahead of the player.

