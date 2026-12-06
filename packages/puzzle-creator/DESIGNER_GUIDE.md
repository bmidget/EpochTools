# Puzzle Builder — Designer Guide

How to make an environmental puzzle that the game generator can drop into a stage.
Start the tool with `npm run dev:puzzle-creator` and open <http://127.0.0.1:4106>.

## The idea in one paragraph

A puzzle is a few **areas** (places the player can stand: ground, a ledge, a cliff top, a vault) joined by
**pieces** (ready-made mechanics: a jump, a pushable step, a lift an item powers, a gate and what opens it).
You never write rules by hand. The **solver** plays the puzzle, finds **every way** to solve it and works out what
each way needs (items, abilities) and which pieces it uses. Each way is a **route**. The game generator keeps some
routes per seed and leaves the rest out, so the same puzzle plays differently from run to run while always staying
solvable.

## Making a puzzle, step by step

1. **+ New** → pick a template (*Reach a high place*, *Open a locked door*, *Push-block room*, *Light-beam room*,
   *Blank*) and name it. Templates are complete, working puzzles — change anything afterwards.
2. **Build › 1 Goal** — the name, a line of story, the area the player must reach and whether a treasure chest
   waits there (a reward slot the generator fills).
3. **Build › 2 Areas** — one card per place the player can stand.
   - *Height* is in levels: 1 level ≈ one jump; a pushable step plus a jump reaches 2.
   - *★ Start* marks where the player enters. *Terrain* is automatic (cliffs for raised areas, walls for rooms) —
     change it only if the stage already has it (*none*) or you want a different set piece.
   - *Top-down room* turns an area into a grid room for push-block and light-beam puzzles (one room per puzzle).
   - Press **✎ Arrange** above the stage to drag areas into place: drag the bar to move, the corner squares to
     resize, the **↕** knob to change the height.
4. **Build › 3 Room** *(only with a room)* — pick a tool and click cells on the board, or press *Paint on the
   stage* and paint directly on the top-down view (drag to paint walls, floor and pits).
   - **Wall / Floor / Pit / Entry** — the room itself. A pit swallows a pushed crate and becomes floor.
   - **Crate** — slides exactly one cell per push, can't be pulled, stops at walls and other crates.
   - **Plate / Heavy plate** — pressed while something stands on it (heavy: only a crate).
   - **Emitter** — shoots a beam in one direction; *breaks if hit* by its own beam coming back.
   - **Mirror** — `/` and `\` turn a beam 90°, `|` and `—` send it straight back. *Turnable* mirrors can be turned
     by the player standing next to them.
   - **Light switch** — a crystal that lights up while a beam reaches it.
   - *The player can angle …* — choose the item the player can hold up as a mirror (the Ricochet Shield). With it
     the player stands in the beam and angles it `/` or `\`.
   - *Resettable* — leaving and re-entering puts the crates back, so players can't soft-lock themselves.
5. **Build › 4 Pieces** — click a tile in the palette; the new piece opens with sensible defaults. Every piece
   only asks for what it needs:

   | Piece | What it does | Asks for |
   | --- | --- | --- |
   | Path / stairs | free way both directions | from, to, look |
   | Jump up | jump one level up, drop back down free | from, to |
   | Pushable step | push a boulder / crate next to a higher area and hop up (2 levels max) | from, to, where it starts, where it ends up |
   | Blocked way | buried / blocked until an item clears it | from, to, the item, what blocks it |
   | Lift | seized until an item powers it, then rides between areas | from, to, the item |
   | Climbable surface | vines / ladder that need an ability (e.g. climb from climbing gear) | from, to, ability |
   | Gate / door | closed way — add something that opens it | from, to (and the wall cell in a room) |
   | Lever | pulled by hand to open a gate | area, the gate |
   | Switch hit from afar | an item (Ricochet Shield) hits it from anywhere in the area | area, the gate, the item |
   | Opens when… | opens a gate when plates are pressed / light switches lit / an emitter broken (all or any) | the gate, conditions |

   In a room, doors, gates and levers sit in a **wall cell**: type it or press *📍 Pick* and click the wall on the
   stage. The player uses them from the floor cell next to it.
6. **Build › 5 Routes** — the solver lists every way it found, with what each needs (*jump / push only*, an item,
   an ability), its steps and the pieces it uses. Press **Use these routes** and give them names. Later edits that
   change a route show it as *new* or *updated*; press the button again.
   - *Generator keeps at least N routes* — fewer kept routes per seed makes items matter more.
7. **Build › 6 Where it can appear** — biomes, keep out of safe havens, footprint.
8. **▶ Play** — try it. Toggle items in *Loadout*, click glowing things or use the action buttons; in rooms use
   the arrow keys / WASD (click the stage first) or click a cell to walk there. The **Test** tab plays each
   route on its own (▶ Play route) and lets you untick routes to see the puzzle the way a generator might build it.
9. **Save to Playground** — saves to `data/playground/puzzles/puzzles.json`. Master data (exported to Unity) is
   never overwritten by the tool.

## From the builder to the 3D game

The game is 3D with paper characters, a fixed front camera and side-scrolling parallax — the side view you build in
is what the game camera sees. Each puzzle is **baked** into a *World Kit*: a layout on the game's locked grid
(1 cell = 1.2 u = one jump).

- **⬚ 3D plan** (next to ▶ Play / ✎ Arrange) shows the bake from above, camera at the bottom: areas as cells
  (brighter = higher), objects, link arrows and the edge of every area. Hover a cell to see what is there.
- **Edges are gated**: the player only crosses from one area to another at a piece (stairs, a lift, a door, a jump
  spot). Green edges are where the player walks in from the surrounding site (the start area only); tan edges are
  walls the game builds between areas at the same height; dashed orange edges are ledges.
- **Depth** is worked out for you: higher areas sit further back; areas behind a room door go outside that wall.
  Override it on an area card (*Depth: centre z / size*) if you need to.
- **Rooms**: doors into the same area must be in the same room wall (the area sits outside that wall); the player
  enters through the front (camera-side) wall next to the entry cell.
- **World tab**: whether the bake is clean, the footprint and headroom, the **production objects** (prefabs) and
  animations the puzzle needs with their status, and *Place it in a site* — try it in a cave, a house, an overworld
  spot or a monument (a high cliff won't fit under a cottage ceiling).
- **Where it can appear** (Build › 6): tick the kinds of places — caves, houses, overworld, monuments.
- **📦 Production list** (top bar): every object and animation puzzles need, who uses it, and its production status
  (`needed` → `in_progress` → `ready`). Unity fills in the prefab path. Objects a puzzle uses but the list doesn't
  define yet show at the top — press *Define*.

## What the checks mean

Everything is checked as you edit (Issues tab; problems also show on the card they belong to).

- **Route doesn't work on its own** — with only its own pieces and its items the goal can't be reached.
- **Routes get in each other's way** — when a generator keeps both, one blocks the other (a crate shoved
  against a door, a mirror in a beam) and a player with only that route's items is stuck.
- **Soft-lock** — the player can make the puzzle unsolvable (e.g. a crate pushed into a corner). Make the room
  resettable or change the layout.
- **No item carries …** — a route needs an item that doesn't exist in `items.json` yet (fine while designing ahead).
- **Piece incomplete** — a piece is missing something it needs (shown on the piece).
- **3D world: …** — the bake found a layout problem: two areas a piece joins don't touch, doors of one area in
  different room walls, an object off its area, a jump too high, or a production prefab / state that isn't defined.

## What the generator gets

For every puzzle in `puzzles.json`:

- the **routes** — what each needs and which parts it uses; the generator keeps `minSolutions`–`maxSolutions` of
  them per seed (and can make sure one is playable with what the player carries);
- **terrain to build** — a cliff of the right height under each raised area, walls around a room; the
  *Generator* tab shows, for any monument, whether the puzzle fits and which set pieces must be added;
- **reward slots** — where a chest can go;
- **placement** — biomes, havens;
- the **rules** compiled from the pieces (what Unity runs) — see `README.md` for the format.

## Worked examples

- **The High Cliff** — areas Cliff Base (0), Mid Ledge (2), Cliff Top (3). Pieces: Pushable step (boulder),
  Blocked way (sand, Wind Bellows), Jump up (ledge → top), Lift (Clockwork Spinner), Climbable surface (vines,
  climb). Four routes.
- **The Crate Courtyard** — a room with two crates, two heavy plates and a pit; Gate / door + *Opens when both
  plates are pressed*; Switch hit from afar (Ricochet Shield); a Path (door) beside the pit. Four routes, one of
  which (the long crate bridge) the solver found on its own.
- **The Sunbeam Sanctum** — a light-beam room: the Sun Lens, a turnable diagonal mirror, a turnable flat wall
  mirror, two crystals, the Ricochet Shield as the player's mirror, and *Opens when any crystal is lit or the lens
  is broken*. Three routes: laser → shield → switch; laser → mirror → shield → switch; laser → shield → mirror →
  back into the laser.
