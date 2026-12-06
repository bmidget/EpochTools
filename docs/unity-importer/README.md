# Unity importer hand-off

Everything a Unity-side developer (or AI coding agent) needs to bring **Puzzle Builder** and **Stage Creator** content into the game:

- **[AGENT_INSTRUCTIONS.md](AGENT_INSTRUCTIONS.md)** — Puzzle Builder importer: the world, the files, the exact rules
  interpreter, how to spawn a World Kit, placement, animations, conformance tests, a work plan and the questions to
  ask the team.
- **[STAGE_AGENT_INSTRUCTIONS.md](STAGE_AGENT_INSTRUCTIONS.md)** — Stage Creator importer: 3D stages (`area`, `interior`,
  `cave`, monuments), 2D side-view towns, traversal & connectors, `when`/`trigger` flags, `leadsTo`/`interiorStageId`
  links, deterministic variation/mirroring/foliage, and procedural caves.
- `schemas/` — JSON Schemas for the generated and production files: `world-kit.schema.json` (`puzzle_kits.json`),
  `conformance.schema.json` (`puzzle_conformance.json`), `prefabs.schema.json` (`prefabs.json`),
  `sites.schema.json` (`sites.json`). `puzzles.json` is described by `shared/src/schemas.ts` and
  `packages/puzzle-creator/README.md`.

Regenerate the kits and vectors after changing master puzzles: `npm run puzzles:export`
(the test suite fails if they are out of date).
