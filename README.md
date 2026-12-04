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

Each lane runs a self-contained `node:http` server on `127.0.0.1` (override the port with `PORT=<number>`):

| Lane | Command | Default URL | Key Endpoints |
| --- | --- | --- | --- |
| **Combat Studio** | `npm run dev:combat` | `http://127.0.0.1:4101` | `GET /`, `GET /api/campaign`, `POST /api/simulate`, `POST /api/balance`, `POST /api/cards`, `POST /api/items` |
| **Puppet Maker** | `npm run dev:puppet` | `http://127.0.0.1:4102` | `GET /`, `GET /api/puppets`, `POST /api/sample`, `POST /api/export` |
| **Narrative Sim** | `npm run dev:narrative` | `http://127.0.0.1:4103` | `GET /`, `POST /api/world`, `POST /api/audit` |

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
- `tests/` — `node:test` suites covering all modules and HTTP servers.

## License

MIT — see [LICENSE](LICENSE).
