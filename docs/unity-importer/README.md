# Unity importer hand-off

Everything a Unity-side developer (or AI coding agent) needs to bring **Puzzle Builder** and **Stage Creator** content into the game:

- **[AGENT_INSTRUCTIONS.md](AGENT_INSTRUCTIONS.md)** — Puzzle Builder importer: the world, the files, the exact rules
  interpreter, how to spawn a World Kit, placement, animations, conformance tests, a work plan and the questions to
  ask the team.
- **[STAGE_AGENT_INSTRUCTIONS.md](STAGE_AGENT_INSTRUCTIONS.md)** — Stage Creator importer: 3D stages (`area`, `interior`,
  `cave`, monuments), 2D side-view towns, traversal & connectors, `when`/`trigger` flags, `leadsTo`/`interiorStageId`
  links, deterministic variation/mirroring/foliage, and procedural caves.
- **[WORLD_AGENT_INSTRUCTIONS.md](WORLD_AGENT_INSTRUCTIONS.md)** — World Generator: the world package the game loads
  (`epoch.world`, `schemas/world-package.schema.json`, `examples/world-LOOP_1.json`), world identity and versioning,
  how to port the generator and prove it with the conformance vectors (`world_conformance.json`), the play layer.
- `schemas/` — JSON Schemas for the generated and production files: `world-kit.schema.json` (`puzzle_kits.json`),
  `conformance.schema.json` (`puzzle_conformance.json`), `prefabs.schema.json` (`prefabs.json`),
  `sites.schema.json` (`sites.json`), `world-objects.schema.json` (`Resources/WorldObjects/world-objects.json`, the
  world-object visuals from Stage Studio). `puzzles.json` is described by `shared/src/schemas.ts` and
  `packages/puzzle-creator/README.md`.
- **[world-object-fx-conformance.json](world-object-fx-conformance.json)** — conformance vectors for the animated
  world-object effects (falls, flames, swinging bells, smoke, sparks, fountains…): inputs from the real objects and
  the frames `worldObjectFxFrame` gives for them. See STAGE_AGENT_INSTRUCTIONS §3.4.

Regenerate the kits and vectors after changing master puzzles: `npm run puzzles:export`; after changing the world
generator, `world-rules.json` or campaign content the generator reads: `npm run world:export`; the effect vectors
after changing an effect or the master world objects: `npm run world-objects:vectors` (the test suite fails if any are
out of date).
