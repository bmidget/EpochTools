# Building the Puzzle Importer — Instructions for an AI Coding Agent

You are working in the **EpochDeckbuilder Unity project**. Your job is to make the environmental puzzles authored in
EpochTools (the Puzzle Builder) playable in the generated 3D world. Read this whole document before writing code.
Everything here describes data that EpochTools already exports; nothing in it assumes a particular Unity setup —
**ask the team the questions in §12 first** and adapt the design to their project.

---

## 1. The world these puzzles live in

- 3D world, **2D paper-sprite characters** (puppet rigs with front / back views), a **fixed front camera** with
  side-scrolling parallax — like a stage. The camera looks down **+z**.
- Units: **1 unit ≈ 1 m**. Axes: **x right, y up, z away from the camera**. Compass used in the data:
  **N = +z (away from the camera), S = −z (towards it), E = +x, W = −x**.
- Puzzles are placed in **sites**: caves, house interiors, open overworld spots and monument stages.
- **Movement between puzzle areas is gated**: the player can only cross the edge between two areas at a
  **traversal link** (stairs, a lift, a door, a jump spot, a climbable wall). Everywhere else an area edge is a collider.
- **Moving objects live on a locked grid** (cell size 1.2 u): crates and boulders slide one cell per push.
- One height **level** = 1.2 u = exactly what the player's jump clears.

## 2. Files (all in `StreamingAssets/Campaigns/BaseCampaign/`, exported from EpochTools `data/master/BaseCampaign/`)

| File | What it is | Who writes it |
| --- | --- | --- |
| `puzzles.json` | The puzzles: areas (`zones`), compiled rules (`elements`, `actions`, `triggers`, `grid`), `solutions` (routes), placement, plus the designer's `pieces` (ignore them at runtime). Also `abilities`, `levelHeight`, `world` (constants). | Designers, in the Puzzle Builder |
| `puzzle_kits.json` | **World Kits**: every puzzle baked into a puzzle-local 3D layout on the grid — areas as cells, objects with prefab ids and positions, links with start / end anchors, interaction spots, edge types, room mapping, anchors, requirements. | Generated (`npm run puzzles:export`) |
| `puzzle_conformance.json` | **Conformance vectors**: exact runs of the rules your interpreter must reproduce. | Generated |
| `prefabs.json` | **Production list**: every object type a puzzle can use (id = the `prefab` field in kits / `kind` in puzzles), its states, size, collision, variants, and a slot for your Unity prefab path; plus the **animations** puzzle actions need, mapped to puppet states. | Designers + your team (fill `unity.prefab`, update `status`) |
| `sites.json` | Site kinds (overworld / cave / house / monument: ceiling, what terrain may be added) and example sites. | Designers |
| `items.json` | Items; `overworldKeyTag` is the key tag puzzles test (e.g. `hit_distant_switch` = Ricochet Shield). `held.actions` has per-item animations (`use`, `throw`, `defend`). | Existing |
| `monuments.json` | Monument stages (size, elevation levels, backdrop, safe haven). | Existing |

Type definitions for all of these are in EpochTools `shared/src/schemas.ts` (interfaces `PuzzlesFile`,
`PuzzleDefinition`, `PrefabsFile`, `SitesFile` …). JSON Schemas for the generated / production files are next to
this document in `schemas/`. Human-oriented docs: `packages/puzzle-creator/README.md` (format) and
`packages/puzzle-creator/DESIGNER_GUIDE.md` (how designers think about puzzles).

**Two layers, don't mix them up:**

1. **Rules** (`puzzles.json`): what is possible — a small state machine. Your runtime must implement it *exactly*
   (§4) and prove it with the conformance vectors (§9).
2. **World Kit** (`puzzle_kits.json`): where things are in 3D. You instantiate it (§5–6).

The kit's ids are the rules' ids (area ids = zone ids, object ids = element / grid object ids, link ids = action ids),
so the scene and the state machine line up one to one.

## 3. Key concepts

- **Area (zone)**: a place the player stands; has a height `elevation` (levels). In a kit it is a set of grid cells.
- **Element / object**: a thing with named states (`gate`: `closed` / `open`). Its `kind` is its prefab id.
- **Action**: something the player does. With `to` it is a **move** between areas (a link); without `to` it is an
  **interaction** that changes states. `needs` = conditions, `sets` = state changes.
- **Trigger**: automatic rule — when states hold, set other states (both plates pressed → gate open).
- **Room (`grid`)**: a top-down grid inside one area: walls `#`, floor `.`, pits `~`; crates (blocks), pressure
  plates, beam emitters (lasers), mirrors, light switches (sensors), an optional held mirror (the shield).
- **Route (solution)**: one way to solve the puzzle. `parts` = ids that only exist when that route is kept.
  A generator keeps `variation.minSolutions … maxSolutions` routes per seed.
- **Ability**: a movement verb. `jump` and `push` are baseline; others (e.g. `climb`) are granted by holding an
  item whose `overworldKeyTag` is in the ability's `grantedByKeyTags`.

## 4. The rules interpreter (must match EpochTools exactly)

Port this as plain C# (no Unity dependencies) so it can run in Edit Mode tests. Reference implementation:
EpochTools `packages/puzzle-creator/src/puzzleEngine.ts` (functions named below).

### 4.1 State

```
State { string zone; string cell /* "x,y" or null */; string epoch /* or null */; Dictionary<string,string> states; }
```

`states` holds: element states; block positions (`"x,y"`, or `"sunk:x,y"` once pushed into a pit); plates
(`up` / `pressed`); emitters (`on` / `broken`); mirrors (their angle); light switches (`dark` / `lit`); and
`"@shield"` (`down` or an angle) when the room has a shield. Room cells are `"x,y"` with **y = 0 the far (north)
row**, y growing towards the camera.

### 4.2 Variant (which parts exist) — `puzzleVariant(puzzle, kept)`

- `owners[id]` = the solutions whose `parts` list `id`. A part is **present** if it has no owners or any owner is kept.
  Parts: elements, features, grid blocks, plates, lasers, mirrors, sensors (one id namespace).
- A zone is present unless every feature whose `zone` is that zone is absent.
- An action is present iff every id in **refs(action)** = {`target`} ∪ keys(`needs.states`) ∪ keys(`sets`) is present
  (`"@shield"` counts as present when the room has a shield) and its `at` / `to` zones are present.
- A trigger is present iff every id in its `when` and `sets` is present.
- `kept = null` means every solution is kept.

### 4.3 Initial state — `initialPuzzleState`

present elements → `initial`; present blocks → `"x,y"` of `at`; plates → `up`; lasers → `on`; mirrors → `angle`;
sensors → `dark`; `"@shield"` → `down` if `grid.shield`. `zone = start`; `cell = grid.entry` if `start == grid.zone`
else null; `epoch = epochs[0]` or null. Then **settle** (§4.7).

### 4.4 Moves available from a state

**Static moves** (`puzzleMoves`), one per present action: `{ id, at, to, atCell, toCell, target, needs, sets }`.
If `twoWay` and `to`: also a reverse move `id + "@back"` with `at = to`, `to = at`, `atCell = toCell`,
`toCell = atCell`, same `needs`, **empty `sets`**. If the puzzle lists 2+ `epochs`: a move `@epoch`.

**Grid moves** (`gridMovesFor`) only while `zone == grid.zone` and `cell != null`, in this order:

1. For dir in N(0,−1), E(1,0), S(0,1), W(−1,0) (room coordinates): target `t = cell + dir`.
   - If a **standing block** is at `t` (a block whose state is `"x,y"` = t): destination `d = t + dir`. Allowed iff
     `d` is inside the map, not `#`, has no standing block and no fitting (mirror / emitter / sensor present in the
     state). If `d` is `~` and no block is sunk there → the block's new state is `"sunk:" + d`, else `"x,y"` of d.
     Move id `@push:<block>:<dir>`, `needs.abilities = ["push"]`, player moves to `t`.
   - Else if `t` is walkable — inside, not `#`, no standing block, no fitting, and (`.`, or `~` with a sunk block):
     move `@walk:<dir>`, no needs.
2. For every present mirror with 2+ `angles` at Manhattan distance 1: `@rotate:<mirror>` sets it to the next angle
   in its `angles` list (wrapping). No needs.
3. If `grid.shield` and `"@shield"` is present: for each angle in `shield.angles ?? ["/", "\\"]` and `"down"`,
   except the current one: `@shield:<angle>` with `needs.keyTags = [shield.keyTag]`, sets `"@shield"`.
4. If `grid.resettable` and any present block is not on its start cell: `@reset`.

### 4.5 Blockers (a move is possible iff there are none) — `moveBlockers`

- `at` set and `state.zone != at`; or `atCell` set and `state.cell != atCell`.
- any `needs.abilities` not in the **effective abilities** = baseline ∪ abilities granted by held key tags ∪ abilities
  granted directly.
- any `needs.keyTags` not held.
- any `needs.states[id]` whose allowed state(s) (a string or a list) don't include `state.states[id]`.
- `needs.epochs` set and `state.epoch` not in it.

An interaction (no `to`, not a grid move, not `@epoch`) whose `sets` are non-empty and **already all hold** is a
no-op: don't offer it (`listPuzzleMoves` reports it as `noop`).

### 4.6 Applying a move — `applyPuzzleMove`

- Grid move: `@reset` puts every present block back on its start cell and `cell = grid.entry`; otherwise
  `cell = grid.to` (walk / push target cell, or unchanged for rotate / shield) and apply `sets`.
- `@epoch`: `epoch = next epoch in puzzle.epochs (wrapping)`; `zone = start`; `cell = grid.entry if start is the
  room else null`; for each present element, apply the **first** `epochShifts` entry with `from == state` and
  (`toEpoch` absent or `== new epoch`).
- Static move: if `to`: `zone = to`, `cell = toCell ?? grid.entry` if `to` is the room zone, else null. Then apply
  `sets` (only to ids present in `states`).
- Then **settle** (§4.7). Always.

### 4.7 Settle: plates → beams → triggers

1. **Plates** (`updateGridPlates`): each present plate is `pressed` iff a standing block is on its cell, or (the plate
   is not `heavy`, the player is in the room and `cell` == the plate's cell); else `up`.
2. **Beams** (`updateGridBeams` / `traceGridBeams`): trace every emitter whose state is `on`; emitters hit by a beam
   that are `breakable` and `on` become `broken` (for good); if any broke, trace again; then each present sensor is
   `lit` iff a beam reached it, else `dark`.
   Trace from the emitter cell in its `dir`, step by step, at most `rows × cols × 4 + 4` steps. At each new cell,
   checks **in this order**: (a) seen this cell with this direction before → stop (loop); (b) outside the map → stop;
   (c) an emitter there (present) → stop, it is **hit** if `breakable`; (d) a sensor there → stop, it is lit;
   (e) the player's cell (player in the room) → if `"@shield"` is an angle, reflect (§4.8), if that gives no direction
   or the shield is `down` → stop; (f) a mirror there → reflect by its current angle, no direction → stop;
   (g) a standing block → stop; (h) `#` → stop; otherwise continue (floor and pits let the beam through).
3. **Triggers** (`applyPuzzleTriggers`): up to 8 passes; in each pass, for every trigger in file order: if every
   `when[id]` holds (state exists and is in the allowed list), set each `sets[id]` that is an **element** to its
   value; stop when a pass changes nothing.

### 4.8 Reflection — `reflectBeam(dir, angle)`

| angle | N | E | S | W |
| --- | --- | --- | --- | --- |
| `/` | E | N | W | S |
| `\` | W | S | E | N |
| `\|` | — | W | — | E |
| `-` | S | — | N | — |

(— = blocked). Directions here are room directions (N = towards map row 0 = away from the camera).

### 4.9 Goal — `puzzleGoalReached`

`goal.zone` (if set) equals `zone`, and every `goal.states[id]` holds. On reaching it, set the puzzle's `setsFlags`.

### 4.10 Route roll (if the game, not the tools, picks routes) — `rollPuzzleVariant`

Deterministic: `rng = mulberry32(fnv1a32("puzzle|" + puzzleId + "|" + seed))`.
FNV-1a: `h = 0x811c9dc5; for each UTF-16 code unit c: h ^= c; h = (h * 0x01000193) mod 2^32`.
Mulberry32 `next()`: `a = (a + 0x6D2B79F5) mod 2^32; t = a; t = imul(t ^ (t >>> 15), t | 1);
t ^= t + imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296`.
Pool = solutions (minus excluded); shuffle Fisher–Yates from the end (`j = floor(next() × (i + 1))`);
`min = variation.minSolutions ?? 1` (clamped 1…n), `max = variation.maxSolutions ?? n` (clamped min…n);
`count = min + floor(next() × (max − min + 1))`; kept = first `count` of the shuffled pool, reported in file order.
If a player loadout is given and no kept route is playable with it (its loadout atoms ⊆ the player's), replace the last
kept route with the first playable one in shuffled order.

## 5. The World Kit (read `schemas/world-kit.schema.json`)

A kit is **puzzle-local**: x as authored (roughly centred on 0), z = 0 at the front (camera) edge, y = 0 ground.
Cell `[c, r]` covers `x ∈ [c·s, (c+1)·s)`, `z ∈ [r·s, (r+1)·s)` (s = `grid.cellSize`); its centre is
`((c+0.5)·s, y, (r+0.5)·s)`. Every position in a kit is already in units.

| Kit field | Use it for |
| --- | --- |
| `areas[]` | One walkable floor per area at height `y`; `rows` = row runs of its cells (`{ r, c0, c1 }`, c1 exclusive). `kind`: ground / raised / room / exit. |
| `cells[]` | Owner of every cell (`area`, or `wall: true` for a room wall). |
| `terrain[]` | Raised areas stand on these (Stage Studio set-piece format: centre `x`, `z`, `width`, `depth`, `height`, `type` = cliff / tallCliff / castleWall). `enclosure: true` = the room's walls, built from `room_wall` tiles instead. |
| `room` | Map, origin, tile prefabs (`#` room_wall, `.` room_floor, `~` pit). **Kit cell of room cell [x, y] = [origin[0] + x, origin[1] + (rows − 1 − y)].** Front-row walls face the camera: keep them low / cut away. |
| `objects[]` | Spawn `prefab` (→ prefabs.json → your Unity prefab) at `position`, facing `faces` (compass), `mount` floor / wall. `states` + `initial`; `statePlaces` = where it stands in each state (a pushed boulder); `variant` picks a visual variant; `gridMover` = moves on the grid. Room objects also have `gridCell` (room coordinates). |
| `links[]` | The only crossings of area edges. `start` / `end` anchors (cell + position), `through` (door wall cell), `animation`, `twoWay`, `needs`, `object`. |
| `interactions[]` | `stand` spot (`range`: `adjacent` — stand next to the object; `cell` — that exact room cell; `area` — anywhere in the area, e.g. throwing the shield at a far switch), `animation`, `needs`, `sets`; push interactions add `pushDir` and `pushCells` (slide the object that many cells that way). |
| `edges[]` | Every area boundary segment: `open` (start area ↔ the host site: the player walks in here), `wall` (same-height boundary: **spawn a visible `area_wall`**), `ledge` (height change: terrain face). All of them are gated colliders except where `link` is set. |
| `entry` | Where the player comes in: `open_edges` (sides of the start area) or `room_door` (open the front wall cell `through`). |
| `anchors` | `spawn`, `goal` (bounds — a trigger volume for the goal area), `rewards` (chest spots; the generator decides the contents). |
| `requirements` | Footprint, `clearance` (headroom), `sites` allowed, `prefabs` and `animations` the kit needs. |
| `routes` (on objects, links, interactions, terrain) | **Variant pruning**: null = always spawn; a list = spawn only if one of those routes is kept. |
| `issues` | Should be empty for shipped puzzles. Refuse to spawn a kit with `error` issues. |

## 6. Instantiating a puzzle

1. **Choose the kit and the kept routes** (roll, §4.10, or given by the generator). Create the interpreter with
   `kept`; its initial state drives initial visuals.
2. **Place it in the site** (§7): a translation from kit-local to site coordinates. **Do not rotate** (the camera is
   fixed). Mirroring left–right is only safe for kits **without a room** (room logic is in grid directions); if you
   mirror, negate x, swap E / W faces.
3. **Terrain**: for each `terrain` entry (respecting `routes`), reuse a matching site set piece or build it.
4. **Floors**: areas need walkable floors at `y` over their cells (terrain tops already are floors for raised areas;
   ground areas use the site floor).
5. **Gated edges**: for every `edges[]` segment, add a blocking collider along it (height ≥ the player) unless it has
   a `link` or is `open`. Spawn `area_wall` visuals along `wall` segments.
6. **Room**: spawn tiles from `room.map`; open the entry wall cell; objects in walls (`mount: wall`) replace the wall
   tile's front face.
7. **Objects**: spawn each (respecting `routes`) at `position` with `faces`; bind its visual state to the interpreter
   state `states[id]` (animator states / child toggles per `prefabs.json` `states`). Objects with `statePlaces` move
   to that cell when their state changes (animate the slide).
8. **Links**: a link is usable when the player is near `start` (within ~0.6 u) in area `from` and the interpreter says
   the move `id` (or `id@back` from `end` for `twoWay`) is possible. Play `animation` (§8) moving the player to `end`,
   then call the interpreter. `walk` links through doors / stairs can be walked through continuously once open —
   enable the gap's collider while the move is blocked.
9. **Interactions**: show a prompt at `stand` (or anywhere in the area for `range: area`) when the move is possible;
   on use, play the animation, then apply the move.
10. **Rooms at runtime**: the player walks freely; each frame map the player's feet to a room cell. When the cell
    changes, apply the interpreter's `@walk` to keep `cell` in sync (or set `cell` directly and settle — the result is
    the same). Pushing: when the player walks into a block's face along a grid axis and `@push:<block>:<dir>` is
    possible, slide the block one cell (animation `push`) and apply the move. Light plates and beams depend on the
    player's cell, so re-settle whenever it changes.
11. **Beams**: after every settle, re-trace (the interpreter exposes the traced path) and draw each beam at
    `room.beamHeight` along the traced cells. Turnable mirrors offer `@rotate:<id>` from a neighbouring cell. With
    the shield item held, offer `@shield:/`, `@shield:\`, `@shield:down` (animation `shield`).
12. **Reset**: for `room.resettable` rooms, apply `@reset` when the player leaves the room area and comes back.

## 7. Placement in sites

A site = `{ id, kind, biomeId, width, depth, ceiling?, isSafeHaven?, setPieces? }` (your world generator provides
them; `sites.json` defines the kinds). A kit fits when (EpochTools `planKitPlacement`):
- `placement.sites` is unset or contains the site kind; biome and safe-haven rules pass;
- the footprint (`requirements.footprint`) fits the site's free rectangle;
- `requirements.clearance` ≤ the ceiling (`site.ceiling ?? siteKind.ceiling`; null = sky);
- every terrain piece is either available in the site (same type, tall enough) or the site kind allows adding it
  (`siteKind.canAdd`).
Place the kit so its **open edges / entry touch the site's walkable ground** and nothing else of the site intrudes
into the footprint (the kit owns its rectangle). Monuments are sites of kind `monument` (size = `stageSize`).

## 8. Animations and items

`prefabs.json` → `animations`: each link / interaction `animation` maps to a puppet state (`Walk`, `Jump`, `Climb`,
`Push`, `Idle`, `InteractChest`, `Attack`, `Defend`) and optionally an item action from the held item's
`held.actions` (`use` — Wind Bellows, `throw` — Ricochet Shield at a far switch, `defend` — shield raised for
beams). Entries with `status: needed` don't exist on the puppets yet — use a placeholder and report them.
Jumps clear exactly one level (`levelHeight`); a jump link off a pushed boulder / crate adds that object's height.

## 9. Conformance testing (do this before any scene work)

`puzzle_conformance.json` → `puzzles[].cases[]`, each: `kept`, `loadout` (`keyTags`, `abilities`), `built` (ids
present in the variant), `start` (initial state), `availableAtStart` (every non-no-op move id → `ok` / `blocked`),
`steps[]` (`move` id → resulting `state`), `goalReached`.

For every case: build the variant → compare `built` → initial state must equal `start` → the set of offered move ids
and their ok / blocked status must equal `availableAtStart` exactly → apply each step's move (it must be `ok`) and
compare the whole state (zone, cell, epoch, every entry of states) → the goal must be reached iff `goalReached`.
Write these as Edit Mode tests that load the file from StreamingAssets; they must all pass. When designers change
puzzles, the regenerated vectors keep you honest.

## 10. Persistence and flags

Key a puzzle instance by (site id, puzzle id, world seed). Save its interpreter state and kept routes in the save
game / `ChronicleState` (e.g. under `scopedFlags` or a dedicated block) so it survives leaving the site and the time
loop. Multi-epoch puzzles keep their element states across epochs (`@epoch` applies `epochShifts`). When the goal is
reached, set the puzzle's `setsFlags` globally.

## 11. Suggested order of work and acceptance

1. **Data**: C# models for puzzles / kits / prefabs / sites / conformance; loader from StreamingAssets.
   ✔ All files load; unknown fields are ignored, not fatal.
2. **Interpreter** (§4) + **conformance tests** (§9). ✔ 100 % of vectors pass.
3. **Prefab registry**: map `prefabs.json` ids → project prefabs (a ScriptableObject or addressables table); an
   editor report listing `needed` / missing prefabs and `status`. ✔ Every id in `requirements.prefabs` of every kit
   resolves or is reported.
4. **Kit spawner** in a test scene: terrain, room tiles, objects with state visuals, gated edge colliders, walls,
   links, interaction prompts, goal trigger. ✔ Each shipped puzzle can be solved by hand along each route in
   `solutions`, and the unintended edges can't be crossed.
5. **Player integration**: link traversal animations, room cell tracking, pushing, beams, shield. ✔ The three routes
   of *The Sunbeam Sanctum* and all four of *The Crate Courtyard* work in play mode.
6. **Generator integration**: sites, placement checks, route roll, variant pruning, reward chests. ✔ Same seed →
   same routes and layout; every kept route is completable.
7. **Persistence**. ✔ Leave and return → the puzzle is as you left it; resettable rooms reset on re-entry.

## 12. Ask the team before you start

1. Unity version, render pipeline, and where gameplay code lives (assemblies, namespaces, coding conventions).
2. How the world generator represents sites (caves, houses, overworld spots, monuments) and their free space —
   and where it decides what goes where.
3. The character controller: how movement, jumping and context actions / prompts work today; the input system.
4. How puppets play states (`PuppetStateName`) and how held-item actions are triggered.
5. Prefab loading: Resources, Addressables or direct references? Who owns the prefab table?
6. Save system / ChronicleState access for persistence.
7. Whether routes are rolled in-game (port §4.10) or chosen elsewhere.
8. Whether any site may mirror puzzles, and how front-row walls should be cut away for the camera.

Keep the interpreter free of Unity types so it stays testable, and keep every id from the data visible in the scene
(names / components) so designers can debug a placed puzzle against the Puzzle Builder.
