# World & Town Items (placeables) — Design & Status

`npm run dev:stage` → `http://127.0.0.1:4104` → **📦 Items** (top bar).

## Goal

The **world generator preview** will build a world map from scenarios, stages, towns, monuments and caves, and will
show how interactions play out in the current world. Before that, we need the small things that fill those places:
**items** (data name: **placeables**).

| Context | Where it lives | Status |
| --- | --- | --- |
| `world` | overworld stages and monuments (Stage Creator areas) | ✅ built |
| `town` | 2D side-view town layouts (`towns/<id>.json`) | ✅ built |
| `building` | interior stages | planned (in the schema, disabled in the catalogue) |
| `cave` | cave stages | planned (in the schema, disabled in the catalogue) |

## Decisions (from review)

| # | Question | Decision |
| --- | --- | --- |
| 1 | Naming | **`placeables`** in the data, "Items" in the UI. This avoids clashing with `items.json` (equipment) and `Sprites/Props/props.json` (puppet-interaction props). |
| 2 | Scatter config | A separate **`dressing.json`** (per biome × scene: `density`, `spacing`, optional `entries` weights). |
| 3 | Town preview | **Real town layouts from the start.** The Town scene renders `towns/<id>.json` as cardboard set pieces, and items placed there are saved into the layout's `props`. |
| 4 | Production art | Art is required **only for the epochs the item lists** (`placement.epochs`), plus each interaction state that looks different. |
| 5 | Prompts | A **Send to Gemini** button; the **full prompt is shown and editable**; a spot to enter the **API key** (stored only in the browser). |
| 6 | Interactions | The **known interactions** are in from the beginning (see below). |
| – | Storage | One file per item, like stages and towns. Drafts live in master with `status: draft \| production`, like the Stage Creator. |

## Files

```
data/master/BaseCampaign/
  placeables/<id>.json          one file per item (compact JSON, canonical key order)
  placeable-catalogue.json      contexts, categories, interaction kinds, town slots, mounts, near / avoid tags,
                                art style guide, brickUnits (1.2)
  dressing.json                 scatter density / spacing / entries per biome × scene (wild, town)
  towns/<id>.json → props[]     items placed in a town layout (Stage Creator validates them too)
data/master/Sprites/Placeables/<id>/<slot>.png     imported art (slot = base | <state> | <epoch>_<state>)
packages/stage-studio/src/
  placeableShapes.ts   26 procedural archetypes (card designs, params, palettes per epoch style, states)
  placeableModel.ts    defaults, look per epoch / state, validation, completeness, import parsing, diffs, prompts
  placeableScene.ts    town layout → set pieces, slots, auto-dressing (dressTown), wild scatter (scatterPlaceables)
  placeableStore.ts    files, sprites, image processing, JSON import, town props, dressing, refs, export + bake
  placeableApi.ts      HTTP routes
  rasterDesign.ts      card design → PNG in Node (foliage export and placeable baking)
packages/stage-studio/ui/
  items.js             Items mode: library, inspector tabs, dialogs, town panel, dressing panel
  ai.js                Gemini client (bring your own key)
  preview.js           + Town scene, placeables on stage, drafts, town props (place / drag / delete)
tests/stage-studio/    placeable-shapes, placeable-model, placeable-scene, placeable-server, placeable-data,
                       items-ui (headless Chrome); tests/stage-creator/town-model covers props
```

The model / shapes / scene modules are plain functions. They are shipped to the browser in `/ui/engine.js`
(`window.StageEngine`), so the editor runs exactly the code the tests cover. The Stage Creator's `townModel.ts` is
shipped alongside.

## Placeable JSON (v1)

```jsonc
{
  "schemaVersion": 1, "id": "tavern_sign", "name": "Tavern Sign", "status": "draft",
  "contexts": ["town"],                       // world | town (building | cave planned)
  "category": "sign", "tags": ["shop"], "description": "…",
  "source": { "kind": "procedural", "createdAt": "…" },   // procedural | image | json | agent | foliage | prop
  "size": { "height": [1.1, 1.2], "width": 1.3 },         // units (player = 2.4)
  "visual": {
    "mode": "procedural",                     // procedural | sprite
    "form": "standee", "cards": [1, 1], "flex": 0.25, "trunk": 0.75, "flip": false,
    "procedural": { "archetype": "hanging_sign", "params": { "icon": "mug" }, "palette": {}, "seed": "tavern_sign" },
    "sprite": "Placeables/x/base", "stateSprites": { "open": "Placeables/x/open" },     // sprite mode
    "epochs": { "sci_fi": { "procedural": { "params": {…}, "palette": {…}, "style": "fantasy" } } }
  },
  "footprint": { "w": 1, "d": 1, "blocksMovement": true },            // world
  "sideView": { "w": 1, "h": 1, "mount": "wall" },                      // town: ground | wall | hang | roof
  "placement": {
    "biomes": "any", "epochs": ["stone_age", "fantasy", "sci_fi"], "frequency": 0.6,
    "bands": ["mid"], "cluster": [1, 1], "spacing": 2, "maxPerStage": 0,
    "near": ["door"], "avoid": ["action_zone"], "town": { "slots": ["facade"] },
    "when": { "flags": ["…"], "notFlags": [] }                          // optional scenario condition
  },
  "interaction": { "kind": "readable", "params": { "text": "…" }, "trigger": { "setsFlags": [] } },
  "requests": [ { "id": "req_…", "kind": "art", "status": "open", "via": "gemini", "missing": ["art:fantasy:open"], "prompt": "…" } ]
}
```

**Palettes:** roles are `main` (body), `trim`, `accent` and `detail`. Missing roles come from the archetype's palette
for the epoch style, so an item with no overrides restyles itself per epoch automatically.

## Known interactions (`placeable-catalogue.json → interactionKinds`)

Each kind has params (typed, with `required` / `requiredWhen`), states (first = initial), whether states look
different, the player animation slot, and what the game already has ("hand-off").

| Kind | Params | States | Hand-off |
| --- | --- | --- | --- |
| readable | text*, loreId | — | town perch |
| loot | tier*, rewardCardId | closed → open (visual, one-shot) | hot spot `loot`, prefab `chest`, puppet prop `treasure_chest` |
| pickup | itemId, rewardCardId | present → taken | — |
| rest | restoresHp, scrubsCorruption | — | hot spot `safe_rest` |
| perch | overhears | — | town spot `perch` |
| switch | reach (hand / item), requiredKeyTag (when item); **needs trigger** | up → down (visual) | prefab `lever` |
| trigger | **needs trigger** | — | hot spot `trigger_zone` |
| obstacle | requiredKeyTag*, blocks | blocked → cleared (visual) | prefab `blocked_path` |
| pushable | weight | loose → in_place | prefab `crate` |
| door | leadsTo*, locked, requiredKeyTag (when locked) | closed → open (visual) | prefab `doorway`, puppet prop `wooden_door` |
| climb | height* | — | prefab `ladder` |
| light | litWhenFlag, toggle | lit → unlit (visual) | — |
| shop | npcId, note* | — | town spot `npc` |
| transform | requiredKeyTag*, targetEpochId*, toState* | before → after (visual) | `landmarkTransformations` |

## Drafts & production (completeness)

- **Drafts:** every new, imported or generated item is a draft. Drafts may be incomplete, show on the stage
  (toggle *Drafts*, outlined with *Mark drafts*) and are never exported.
- **Production:** *Mark production ready* (and any save as production) is refused with **422** while a blocking
  check fails:
  - a name;
  - a description;
  - a footprint (world) / side view (town);
  - epochs and biomes;
  - bands (world) / town slots (town);
  - required interaction params and triggers;
  - **art** for the base look of every listed epoch and every visual state.
- **What counts as art:**
  - Procedural art counts when the archetype draws that state.
  - Sprite art counts when the file exists.
- **Not blocking (shown only):** open requests and the Unity hand-off (done when a Unity request is marked done).
- **Export:** production only, via `/api/placeables/export`. Procedural art is baked to PNG
  (`Placeables/<id>/baked/<epoch>_<state>.png`) so the game only ever loads sprites.

## Prompts & Gemini

**Prompt kinds** (Prompts tab):

| Kind | What it contains |
| --- | --- |
| **Art** | The style guide, real size and pixel size, colours per epoch, states and exact deliverable file names. Targets all missing slots or one slot; the procedural render can be attached as a reference. |
| **Data** | The item JSON, the field reference, the interaction kinds, every valid id and the designer's notes. The answer is `{"placeable": {…}}` and goes straight into Import. |
| **Unity** | The prefab and handler to build, params, states, the animation slot and the existing hand-offs. |
| **Batch** | Dresses a town layout, monument or biome. The server builds the context: buildings, epoch variants and crises from `towns.json`, monument scenarios and lore. The answer is `{"placeables": […]}`. |

**Prompt actions:**
- The prompt is **generated and editable** ("edited" chip, ↻ Regenerate).
- **Copy** / **Download .md** log an *open request* on the item. Importing the answer closes it.
- **Send to Gemini** asks for confirmation, then:
  - art → image model → *Use as* (background removed, trimmed, saved into the slot);
  - data / batch → text model (JSON) → *Review & import*;
  - unity → plain text.

**Gemini settings:**
- The key field saves the key in this browser only (localStorage). It is sent only to Google.
- *Verify (free)* lists the models the key can use; the image and text models can be picked.
- A sibling `EpochToolsHub/gemini-ai-key` is offered automatically, like in Puppet Maker.

## On the stage

- **Wild scene (biome arena):**
  - Items scatter by band via `scatterPlaceables`, using their placement rules and `dressing.json`.
  - The combat action zones are kept clear, and items stand on cliff tops.
  - *⊕ Place on stage* hand-places an item (drag to move, Delete removes). This is a preview arrangement and is not
    saved to data.
- **Town scene:** pick any town layout. It becomes set pieces:
  - ground steps → slabs drawn as the floor;
  - terraces → decks on posts;
  - stairs, ladders;
  - buildings → houses / castle gate, with labels and chances (optional ones faded, or rolled with *Roll town*);
  - market stalls → standees;
  - monuments → plinths.

  How it behaves:
  - The camera follows the ground height; the mouse wheel scrolls along the street, Ctrl + wheel (or the slider)
    zooms, and the player stands in the middle for scale.
  - **Place** clicks an item onto the nearest surface: depth and lift come from the mount, and positions snap to
    quarter bricks.
  - Placed props can be dragged (snapping to surfaces) or deleted, and edited in the town panel (depth, lift, flip,
    always / chance, state).
  - **Save town** writes `props` (validated like in the Stage Creator, 422 on errors).
  - **Auto-dress** fills the town's slots by seed: street, beside a door, facade (wall / hang mounts), between
    buildings, terrace, foreground.
- **Epochs:** the top-bar Epoch switch restyles every procedural item and applies the epoch look (tints, moss /
  snow / circuits, rim light).
- **Stage Creator:** `/towns` shows placed props as amber diamonds (read-only).

## API (Stage Studio)

| Route | |
| --- | --- |
| `GET /api/placeables` · `POST` | library (summaries, items, catalogue, refs incl. flags / key tags / sprites, usage, dressing) · create `{archetype?, name?, id?, contexts?}` or `{item}` |
| `GET/PUT/DELETE /api/placeables/:id` | load (+ validation, completeness, usedBy) · save (422 production + incomplete) · delete (409 while used, `?force=1`) |
| `POST /api/placeables/:id/duplicate · rename · promote · demote` | rename updates town props and dressing entries |
| `POST /api/placeables/:id/requests` · `PUT …/requests/:reqId` | log / close / delete requests |
| `POST /api/placeables/import/image[?commit=1]` | `{dataUrl, removeBackground?, slot?, id? \| create?}` — dry run returns the cut-out preview |
| `POST /api/placeables/import/json[?commit=1]` | `{text \| data, resolutions?}` — dry run returns per-entry action, diff, validation |
| `POST /api/placeables/import/from` | `{from: prop \| foliage, id}` |
| `GET /api/placeables/brief-context?target=town:…\|monument:…\|biome:…` | batch brief context |
| `GET/POST /api/placeables/export` | production bundle / write it (+ baked PNGs, copied sprites) |
| `GET/PUT /api/dressing` · `GET /api/town-layouts[/:id]` · `PUT /api/town-layouts/:id/props` | scatter settings · town layouts and their props |
| `GET /api/stage-definitions` · `GET /api/hub-gemini-key` | Stage Creator catalogue · optional hub key |

## Content

14 draft items ship as examples:

| Context | Items |
| --- | --- |
| Town | iron lamp post, spice stall, street bench, tavern sign, flower box, notice board, festival bunting |
| World | crossroads signpost, traveller's campfire, hidden cache, sand drift (needs the Wind Bellows' `clear_sand`), old lever |
| Both | oak barrel, supply crates |

Sun-Dune Oasis has 8 hand-placed props: a lamp by the inn, the Tipsy Cog's sign and barrel, a bench in the square,
a notice board, bunting between the houses, and a lamp and crates (60 %) on the terrace.

## Next steps

1. **Review the drafts** and promote them. Replace procedural art with painted art where it matters (Prompts →
   Art → Gemini or an artist).
2. **Stage Creator hook-up (world):**
   - Production `world` placeables as overlay / object types (`type: "placeable"`, key = id).
   - A `dressing` mix for foliage zones.
   - Port `scatterPlaceables` into `foliagePreview`-style stage previews.
3. **World generator preview** — *in place*: its own app, `npm run dev:world-gen` (`packages/world-gen/`,
   docs/world-generation/WORLD_GENERATION.md). It uses town layouts (rolled, mirrored, props drawn flat in the 2D
   town with their real art per epoch), obstacle placeables, and in ▶ What can I do now each placed item's
   interaction (readable, loot, switch, obstacle, transform, light, perch, shop…) with its `placement.when` and
   `trigger.setsFlags`, so item → flag → what it opens is visible. Still to do:
   - Consume `dressing.json` / `dressTown` (auto-dressed towns) and `scatterPlaceables` in the wild rooms.
   - Draw production world placeables on the map rooms.
4. **In-building and in-cave** contexts: enable them in the catalogue and add interior slots (beside walls, on
   tables, hearths) and cave slots (ledges, pools).
5. Ideas:
   - Box-form (3D cardboard) placeables.
   - Per-state procedural tweaks.
   - Sprite sheets from one Gemini image with all epochs.
   - Stage Creator town editor support for placing props directly.
