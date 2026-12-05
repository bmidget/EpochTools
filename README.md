# EpochDeckbuilder-Studio

Offline balancing, puppet-choreography, and narrative-simulation toolkit for **EpochDeckbuilder**, built as a zero-runtime-dependency TypeScript monorepo for Node 22+.

## Prerequisites

- **Node.js `>= 22.18.0`** (uses Node's built-in TypeScript execution and `node:test` / `node:http` — no `npm install` or external runtime packages required).

## Quick Start

### Run All Tests

```bash
npm test
```

Run an individual test suite:

```bash
node --test tests/shared.test.ts
node --test tests/combat-studio.test.ts
node --test tests/puppet-maker.test.ts
node --test tests/narrative-sim.test.ts
node --test tests/flee-and-events.test.ts
node --test tests/quest-and-stress.test.ts
node --test tests/integration-e2e.test.ts
```

### Start Local Studio Servers (Headless / Playwright / Browser)

> **Important — Individual Building vs. Single-Entry Hub:**
> - **For building, editing, or evaluating a tool (including in the Alignerr IDE), always prefer running and testing each tool individually** (`dev:combat`, `dev:puppets`, `dev:scenarios`, `dev:stage`, and targeted `node --test tests/<package>/*.test.ts`). Individual builds keep each lane isolated, fast to watch/reload, and clear for the Alignerr IDE to inspect.
> - **Single-Entry Hub (convenience only):** If you want to serve and browse all four tools from one entry point (`http://127.0.0.1:4100`), run `bun run dev` (or `npm run dev`). This starts the Tailwind-styled Studio Hub (`packages/studio-hub/`) alongside the four individual servers (`4101`–`4104`). It is **only necessary for convenience** and is not required when building or testing an individual tool.

Each lane runs a self-contained `node:http` server on `127.0.0.1` (override the port with `PORT=<number>`):

| Lane | Command | Default URL | Key Endpoints |
| --- | --- | --- | --- |
| **Studio Hub (All Tools, Convenience)** | `bun run dev` / `npm run dev` | `http://127.0.0.1:4100` | `GET /`, `GET /ui/styles.css`, `GET /api/health`, `GET /api/tools` |
| **Combat Studio** | `bun run dev:combat` | `http://127.0.0.1:4101` | `GET /`, `GET /api/campaign`, `POST /api/simulate`, `POST /api/balance`, `POST /api/cards`, `POST /api/items` |
| **Puppet Maker** | `bun run dev:puppets` | `http://127.0.0.1:4102` | `GET /`, `GET /api/puppets`, `POST /api/sample`, `POST /api/export` |
| **Narrative Sim** | `bun run dev:scenarios` | `http://127.0.0.1:4103` | `GET /`, `POST /api/world`, `POST /api/audit` |
| **Stage Studio** | `bun run dev:stage` | `http://127.0.0.1:4104` | `GET /`, `GET /api/health`, `GET /api/foliage`, `PUT /api/foliage`, `GET /api/cutouts`, `GET /api/stage-props`, `GET /api/sprite` |

To rebuild the Studio Hub's Tailwind CSS (`packages/studio-hub/ui/input.css` -> `packages/studio-hub/ui/styles.css`), run:

```bash
bun run css:hub
```

Example headless Playwright / HTTP check:

```bash
PORT=4101 npm run dev:combat &
SERVER_PID=$!
curl -s http://127.0.0.1:4101/api/campaign | head -c 200
kill $SERVER_PID
```

## Repository Structure

- `campaigns/BaseCampaign/` — 12 core campaign JSON files (`manifest.json`, `epochs.json`, `items.json`, `cards.json`, `combos.json`, `statuses.json`, `factions.json`, `events.json`, `quests.json`, `towns.json`, `interactables.json`, `puppets.json`) plus `SequenceBattle/` configs.
- `shared/src/` — `schemas.ts`, `loader.ts` (`SeedUtility` PRNG + JSON I/O), and `validator.ts` (cross-reference integrity checks).
- `packages/combat-studio/src/` — Hybrid Combat engine (`all_available` cooldowns, `shuffled` Energy, Sequence Grammar, `Left <-> Right` Flow, `nextCardModifiers`, Boss `phaseThresholds`), Monte Carlo `CombatBalancer`, `FleeAndEventResolver`, and HTTP UI/API server.
- `packages/puppet-maker/src/` — `PuppetRig2D` 8-state machine, 2nd-order `SpringDamperSolver`, 3D paper-flip math, facial expression resolver, `ActionChoreographer` presets, and HTML5 Canvas preview server.
- `packages/narrative-sim/src/` — `WorldSimulator` (3-biome, 3-Epoch Ouroboros cycle), 3-tier `DialogueResolver` + `ChronicleFlagEngine`, `QuestTracker`, multi-seed reachability auditor, and HTTP debugger server.
- `packages/stage-studio/` — Stage & Biome Foliage Workbench (see below).
- `packages/studio-hub/` — Optional Tailwind-styled single-entry launcher (`bun run dev`, port `4100`) that starts all four tools for convenience.
- `tests/` — `node:test` suites covering all modules and HTTP servers.

## Stage Studio — Biome Foliage Workbench

`npm run dev:stage` → `http://127.0.0.1:4104`. Edits `foliage.json` against a live 2.5D "papercraft" preview
(Paper Mario style): every cutout is a die-cut cardboard standee, `cards` > 1 means that many cards slotted together
along their centre line (fanned by `variation.cardSpread`), single cards stand on a slotted foot, and the flexible part
above `trunk` bends on a crease in the wind and when the cursor brushes past.

- **Preview** — perspective camera that pans with the mouse (real parallax), bands drawn back → front
  (`back`, `mid`, `ground`, optional `front`), animated wind, springy cursor bend, the Combat Studio cast standing in
  the arena's action zones (player left, 1–3 enemies right; `ground` / `front` foliage is kept out of them), and any
  rig / sprite from `data/*/Sprites` can be placed on the floor (click to place, drag to move, Delete to remove).
  Cutouts without art get a procedural painted-cardboard design; a PNG at `Sprites/<cutout.sprite>.png` is used instead
  when it exists.
- **Sidebar** — Wind & Variation (incl. **Cardboard bend**: hinge ⟷ curve, stiffness, damping, wind / cursor
  response, max bend — stored as the optional `bend` block, engine defaults shown until edited), Epoch Look (tints,
  HSV, overlay, silhouette, rim), Biome Layers (overlay scale/override, per-band density, satellites, placement
  overrides, cutout weights, add/remove cutouts and the shared cutout definition incl. `form`, `stackDepth`, `face`)
  and **Stage Set** (per-biome ground texture and set pieces). Every control is bound to a JSON path; edits
  re-validate instantly and update the preview live.
- **Foliage kinds** — trees, bushes, rocks, grass and cute `flower`s (daisy, tulip, sunflower, bellflower, puff,
  cosmos, clover — with printed faces unless `face: false`). `form: "stacked"` builds a cutout from parallel layers
  (e.g. the forest's tall yellow `grass_tallblock_a`, a walk-through block that parts around the cursor).
- **Stage Set** — `biomes.<id>.floor` (grass, dirt, sand, snow, stone, cobble, boards, checker, ash) and
  `biomes.<id>.setPieces`: mini cliffs and tall background cliffs with coverings (grass, moss, snow, sand, dirt, stone)
  and optional cardboard-brick stairs, standalone stairs, houses, villages, castles and castle walls. Pieces are
  3D crafted cardboard; click one on the stage to select it and drag to move it. Mini cliffs have an irregular
  outline walled by slotted cardboard panels, with the covering laid flat on top and creased down over the walls.
  Foliage and props stand on cliff tops and stairs; buildings keep foliage out.
- **Backdrop** — a textured sky card, three printed hill flats with parallax, and a cardboard sun and clouds
  hanging on strings that sway with the wind.
- **Save / Revert** — Save `PUT`s to `data/playground/stage/foliage.json` (merged over master on load); the server runs
  the same validator and a rejected save shows its errors inline. Unsaved edits survive page reloads.
- **Engine** — `src/stageEngine.ts` (seeded generator, wind sampler, bend springs, epoch look resolver, floors,
  set-piece footprints, validator), `src/cardboardShapes.ts` (cutout designs) and `src/setPieces.ts` (set-piece
  geometry) are plain functions shipped to the browser verbatim as `/ui/engine.js`, so the preview runs exactly the
  code covered by `tests/stage-studio/`.

## License

MIT — see [LICENSE](LICENSE).
