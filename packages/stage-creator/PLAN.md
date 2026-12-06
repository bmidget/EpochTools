# Stage Creator — Design & Status

`npm run dev:stage-creator` → `http://127.0.0.1:4105`

A world-building editor for hand-crafted **stages** (general areas and monuments). Each stage has a top-down terrain
map with two layers (base + overlay), large and special objects, hot spots, entrances, connectors between heights,
cell / element locks that control variation, a name and lore facts. The map sits side by side with a brick-by-brick
topography view. Stages are JSON files, and any number can be created. A stage is marked **production ready** when
the world builder may use it.

Stages come in three **kinds**: `area` (overworld, the default), `interior` (inside a building: tavern, inn,
castle) and `cave` (underground, hand-built with the ⛏ tunnel tool or generated from a cave scenario). Towns are
different: they are **2D side-view town layouts** with their own editor at `/towns` (see *Town layouts*).

## Decisions (from review)

| # | Question | Decision |
| --- | --- | --- |
| 1 | Where do drafts live? | All stages live in `data/master/BaseCampaign/stages/<id>.json` with `status: draft \| production`. Only production stages are exported. |
| 2 | Overlay granularity | One small item per cell (`layers.overlay`), **plus** multi-cell `objects`. **Special objects** (e.g. a big talking tree) are labelled and keyed here and custom-defined in the game. Their keys are registered in `stage-definitions.json → specialObjects`. |
| 3 | Walkable rise | Players **jump up 1 brick** and **drop down** up to `maxDropDown` (default 3 = one story) without a connector. Unreachable places are allowed and reported as info, not errors. A connector may span any height difference, including a single brick. |
| 4 | Scale | 1 brick = 1 jump. 3 bricks ≈ 1 story. Max 4 stories = 12 bricks. Bricks are cubes. In-game brick size starts at **100 px** (`grid.brickPx`). |
| 5 | Monuments | **The Stage Creator is the source of truth for monuments.** A stage with `isMonument: true` holds the monument's authored details (`monument` block). Saving it as production ready **publishes** its record into `monuments.json`, where the layout fields are derived from the stage (see *Monuments* below). Existing records were imported as draft stages. |
| 6 | Hot-spot types | no enemies, enemy spawn, rest point, event trigger, keep clear, NPC anchor. They are data-driven, so more can be added in the catalogue. |
| 7 | Variation | The world builder may vary content, so the editor has lock tools: a painted **lock layer** (`#` cells), a `locked` flag on every element, and `variation.allow` switches per aspect. |

## Files

```
data/master/BaseCampaign/
  stage-definitions.json   shared catalogue: grid scale, traversal, terrain, overlay items, object types,
                           special-object keys, hot-spot types, connector types
  stages/<id>.json         one file per stage: areas, interiors and caves (riverside_shrine.json is a worked example)
  stage-prefabs.json       named regions that can be stamped into any stage (incl. hand-made cave chambers)
  cave-scenarios.json      cave scenarios: the rules the reference cave generator follows
  towns/<id>.json          2D side-view town layouts (one file per layout)
  monuments.json           published by monument stages (the Stage Creator is its source of truth)
packages/stage-creator/
  src/stageModel.ts        pure model (grid edits, resize, reachability, regions, validation, formatting);
                           unit-tested AND shipped to the browser as /ui/model.js
  src/townModel.ts         pure model of 2D town layouts (surfaces, reachability, validation, NPC plan, roll,
                           mirror); unit-tested AND shipped to the browser as /ui/town-model.js
  src/stageStore.ts        file I/O (stages, prefabs, cave scenarios, town layouts), campaign references, export
  src/server.ts            HTTP API + UI
  ui/                      index.html, app.css, app.js (controller), mapView.js, brickView.js, catalogue.js, draw.js;
                           town.html, townApp.js, townView.js (the /towns editor)
tests/stage-creator/       stage-model (75), town-model (13), server (23), ui (24) and town-ui (7) in headless
                           Chrome, data (repo integrity: stages, towns, links, cave scenarios), scenario-builder
```

## Stage JSON (v1)

```jsonc
{
  "schemaVersion": 1,
  "id": "riverside_shrine",               // slug = file name
  "name": "Riverside Shrine",
  "kind": "area",                         // "area" | "interior" | "cave"
  "status": "draft",                      // "draft" | "production"
  "isMonument": false,
  "monumentId": null,                     // monuments.json id when isMonument
  "biomeId": "forest",
  "tags": ["river", "shrine"],
  "lore": [ { "id": "riverside_shrine_steps", "text": "…", "epochs": ["fantasy"] } ],  // epochs optional
  "size": { "width": 16, "depth": 12 },   // bricks; need not be square (4…128)
  "traversal": { "maxDropDown": 4 },      // optional per-stage override of the catalogue defaults
  "legend": { "base": { "_": null, "g": "grass" }, "overlay": { ".": null, "T": "tree" } },
  "layers": {
    "base":    ["__ggg…", …],             // depth rows × width chars; "_" = void (outside the stage)
    "overlay": ["..T..…", …],             // "." = nothing
    "height":  [[0, 0, 1, …], …],         // integer brick levels 0…12
    "locks":   ["...##…", …]              // "#" = locked cell
  },
  "objects": [
    { "id": "elder_tree", "type": "special", "key": "big_talking_tree", "label": "Elder Talking Tree",
      "x": 12, "y": 0, "w": 3, "d": 3, "height": 9, "facing": "south", "locked": true },
    { "id": "ferry_house", "type": "house", "x": 10, "y": 8, "w": 3, "d": 3, "height": 4, "facing": "west", "locked": false }
  ],
  "hotspots": [ { "id": "shrine_peace", "type": "no_enemies", "label": "…", "rects": [{ "x": 9, "y": 0, "w": 7, "h": 4 }], "params": {}, "locked": true } ],
  "entrances": [
    { "id": "south_road", "side": "south", "start": 6, "width": 2, "tags": ["overworld"], "required": true, "locked": true },
    { "id": "cave", "side": "interior", "at": { "x": 4, "y": 2 }, "facing": "south", "tags": [], "required": false, "locked": false }
  ],
  "connectors": [ { "id": "shrine_steps", "type": "stairs", "from": { "x": 5, "y": 2 }, "to": { "x": 9, "y": 2 }, "width": 2, "locked": true } ],
  "canBeMirrored": true,                  // the world builder may flip it left ↔ right (east ↔ west) only
  "variation": {
    "allow": { "terrain": true, "overlay": true, "height": false, "objects": true, "hotspots": false, "entrances": true, "connectors": false },
    "strength": 0.35                      // optional, 0…1 (default 0.35)
  }
}
```

**Coordinates.** Cell `(x, y)`: x runs west→east and y runs north→south (row 0 is the north edge, so the JSON reads
like the map). Unity: `worldX = x·b`, `worldZ = (depth−1−y)·b`, `worldY = level·b`, where `b` is one brick.

**Legend.** The editor assigns the characters automatically. Consumers map `char → id`, then look the id up in the catalogue.

**Files** are written one grid row per line and otherwise stay plain JSON (`formatStageJson`).

### Entrances, conditions and triggers

- **Entrance `role`:** `both` (default), `entry` (players arrive) or `exit` (players leave). When roles are set,
  validation checks the way through: every entry must lead to an exit, and every exit must be reachable from an
  entry. One-way drops count. King's Crossing uses this: west peak IN, east peak OUT.
- **`when` on objects and hot spots:** `{ "flags": [...], "notFlags": [...] }`. The element only exists / is
  active while every flag is set and none of the `notFlags` is.
  - Example: the Harbor's ship is only there with `harbor:ship_docked`.
  - The map draws conditional objects hatched and dashed; the brick view draws them translucent. Both show ⚑.
- **`trigger` on objects and hot spots:** `{ "eventId"?, "setsFlags"?: [...], "note"? }`. This is what happens
  when the player uses the object or enters the area. Triggers are marked ⚡.
  - The event must exist in `events.json`.
  - `note` describes game-defined behaviour (shop, travel…).
  - The *Trigger zone* hot-spot type exists for areas whose only job is their trigger.
- **Flags not set in the stage:** validation notes flags a condition needs that nothing in the stage sets (not
  a trigger, monument or scenario). They must come from elsewhere in the campaign, e.g. the game's day/night
  cycle setting `orchard:night`.

- **`leadsTo` on entrances:** `{ "stageId": "…" }` (another stage, e.g. Highcrest Castle's dungeon stair leads
  to *The Winding Descent*) or `{ "townId": "…", "buildingId": "…" }` (a building door in a town layout). Unknown
  targets are warnings; an entrance can't lead back into its own stage. The town side links with a building's
  `interiorStageId`.

### Foliage zones (random foliage)

The world builder's foliage generator scatters random foliage. **Foliage** hot spots tell it where and how much.

- **Params:** `density` is `none`, `small`, `medium` or `large`. `mix` is `any`, `trees`, `undergrowth`,
  `meadow` or `rocky`.
- **Overlaps and defaults:** where zones overlap the later one wins; cells outside every zone get the
  catalogue's `foliage.defaultDensity` (small).
- **Where nothing grows:** random foliage never grows on water, on `foliage.avoidTerrain` (path, boards,
  cobble), on overlay items, objects, connectors, entrances (and the two cells in front), or in keep-clear
  zones. It also never cuts off a path.
- **Hand-placed stages:** use a `none` zone, then place trees and fences by hand. Every stage with hand-laid
  foliage has a whole-stage `none` zone ("Hand-placed foliage only").
- **Denizen's Glen** is laid out with foliage zones only: deep woods (large, trees), slopes (medium,
  undergrowth), stream meadow (small, meadow), and none in the moot clearing and hut yards.
- **Shares and mixes** live in `stage-definitions.json → foliage` (Catalogue → Foliage tab).
- **Planned-foliage symbols:** foliage zones always show small translucent symbols in both views, smaller than
  hand-placed items. There are more of them where the zone's level is higher: each cell gets one with the
  level's share (`foliageMarks`, stable per cell). On the zoomed-out map they are dots.
- **Preview:** `foliagePreview(stage, defs, seed)` is the reference placement. The editor's **Foliage** view
  toggle shows it faintly in both views (in place of the symbols); it is never saved.

### Required and optional entrances

- **Required** (`required: true`): always part of the stage, and connected to every other required entrance.
- **Optional:** the world builder may remove it when the map doesn't need a way in / out on that side. Example:
  Denizen's Glen keeps the east trail across the stream (required) and may drop the north and south paths.
- **Mirroring** carries the setting with the entrance (east ↔ west swap).
- **At least one entrance must be required:** a warning for drafts, an error for production.
- **Imported monuments** get their first entry side as required.

### NPC places

`npc_anchor` hot spots ("NPC place") say where NPCs stand, and with what odds:

| Param | Meaning |
| --- | --- |
| `npcId` | who (from towns.json; blank = any NPC the game picks) |
| `required` | always appears |
| `chance` | 0–100 % when not required (default 100) |
| `group` | places sharing a group are **alternative places for one NPC**; it appears at just one of them |
| `weight` | preference among a group's places (e.g. 3 : 1 = 75 % / 25 %) |

A group is required when any of its places is; otherwise it uses the highest chance. `npcPlan(stage)` summarises
the slots and odds, which the **NPCs** panel shows. `rollNpcs(stage, seed)` is the reference pick. A group that
names different NPCs gets a warning.

### Mirroring (`canBeMirrored`, default true)

The world builder may flip a stage **left ↔ right only** (east ↔ west). North stays north; stages are never
flipped top ↔ bottom. `mirrorStage(stage)` is the reference flip:
- cells, objects and hot-spot areas flip;
- facings and entrance sides swap east ↔ west, and north / south entrances slide to the mirrored span;
- connectors flip.

Mirroring twice gives the original. Turn it off for stages whose layout must keep its handedness. The Stage
panel has a read-only **mirrored preview**.

### Connector rules (from `connectorTypes`, data-driven)

| Type | Rule |
| --- | --- |
| stairs | straight line, climbs ≥ 1 and ≤ 1 brick per cell, ground under the run; auto-fills stepped heights |
| ramp | like stairs, run ≥ 2; the brick view draws one continuous slope between the landings |
| ladder | neighbouring cells, climbs 1…12 |
| bridge / rope_bridge | level landings, every cell between is lower or not walkable, span ≤ 8 / 14 |

Connectors work both ways, landings must be walkable, and `width` adds parallel lanes.

### Validation

Errors block production. Warnings are worth a look. Infos are FYI.

- **Errors:**
  - Structure (row sizes, legend, heights 0…12, ids).
  - Unknown terrain / objects / special keys / hot-spot types.
  - Objects overlapping, off-stage or on void.
  - Hot-spot params and references (factions, events).
  - Entrances off their edge or without a walkable cell.
  - Connector rules.
  - Required entrances that cannot all reach each other (directional: drops are one way).
  - Unknown biome / epoch / monument.
  - For production: a name and at least one entrance.
- **Warnings:**
  - Unreachable special objects and hot spots.
  - Enemy spawn overlapping no-enemies.
  - Objects on uneven ground or covering overlay items.
  - Monument mismatches: enemy spawn in a no-roaming monument, an entry side with no entrance.
  - No lore.
- **Infos:** unreachable walkable cells, and stage size vs. the monument's `stageSize`.

### Variation rules (reference world builder — `varyStage(stage, defs, seed)`)

The reference implementation is deterministic per seed. It is unit-tested and runs in the editor's variant
preview. The world builder in Unity should port it so a seed gives the same variant in the tool and in the game.

| Aspect (`variation.allow`) | What may change (unlocked content only) |
| --- | --- |
| terrain | borders between walkable, non-liquid terrains shift by a cell (walkability never changes) |
| height | cliff edges between solid walkable cells shift by a cell (never on connector, entrance or object cells) |
| overlay | items move up to 2 cells, thin out, or cluster (same level, free cells only) |
| objects | shift up to 2 cells onto level, free, solid, unlocked ground; may turn |
| hotspots | areas shift or grow / shrink by a cell |
| entrances | optional entrances may close (at least one stays) or slide along their edge |
| connectors | may swap to another connector type that is valid for the same landings (e.g. bridge ↔ rope bridge) |

Guarantees, enforced for every change and covered by tests:
- Locked cells keep their terrain, overlay and height.
- Locked elements and required entrances are kept as authored.
- Aspects that aren't allowed never change.
- A variant adds no errors and no warnings.
- The reachable area never shrinks by more than 3 % of the walkable cells.

Any change that would break these is dropped and counted as `rejected`. `strength` scales how much changes.

### Stage kinds: interiors and caves

| Kind | Use | Defaults |
| --- | --- | --- |
| `area` | overworld stages and monuments | random foliage by zones; biome expected (warning when missing) |
| `interior` | inside a building (tavern, inn, castle) | no random foliage (whole-stage `none` zone), no biome needed; floors: wood floor, carpet, flagstone; walls are `wall` cells (not walkable, tall) |
| `cave` | underground | no random foliage, no biome needed; `rock_wall` mass with `cave_floor` passages, water, clutter (stalagmites, rubble, mushrooms, crystals) |

Interiors use the same tools as areas. Levels are height: a mezzanine or upper floor is a raised region joined by
stairs or a ladder connector, and a cellar is a lower one. Interior furniture is in the catalogue: bar counter,
tables, beds, fireplace, bookshelf, wardrobe, throne, pillars, chests, reception desk, altar, kitchen range.
**NPC places** say where the barkeep, guests, guards… stand (required / chance / alternative places).

### Caves: the ⛏ tunnel tool and cave scenarios

**Tunnel tool** (Terrain mode → ⛏ Tunnel, key **T**). Drag from one point to another.
- A **winding tunnel** is carved between them (brush size = width). It is made of the selected walkable terrain,
  or cave floor otherwise.
- Its floor **slopes evenly** from the start height to the end height, so it can be walked both ways.
- Cells that are already walkable (chambers) keep their terrain and height, so tunnels merge into rooms.
- `carveTunnel(stage, from, to, {width, floor, meander, seed})` is the model function, and `meanderPath` is
  the path (1–3 waypoints pushed sideways by `meander`, plus small wanders).

**Cave scenarios** (`cave-scenarios.json`) describe a kind of cave; the **reference generator**
`generateCave(scenario, defs, seed, {prefabs})` builds one deterministically per seed. New → **⛰ Cave from
scenario** shows a live preview (re-roll the seed), then creates a normal draft stage to finish by hand.

| Scenario field | Meaning |
| --- | --- |
| `layout` | `winding` (a chain of chambers snaking down) or `hub` (a big central cavern with spokes) |
| `size.width/depth`, `chambers.count/radius`, `sideChambers`, `loops`, `tunnelWidth` | `[min, max]` ranges |
| `meander` | 0…1, how much tunnels wind |
| `descent {from, to}` | chamber levels go from → to (winding); the hub sits in the middle |
| `hub {rx, ry}`, `lake` | hub cavern size; a still lake in the hub (tunnels meet at its shore) |
| `entrance.side` | the edge with the cave mouth (or `any`) |
| `features` | `loot {tier}` (farthest chamber), `guardian`, `enemies {chance, maxCount}`, `rest` (camp by the mouth), `secondLoot` (hidden cache in a side pocket) |
| `chamberPrefabTags`, `prefabChance` | hand-made chamber prefabs that may be used for chambers when they fit |
| `clutter {mix, density}` | overlay items along chamber walls (blocking ones never cut a path) |
| `terrain {wall, floor, water}` | terrain ids to use |

Algorithm (one attempt):
1. Fill the stage with rock (`wall`) at a height above every chamber.
2. Place chambers: along a sine curve from top to bottom (winding), or in a ring around the hub. Each one is a
   hand-made prefab (pasted at the chamber's level) or a rough ellipse.
3. Join them with tunnels: chamber to chamber (winding), or hub to every grotto plus `loops` between
   neighbours.
4. Add side pockets (dead ends) in solid rock.
5. Carve the mouth tunnel from the entrance edge to the first chamber.
6. Place features and clutter, and a whole-stage *no foliage* zone. Variation may only move clutter, objects
   and hot spots.

The generator retries with derived seeds until the cave **has no errors and every floor cell is reachable
from the mouth**. Unity can port it like `varyStage`.

| Scenario | Feel |
| --- | --- |
| **The Winding Descent** (`winding_descent`) | one long passage that keeps going down (level 9 → 0), small chambers like beads on a cord, 2–3 dead-end pockets, the treasure and its guardian at the bottom, lurkers on the way |
| **The Sunken Grotto** (`sunken_grotto`) | a hub cavern around a still lake with a camp by the water, 4–5 side grottos with 1–2 loops so it can be circled, the richest grotto farthest from the mouth, a hidden cache in a pocket |

Hand-made chamber prefabs (tag `cave_chamber`): **Crystal grotto**, **Mushroom hollow**, **Collapsed shrine**,
**Stalagmite forest**.

### Monuments (source of truth)

A monument stage publishes exactly one `monuments.json` record (`monumentId`), with the same key order as the file.

| Record field | Comes from |
| --- | --- |
| id, displayName, name, biomeId | `monumentId`, stage name, stage biome |
| stageSize | stage size |
| elevationLevels | stories walkable ground stands on (level ÷ bricksPerStory, rounded down) |
| visualVariantPools.entrySides | sides with an edge entrance, in entrance order |
| isSafeHaven | a *Rest point* hot spot exists |
| allowRoamingEnemies | false when *No enemies* hot spots cover every walkable cell |
| hasRopeBridge | a rope-bridge connector exists |
| everything else (subtitle, kind, initialState, archetype, backdropType, dayNightBehavior, hasHiddenAlcove, requiredKeyTags, setsFlags, tints / mist / jitter / slope flip, scenarios, epochSkins) | the stage's `monument` block, edited in the Monument panel |

**When it publishes.** Only on saving as **production ready**. Drafts never touch `monuments.json`, and other
records are left byte-for-byte as they are.

**Sync status.** Each monument stage shows one of:
- ✓ in sync;
- ● unpublished changes, with the fields that differ;
- ＋ new.

**Validation.**
- Production needs a monument id and at least one scenario.
- Scenario ids must be unique, weights > 0, and reward cards must exist.
- Epoch skins must be for known epochs, with hex colours.
- A monument can be claimed by only one stage.

**Scenario builder (narrative-sim).** It reads `monuments.json` on every request and hot-reloads. Tested in
`tests/stage-creator/scenario-builder.test.ts`:
- **New title (stage name):** shows there as soon as the stage is saved as production ready.
- **New monument id:** publishing renames the record in place (no stale duplicate). Every exact reference to
  the old id in other campaign files (master and playground) is rewritten, with only the quoted ids changed so
  formatting is kept. Flag names like `old_id:rested` are names, not references, and are kept. The stage
  tracks what it last published in `publishedMonumentId`. A rename onto an id another stage owns is an error,
  and the Monument panel previews how many references will change.
- **Playground copy:** a narrative playground copy of a monument (`data/playground/scenarios/monuments.json`)
  hides the published record in the merged view. This is flagged as a warning with a *Remove playground copy*
  button.

**Deleting a stage keeps its record.** The record then shows as "record only" in the ★ library filter and can be
imported again. A flat haven republishes its original record unchanged (tested).

### Regions & prefabs

**Region tool** (Select → Region, **M**): drag a rectangle, then:
- **Ctrl+C** copy, **Ctrl+X** cut, **Del** clear (overlay items and elements inside; the ground stays).
- **Ctrl+V** paste, in the same stage or another one, since the clipboard is shared. While pasting, **R**
  rotates 90° and Shift-click places several copies.

**Clip format.** A clip is a mini stage (size, legend, layers, and the objects, hot-spot areas, connectors and
interior entrances inside it). Void cells are transparent when pasted.

**Prefabs** are named clips in `data/master/BaseCampaign/stage-prefabs.json`, stamped from the *Regions & prefabs*
panel. The catalogue counts them in usage, so terrain a prefab uses can't be deleted.

## Town layouts (2D side view)

Towns are played side-on, so they have their own model and editor: **`/towns`** (the 🏘 Towns tab in the top
bar). A layout is a row of brick columns seen from the street.

```jsonc
{
  "schemaVersion": 1, "id": "sun_dune_oasis", "name": "Sun-Dune Oasis", "status": "draft",
  "townId": "town_oasis_camp",            // towns.json town this layout is for
  "biomeId": "desert", "tags": [], "lore": [ … ],
  "size": { "width": 72, "height": 14 },  // bricks: x = column (left → right), y = height counted UP from the bottom
  "groundTerrain": "sand",
  "ground": [2, 2, 3, …],                 // ground height per column
  "platforms": [ { "id": "terrace", "x": 52, "y": 6, "w": 6, "material": "wood" } ],   // one-way: jump up / drop through
  "stairs":    [ { "id": "steps", "x": 38, "y": 2, "run": 3, "dir": "right" } ],       // one step up per column
  "ladders":   [ { "id": "ladder", "x": 12, "y0": 2, "y1": 6 } ],
  "buildings": [ { "id": "inn", "type": "inn", "x": 4, "y": 2, "required": true, "interiorStageId": "inn_lantern_rest", "label": "The Lantern Rest" },
                 { "id": "stall", "type": "market_stall", "x": 30, "y": 2, "required": false, "chance": 70 } ],
  "landmarks": [ { "id": "fountain", "key": "trigs_fountain_of_yufe", "x": 34, "y": 1, "required": true } ],
  "spots":     [ { "id": "tinker", "kind": "npc", "x": 60, "y": 6, "label": "…", "params": { "npcId": "npc_dune_tinker", "required": true } },
                 { "id": "rail", "kind": "perch", "x": 57, "y": 6, "label": "Terrace rail (overhears the market)" } ],
  "exits":     [ { "id": "left_road", "side": "left", "y": 2, "required": true } ],
  "canBeMirrored": true
}
```

- **Buildings** come from the catalogue's `townBuildings` (tavern, inn, smithy, shop, house, chapel,
  watchtower, stable, market stall, castle gate, workshop). Each has a size (w × h bricks), a door column and an
  optional `interiorKind`.
  - A building is **required** or **optional** with a `chance` (0–100 %, default 50 %).
  - `interiorStageId` links a building to its interior stage ("Open interior" in the inspector).
  - `w` / `h` / `door` can be overridden per building.
- **In-town monuments** (`landmarks`) are special objects with a `sideView` size: Statue of Val, Trig's Fountain
  of Yufe, The Great Anvil, The Frost Bell. Their story and interactions are defined in the game, like every
  special object.
- **NPC places and eavesdrop perches** (`spots`): NPC places use the same params as stage NPC places (npcId,
  required, chance, group, weight). Perches are spots from which the player overhears a conversation.
- **Movement:** walk to the next column up to `maxJumpUp` (1) higher or `maxDropDown` (3) lower. Jump up /
  drop through one-way platforms in the same column within those limits. Ladders join any two surfaces in a
  column. Stairs are walkable steps.
- **Validation:**
  - **Errors:**
    - Shape: the size (16–256 × 6–32), ground heights, ids, buried platforms, ladders that don't join two
      surfaces.
    - Placement: buildings or monuments that stick out, overlap, or don't stand on one surface.
    - Reachability: required exits that can't reach each other, required doors / monuments / NPC places that
      can't be reached from an exit.
    - References: unknown towns.json town, biome, NPC, building type or monument key.
    - Production only: a name, and at least one required exit.
  - **Warnings:** stairs without a landing, optional things that can't be reached, interior links to unknown
    or non-interior stages, no required building, no lore.
- **Reference functions:** `rollTown(town, seed)` picks optional buildings and NPCs; `mirrorTown` flips it
  left ↔ right. Both are for the world builder / Unity to port.
- **Editor tools:** Select (drag to move; things snap to surfaces), Ground (drag across columns), Platform,
  Stairs (drag from the foot), Ladder, Building (required / optional), ★ Monument, NPC / perch, Exit, Erase.
  It also has undo / redo, the Reach overlay (red = unreachable surface), and the production gate.
- **Export:** production town layouts are exported with the stages (`towns` in `stages.json`), and an error
  blocks the export.

## API

| Route | |
| --- | --- |
| `GET /api/stage-definitions` · `PUT` | catalogue + grid + campaign refs (biomes, epochs, factions, events, monuments) · save catalogue (validated; **409** if it removes entries a stage still uses, unless `?force=1`; the response lists `impact`: stages the change gives new errors) |
| `GET /api/stage-definitions/usage` | which stages (and `prefab:<id>`, `town:<id>`) use each catalogue entry |
| `GET /api/monuments` · `POST /api/monuments/import {ids?}` | every monument with its sync state (`in_sync`, `pending`, `new`, `no_stage`) · create draft stages for records that have none |
| `GET /api/prefabs` · `PUT/DELETE /api/prefabs/:id` | the prefab library (validated against the catalogue) |
| `GET /api/stages` · `POST` | library summaries · create `{id, name, kind, width, depth, baseTile, biomeId}`, `{id, fromMonumentId}` or `{id, fromCaveScenario, seed, name?}` (the response carries the generator `report`) |
| `GET /api/cave-scenarios` | the cave scenarios |
| `GET /api/towns` · `POST` | town layout summaries · create `{id, name, width, height}` or `{id, fromTownId}` (a towns.json town: name, biome, a required NPC place per resident) |
| `GET/PUT/DELETE /api/towns/:id` | load (+ validation) · save (**422** when saving `production` with errors) · delete |
| `GET/PUT/DELETE /api/stages/:id` | load · save (drafts may have errors; **422** when saving `production` with errors; production monument stages publish their record — the response says `added` / `updated` / `unchanged`) · delete |
| `POST /api/stages/:id/duplicate` · `/rename` | `{newId}` (duplicates start as draft) |
| `GET /api/export` · `POST {targetDir?}` | production-only bundle `{grid, traversal, stages[+derived], specialObjects[{key, usedBy}], towns}` · write `stages.json` (default `dist/stages/`). **422** if a production stage or town layout has errors. |

`derived` (export only) is the generator graph: same-level **regions**, **links** between them (`walk`, `jump`,
`drop`, or the connector type + id), the regions each entrance lands in, and a `regionGrid`.

## Editor

- **Layout:** a stage library on the left; the top-down map and brick topography side by side (with a resizable
  split); the inspector on the right (selection, stage, lore, elements, variation & locks, validation).
- **Linked views:** hover, selection and previews show in both views, and every tool works in both.
- **Select (V):** the arrow tool.
  - Click a spot to see everything stacked there (ground → hot-spot zones, largest lowest → overlay item →
    connectors → entrances → objects), top item first. Zones are painted on the ground, so things are always
    above them, and a small zone is above a whole-stage one.
  - Drag to move the top item, or pick any row first and drag that. This works for objects, overlay items,
    hot-spot areas, entrances (edge ones slide along their edge) and connectors.
  - Arrows nudge and Del deletes. Hovering outlines what a drag would grab. It works in both views.
- **Resizing:** a selected hot-spot area, object footprint or edge entrance shows **white handles** on the map;
  drag a corner or edge to resize it (snaps to the grid, stays ≥ 1 cell and inside the stage).
  - **Shift+arrows** move the right / bottom edge.
  - Hot spots have **⤢ Cover whole stage** (in the inspector and in the stack popover), for when a rest zone or
    no-enemies zone should cover everything.
  - Each area's x / y / w / h can also be typed in the inspector.
- **Raising and lowering (Height ▲▼, key 3):**
  - "Click does: **▲ Raise | ▼ Lower | ＝ Set to N**" is a toggle; **+** and **−** switch it.
  - A badge at the pointer in both views shows what a click will do, and flips while Shift is held.
  - Terrain mode has a **▲▼ Raise / lower ground** button.
- **Modes (keys 1–8):**
  - Terrain, Overlay, Height: brush / rect / fill / pick / erase. Terrain also has ⛏ **Tunnel** (T).
  - Objects: place (click an existing object to select or drag it), rotate (R).
  - Hot spots: rect; Shift+drag adds an area; a single click on a hot spot selects it.
  - Entrances: edge or interior.
  - Connectors: drag from one landing to the other, with a live rule check.
  - Locks.
- **Brick view:** cube bricks with a heavier course every story. Rotating (Q / ⟲ ⟳) **animates** the turn, and a
  camera marker on the map swings with it to show where the bricks are viewed from. Zooms, pans and picks
  exactly. Click raises a column and Shift-click lowers it.
- **Variation & locks panel:**
  - Per-aspect allow switches and a strength slider.
  - **Variant preview:** pick a seed or roll one. The variant shows read-only in both views with the varied
    cells in purple, plus a clickable list of changes. Any edit leaves the preview.
  - Lock / unlock all cells or elements.
- **Catalogue editor** (Catalogue button, or ⚙ in the palette) covers grid & movement, terrain, overlay items,
  objects, special-object keys (with their optional side-view size for towns), hot-spot types with their
  parameters, connector types with their rules, and 🏘 town buildings.
  - Each entry shows how many stages and town layouts use it, and entries in use can't be removed.
  - Ids of saved entries are fixed.
  - Saving reports any stage the change breaks.
- **Editing safety:** undo/redo (100 steps); unsaved edits are backed up to `localStorage` and offered back on reload.
- **Status toggle:** Draft ↔ Production ready is refused while there are errors (it jumps to the first one).
- **Export:** downloads `stages.json`.
- **Library:** filters All / Draft / Ready / ★ monuments / 🏠 interiors / ⛰ caves. **New** has three tabs:
  Blank (with a kind), ★ From monument, and ⛰ Cave from scenario (live preview, seed re-roll).
- **Top bar:** Stages | 🏘 Towns switches between the stage editor and the town layout editor.

## Content

| Stage | Kind | Status | Notes |
| --- | --- | --- | --- |
| riverside_shrine | example | draft | the original worked example |
| kings_crossing | area | **production** | high peak (IN) → long steep slope → rope bridge over the river gorge → winding switchbacks → far peak (OUT) |
| denizens_glen | area | **production** | foliage zones only; the east trail across the stream is required, north / south paths optional; 3 lore facts |
| midland_plain | area | draft | a big open plain: 8 enemy packs; 3 NPC slots: a travelling merchant (required, west camp 75 % / east camp 25 %), a grave-digger (60 %), Vespera on pilgrimage (30 %); a burial field with two buried caches; west / east roads required, north / south tracks optional; 3 lore facts |
| elder_bough, thunderfall_basin, windgap_crossing, sunlit_glade, strawland_orchard, the_harbor | monuments | **production** | published, in sync; 3 lore facts each; one required entrance each (Windgap: both) |
| tavern_tipsy_cog | interior | draft | *The Tipsy Cog*, 22×16. Bar counter, kitchen range, fireplace and tables, with stairs up to a gallery (level 3) with more tables. The door is kept clear. NPC places: barkeep (required), kitchen 70 %, by the fire 50 %, a regular at the bar / tables / gallery (2 : 2 : 1). |
| inn_lantern_rest | interior | draft | *The Lantern Rest*, a small inn, 17×15. Reception desk, hearth, and three guest rooms (bed + wardrobe each), with a ladder up to a loft dormitory. Four rest points. Innkeeper (required), a maid (corridor / loft), a traveller by the hearth 40 %. |
| castle_highcrest | interior | draft | *Highcrest Castle*, 48×40, levels 0–9. Gatehouse with two guards (required), a pillared great hall with the throne on a dais (required), chapel, library, long-table halls, a walled garden with a well, two towers with stairs, and royal quarters up the royal stairs. The whole castle is no-enemies; the courtier alternates hall 75 % / quarters 25 %. The dungeon stair **leads to** *The Winding Descent*. |
| cave_winding_descent | cave | draft | generated from *The Winding Descent* and kept as an example (48×32, level 9 → 0) |
| cave_sunken_grotto | cave | draft | generated from *The Sunken Grotto* and kept as an example (56×36, lake hub, camp, two loot spots) |

| Town layout | towns.json | Required | Optional (chance) | Monument |
| --- | --- | --- | --- | --- |
| sun_dune_oasis | town_oasis_camp | The Lantern Rest (inn ⌂), The Tipsy Cog (tavern ⌂), Kaelen's Workshop | date stall 70 %, water seller 60 %, caravan house 50 %, sand house 40 % | **Trig's Fountain of Yufe** in a sunken market square, with a terrace for the tinker |
| canopy_hearth | town_canopy_hearth | The Root Archive (on the lower canopy walkway), The Tipsy Cog (tavern ⌂) | tree-houses on the upper walkway 60 % / 50 %, herbalist 70 %, lookout 50 %, stag stable 40 % | **Statue of Val** at the foot of the canopy |
| cinder_watch | town_cinder_forge | The Lantern Rest (inn ⌂), Bram's Smithy | slag workshop 60 %, smiths' houses 50 % / 50 %, ember shrine 70 %, caldera watch 60 % | **The Great Anvil** (proposed), on terraces climbing the mountain |
| rime_outpost | town_rime_outpost | The Lantern Rest (inn ⌂), Chronicle House, Highcrest Castle gate (castle ⌂) | bone-frame houses 50 % / 40 %, fur trader 70 %, ice-fish stall 50 % | **The Frost Bell** (proposed) |

All town layouts are valid and walkable from both exits, and are **drafts for review**. ⌂ = linked interior. The
Great Anvil and The Frost Bell are proposed monuments (special-object keys registered in the catalogue).

The narrative playground's old copy of Strawland Orchard was removed. It had been created by
`tests/monument-stages.test.ts`, which now works on a temporary copy of `data/`.

## Next steps

1. **World builder hook-up (game side):**
   - Port `varyStage`, `foliagePreview`, `mirrorStage` and `rollNpcs` to Unity, and read `stages.json`.
   - Evaluate `when` / `trigger`, entrance roles and optional entrances at runtime.
2. **Review the drafts:** Midland Plain, the three interiors, the two example caves and the four town
   layouts, then mark them production ready.
3. **Game side for the new content:** port `generateCave`, `rollTown` and `mirrorTown`; define the stories /
   interactions of the in-town monuments (special objects); follow `leadsTo` / `interiorStageId` links.
4. **Puzzles** (cave puzzles, …) were left out on purpose and are still to be designed.
5. Ideas for later:
   - Mirror while pasting.
   - Brick-style prefab thumbnails.
   - Multi-select.
   - Resize handles in the brick view.
   - Winding (multi-segment) ramps.
   - Painting foliage zones with a brush.
   - NPC places tied to monument scenarios (`scenario.npcId`).
   - A town-layout preview of `rollTown` (which optional buildings appear), and mirrored preview.
   - More cave layouts (e.g. `vertical` shafts) and scenario editing in the UI.
