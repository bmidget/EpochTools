# Puppets — start here

This folder is the source of truth for how EpochDeckbuilder's 2D paper puppets are **defined,
stored and animated**. The game engine implements what these documents describe; the Puppet Maker
studio (`packages/puppet-maker`) is the authoring tool and the reference implementation.

> Originally the puppet code was ported *from* Unity. That direction has flipped: the data formats
> and the TypeScript engine modules in `packages/puppet-maker/src/engine/` (plus `src/rig.ts`) are
> now authoritative, and every rule below is covered by tests in `tests/puppet-maker/`.

## Reading order

| Document | What it answers |
| --- | --- |
| [format.md](format.md) | Every field of a puppet, its rig and where files live. `single_image` vs `layered`. Replacing master puppets. Height in feet & inches. |
| [layers-and-outfits.md](layers-and-outfits.md) | Clothing layers (base, pants, shoes, shirt, jacket/cloak, gloves, hair, hat), zones (behind / under / over / front), draw order, soft joints & stiff garments, sizing and resizing outfits to other bodies, importing layered sheets. |
| [animation-clips.md](animation-clips.md) | Pose-to-pose clips with **stops & holds**: timing, easing, angle conventions, limb depth (arms in front of the body), reach targets (hands on props), overlapping action, markers, props, items. |
| [animation-set.md](animation-set.md) | The **ideal animation set** every puppet should cover (doors, chests, swords …), fallbacks, props, staging rules. |
| [face.md](face.md) | Feature faces (eye / nose / mouth sets placed on a faceless head) and the expression engine. |
| [ai-assist.md](ai-assist.md) | The bring-your-own-key Gemini tools: splitting a character into layers, fill-ins, face sets. |
| [decisions.md](decisions.md) | Why things are the way they are (decision log) and known limits / next steps. |

## The model in one page

```
Puppet (puppets.json)
├─ rig            front + back views; nodes = bones with sprites, pivots, draw order, motion
├─ composition    "layered"  → the rig is a bare BASE BODY; clothes come from the wardrobe
│                 "single_image" → clothes are baked into the body art; never draw outfits on it
├─ outfit         layered only: garment per slot (pants, shoes, shirt, jacket, gloves, hair, hat)
├─ height         feet & inches (soles → top of head) → size.height in metres (world placement)
├─ bodyType       slim / curvy / stout / custom — picks garment variants
├─ features       face: eye / nose / mouth sets + placement on the faceless head
├─ animations     optional per-puppet clip choice per animation-set slot
└─ replaces       optional: the master puppet this puppet stands in for

Shared libraries (data/<scope>/Sprites/…)
├─ Wardrobe/wardrobe.json      garments (pieces per view, each riding one bone)
├─ Animations/clips.json       clips (stops & holds)
├─ Animations/animation_set.json  the ideal set: slots → default clip / procedural preset
├─ FaceParts/face_sets.json    eye / nose / mouth sets (one sprite per expression)
└─ Props/props.json            props used by clips (door, treasure chest) + reference held items
```

* **Views**: only `front` and `back`. Both can face left or right — the game mirrors the whole
  puppet horizontally (paper flip). Limb sides (`_l` / `_r`) are *screen* sides as drawn with the art
  facing right (`rig.motion.facing`); `_r` is the limb on the side the character faces.
* **Master vs playground**: `data/master` is the shipped game data and is never written by the
  tools. The studio writes to `data/playground`; in the *merged* scope a playground record with the
  same id overrides the master one (clips, garments, face sets). Puppets are special: a master puppet
  stays read-only and is taken over by a new puppet declaring `replaces`.

## Where the code is

| Concern | Module | Tests |
| --- | --- | --- |
| Layers, outfits, fitting, draw order | `packages/puppet-maker/src/engine/layers.ts` | `tests/puppet-maker/layers-outfits.test.ts`, `soft-joints.test.ts` |
| Soft joints (bending art around joints) | `src/engine/skin.ts` (+ `ui/renderer.js → drawSkinnedNode`) | `soft-joints.test.ts` |
| Limb depth, reach targets (IK), overlap | `src/engine/clips.ts`, `src/engine/reach.ts`, `src/engine/layers.ts` (`sortForDraw`), `ui/renderer.js → applyReach` | `depth-reach.test.ts` |
| Height in feet & inches → world size | `src/engine/stature.ts` | `stature.test.ts` |
| Clips (sampling, easing, markers, screen conversion) | `src/engine/clips.ts` | `clips.test.ts` |
| Animation set coverage | `src/engine/animationSet.ts` | `clips.test.ts` |
| Feature faces | `src/engine/face.ts` | `face-features.test.ts` |
| Held items: grip frame, grip types, profiles, finger overlays | `src/engine/held.ts` (+ `ui/renderer.js`, `ui/scene.js`) | `held-items.test.ts` |
| Rig check (bones, widths, pelvis, grips) | `src/engine/rigCheck.ts` | `placement-joints.test.ts` |
| Cut check (seams vs the automatic cut) | `src/spriteImport/seamCheck.ts` | `placement-joints.test.ts` |
| Placement (snap, copy, "skin showing"), leftover white, island remap | `src/spriteImport/garments.ts`, `pipeline.ts`, `background.ts`, `layout.ts`, `session.ts` | `placement-joints.test.ts` |
| Expression engine, gait, springs | `src/rig.ts` | `face-features.test.ts`, `rig-fidelity.test.ts` |
| Gemini request / response / prompts | `src/engine/gemini.ts` | `ai-gemini.test.ts` |
| Layered sheet import (tags, fit & size, cut, zones) | `src/spriteImport/garments.ts` (+ `pipeline.ts`, `assemble.ts`) | `layered-import.test.ts` |
| Face sheet → face set | `src/faceSheet.ts` | `ai-gemini.test.ts`, `studio-api.test.ts` |
| Built-in art (face parts, door, chest, sword) | `src/art/*.ts`, `scripts/generate-puppet-art.ts` | `face-features.test.ts` |
| Asset library loading / saving | `shared/src/puppetAssets.ts` | `studio-api.test.ts` |
| HTTP API | `src/server.ts`, `src/importApi.ts`, `src/studioApi.ts` | `studio-api.test.ts`, `sprite-import-api.test.ts` |
| Studio UI | `ui/app.js`, `ui/importer.js`, `ui/sections/*.js`, `ui/renderer.js`, `ui/playback.js`, `ui/scene.js`, `ui/stress.js` | `studio-ui.test.ts` (headless Chrome) |
| Rendering in Node (contact sheets, render tests) | `scripts/render-puppet.ts`, `scripts/lib/softCanvas.ts` | `held-items.test.ts` |

The engine modules are plain, DOM-free TypeScript with erasable syntax only. The studio server
serves them to the browser type-stripped (`GET /src/engine/*.ts`, Node's `stripTypeScriptTypes`),
so **the preview runs exactly the code the tests run** — and a game engine port can be checked
against the same tests.

## Running

```bash
npm run dev:puppets                 # http://127.0.0.1:4102 — the Create / Edit studio
npm run gen:puppet-art              # regenerate face parts, props, the reference sword and held item profiles
npm run render:puppet -- --puppet pg_ai_layers_mxc53jt6 --clips all --views front,back --out /tmp/girl.png
                                    # contact sheet of a puppet with the studio's own renderer (no browser)
node packages/puppet-maker/scripts/clean-item-sprites.ts   # peel generator white borders off item art
node packages/puppet-maker/scripts/migrate-clip-items.ts   # legacy clip item angles → hand frame (idempotent)
node --test tests/puppet-maker/*.test.ts   # all puppet tests (UI tests run when CHROME_PATH points at Chrome)
```
