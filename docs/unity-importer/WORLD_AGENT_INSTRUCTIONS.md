# World generator hand-off (for the Unity side)

EpochTools' **World Generator** (`npm run dev:world-gen`, `packages/world-gen/`) is the source of truth for how an
overworld is built from a seed. This page tells a Unity developer (or coding agent) how to bring its worlds into the
game and how to prove the game builds the same world.

- Spec and decisions: [`docs/world-generation/WORLD_GENERATION.md`](../world-generation/WORLD_GENERATION.md) (§6 is
  the reference implementation, step by step, with every decision EpochTools made where the original was silent).
- Rules: `data/master/BaseCampaign/world-rules.json` (every constant; documented in `worldRuleSpecs()`).
- Package schema: [`schemas/world-package.schema.json`](schemas/world-package.schema.json); an example:
  [`examples/world-LOOP_1.json`](examples/world-LOOP_1.json).
- Conformance vectors: `docs/unity-importer/conformance/world_conformance.json`.

## 1. Identity and versioning

A world is identified by four values; the same four always build the same world, bit for bit:

| Field | What | Where |
| --- | --- | --- |
| `seed` | `RunState.worldSeed` | the save game |
| `rulesHash` | FNV-1a (base 36) of the resolved `world-rules.json` | world JSON / package |
| `contentHash` | FNV-1a (base 36) of the campaign content the generator read (biomes, key items, towns, town layouts, stages, monuments, placeables) | world JSON / package |
| `generator.version` | `WORLD_GENERATOR_VERSION` in `worldGen.ts` | world JSON / package |

A save only needs the seed plus the three hashes. On load, rebuild (or load a cached package) and compare: if a hash
differs, the world the player saw can no longer be rebuilt exactly. Decide per release whether to keep old packages or
migrate.

`WORLD_GENERATOR_VERSION` is bumped whenever a change to the generator alters the world for an unchanged seed, rules
and content. `npm run world:export` then rewrites the conformance vectors (the test suite fails until it is run).

## 2. Two ways in

### A. Load packages (recommended first)

Build packages with EpochTools and load them in the game:

```bash
npm run world -- generate --seed LOOP_1 --package --out Build/Worlds/LOOP_1.json
```

or `POST /api/world/package { seed }` on the World Generator server, or **⤓ Export for the game** in its UI.

What the package gives you (see the schema for every field):

- `rooms` — world-space bounds (`x` east, `z` north, units `u`), role (`start`, `boss`, `route`, `dead_end`, `pocket`),
  biome, cluster, spine index.
- `connections` — `walk` (a shared boundary inside a terrace row) and `passage` (between rows / into pockets, at `x`,
  `north` / `south`), the `portalId` when it crosses clusters, and the `lock` (`keyTag`, `itemId`, obstacle
  `placeableId`).
- `clusters` — one stage each. `procedural` (a terrace strip, `depth` u deep, seeded `seed`) or `authored`
  (`stageId` from the Stage Creator, `seed` for its variation / NPC roll / foliage, `mirror`, `entry` spawn, the rolled
  monument `scenario`). Resolve authored stages exactly as `STAGE_AGENT_INSTRUCTIONS.md` describes
  (`StageRules.Resolve`: mirror → variation → NPCs → foliage).
- `towns` — the **built** 2D layout (`layout`: after `rollTown`, `rollTownProps`, `mirrorTown`), its gate `roomId` /
  `gateX`, `state` (`ruined` late-world towns).
- `spawns` — player, boss, standing combat slots (room centres; the stage decides the exact spot).
- `npcs` — every NPC placement: town spots, authored-stage anchors (with `when` presence), scenario NPCs; `npcId: null`
  means "any NPC the game picks"; `wanderer` = a resident of a town that is not in this world.
- `items`, `obstacles` — key items by room; the obstacle on each locked branch entrance.
- `landmarks` — each active biome's landmarks (`epochs.json` `landmarkIds`) and their initial state.
- `progression` — `criticalPath` (fewest pickups / clears from Start to the Boss) and `completionPath` (every key and
  branch room, then the Boss), as `item:<itemId>` / `obstacle:<connectionId>` / `reach` steps — use them for
  walkthrough tests and hint systems.

A loader should reject a package that fails the checks in `validateWorldPackage` (unique ids, every reference
resolves, bounds ordered, locks name a key item that is in the world).

### B. Port the generator

If the game must generate worlds itself (new seeds at runtime), port `worldGen.ts` step by step:

1. **Random numbers first.** `hashSeed` is FNV-1a over UTF-16 code units (C# `string` chars); `createRng` is
   Mulberry32 seeded with it (see `packages/stage-studio/src/stageEngine.ts`, identical to `SeedUtility`). Reproduce
   `world_conformance.json → rng` exactly (hashes and the first five doubles) before anything else.
2. **One stream per step**, named `<seed>|layout|<attempt>`, `|pockets`, `|biomes`, `|gate|<role>`, `|town|<role>`,
   `|cluster|<id>`, `|combat`, `|content`, `|obstacles`, `|npcs`. A port that shares one stream will diverge.
3. **Steps in order** (WORLD_GENERATION.md §6.1): layout attempts → pockets → biomes → clusters → town gates (+ town
   roll) → authored stages (+ scenario) → static combat → NPCs → branch content → obstacles (each lock verified by
   VerifyProgression) → portals → VerifyProgression → checks.
4. **Compare per step.** For each conformance seed, `world_conformance.json → worlds[]` lists the layout (room ids,
   roles, x0 / x1 / z0), biomes, towns, clusters, combat, items, obstacles, NPCs and both paths, then the digest of the
   whole package. Check them in that order: the first list that differs is the step that diverged.
5. **Inputs.** Build them from the campaign files the way `worldStore.buildInputs()` does (production stages only,
   key items = items with an `overworldKeyTag`, …). Your `contentHash` must match ours for the vectors to apply.

## 3. The play layer (what the player can do)

`packages/world-gen/src/worldPlay.ts` turns a world plus the campaign rules into actions with requirements and
effects — the same rules the World Generator's ▶ What can I do now shows. The game does not have to use it, but these
conventions are what the tools assume:

- Entering a town sets `visited:<townId>`; its doors, perches, placed items and NPCs need it.
- Clearing a key-gated obstacle sets `world:cleared:<connectionId>`; rooms behind it are unreachable until then.
- One-shot actions mark themselves done: `item:<itemId>`, `used:<town>:<prop>`, `opened:<stage>:<hotspot>`,
  `scenario:<id>`, `visited:<monumentId>`.
- Landmarks change with `<landmarkId>:<state>` flags.
- NPC lines follow the narrative sim's 3 tiers (tested line for line against `DialogueResolver`).

`auditWorldPlay` plays a world to a fixed point over every epoch and loop and reports quests that cannot complete and
flags that something reads but nothing in the world sets — run `npm run world -- audit --count 100 --play` in CI.

## 4. Checklist

- [ ] RNG vectors reproduced.
- [ ] Packages load; `validateWorldPackage` rules enforced.
- [ ] For every conformance seed: per-step lists match, then the package digest matches.
- [ ] Saves store `seed`, `rulesHash`, `contentHash`, `generator.version`; a mismatch is detected on load.
- [ ] The critical path of each conformance seed is playable in the game (automated walkthrough).
