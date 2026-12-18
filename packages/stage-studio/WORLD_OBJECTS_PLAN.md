# World Objects Maker — Plan

Status: **phases 0–7 implemented** (four with noted differences, see §9) · Lives in: Stage Studio (`npm run dev:stage` → `http://127.0.0.1:4104`,
**📦 World Objects** in the top bar)

> **Built:** 84 world objects (every placed catalogue object and overlay item, every special object, all six
> monuments' hero and support objects, the four town monuments, the four epoch landmarks, the puzzle prefabs,
> connector skins and the 11 town buildings) from 31 procedural generators, each with its three epochs and its states; import and AI (Gemini,
> attached key) art; bake + Unity export. Files: `src/worldObjects.ts` (engine), `src/worldObjectStore.ts`,
> `src/worldObjectCatalog.ts`, `src/worldObjectArt.ts`, `src/exportWorldObjects.ts`, `ui/objects.js`,
> `scripts/seed-world-objects.ts`; data in `data/master/BaseCampaign/world-objects.json`.

Build the visuals for things in the world: crates, fences, signposts, campfires, wells, and also the monument
objects such as the Elder Bough, the Harbor Ship and Erana's Runestone. The maker adds a second mode to the
foliage workbench. Objects use the same papercraft stage, wind, epoch looks and cast-for-scale that foliage uses.
An object's art can be made in three ways:

1. **Import** an image (PNG / sheet), clean it and anchor it.
2. **Define + AI**: describe it (or let a monument describe it) and generate it with the attached Gemini key.
3. **Procedural**: build it from a generator using setting pickers (material, wear, epoch, size…) and tweak
   sliders, deterministic per seed.

---

## 1. What already exists (and what we reuse)

| Existing piece | Where | How the maker uses it |
| --- | --- | --- |
| Papercraft preview: camera, floor, backdrop, wind, cursor bend, cast, sprite "Place" tool | `stage-studio/ui/preview.js` | Same canvas; objects render on the stage next to Mortimer for scale |
| Flat die-cut card designs (`CardDesign`, palettes, faces on flowers) | `stage-studio/src/cardboardShapes.ts` | **Standee** objects (signposts, fences, scarecrow, ship) |
| 3D folded cardboard (extrusions, pyramids, pattern lines, decals) | `stage-studio/src/setPieces.ts` | **Folded** objects (crates, barrels, wells, tables, runestone) |
| Epoch looks (tint, HSV, moss / snow / circuits overlay, silhouette, rim) | `stageEngine.resolveEpochLook` | Applied to every object so it matches foliage per epoch |
| Shipping rule: plain functions → `/ui/engine.js`; the same code is tested | `stage-studio/src/server.ts` | New `worldObjects.ts` follows the same rule |
| Master + playground merge, validate-on-save, hot reload | `foliageStore.ts`, `server.ts` | New `WorldObjectStore` uses the identical pattern |
| PNG export to Unity `Assets/Resources/Foliage` | `exportFoliage.ts` | New `exportWorldObjects.ts` |
| Object catalogue: `objects` (footprint w/d, height in bricks), `overlay`, `specialObjects`, `townBuildings` | `data/master/BaseCampaign/stage-definitions.json` | **The link target.** A world object is the visual for a catalogue key |
| Stages that place those keys, with `when` flags / `trigger`s | `data/master/BaseCampaign/stages/*.json` | Usage counts, state list (e.g. ship docked / absent) |
| Monuments: lore, scenarios, `epochSkins.propTheme`, palette / accent hex | `monuments.json` | Auto-fill the definition and AI prompt of monument objects |
| Epoch landmarks + state chain (`desert_boulder`: boulder → geyser → turbine) | `epochs.json` | Special objects with epoch states |
| Puzzle prefabs (lever, pressure plate, gate, mirror…) | `prefabs.json` | Art for mechanisms (states) |
| Existing prop art (chest base / lid / inside, door frame / panel) | `Sprites/Props/*`, `props.json` | First **import** test case (layered, stateful) |
| Gemini BYO-key helpers, hub key probe, background removal, trim, PNG encode | `puppet-maker/src/engine/gemini.ts`, `ui/ai.js`, `src/spriteImport/{background,raster}.ts` | Shared, not copied (see §6) |

Nothing in the catalogue has art yet. The Unity importer notes ask (open question 3 in `docs/unity-importer/STAGE_AGENT_INSTRUCTIONS.md`)
where the special-object prefabs come from. This tool is the answer.

---

## 2. Decisions (agreed)

| # | Question | Decision |
| --- | --- | --- |
| 1 | Scale: Stage Creator uses bricks; Stage Studio uses world units | **1 brick = 1 world unit**, with cartoony, chunky proportions: props read big next to a character (a crate is a full brick, about knee-to-hip on Mortimer at 2.43; a lantern post is 3 bricks with a fat lantern; heads, bells and signs are oversized). Sizes match the catalogue (table 1, pillar 6, lighthouse 10) and `props.json` (chest 0.95 × 0.6). The foliage `house` set piece (height 1.8) stays diorama scale as a background piece |
| 2 | Where do definitions live? | **`data/master/BaseCampaign/world-objects.json`**, with a playground overlay at `data/playground/stage/world-objects.json`, merged by id the same way as `foliage.json` cutouts |
| 3 | Where does art live? | **Drafts in `data/playground/sprites/WorldObjects/<id>/…`. "Promote" copies them to `data/master/Sprites/WorldObjects/<id>/…`** |
| 4 | One object per catalogue key, or several? | **Many-to-one.** Each catalogue key has one *default* world object plus optional variants (biome / monument / seed variants) |
| 5 | Is the "attached API key" the EpochToolsHub `gemini-ai-key` file? | **Yes.** Same flow as Puppet Maker: probe `/api/hub-gemini-key`, fall back to a key typed in the browser, store it only in `localStorage`, send it only to Google, never write it to `data/` |
| 6 | Can AI art be 3D? | **AI output is always a standee (flat card) or a layered standee.** Folded objects stay procedural. Later, AI art may be printed onto the front face of a folded object |
| 7 | Unity format for folded objects | **Phase 1: bake every object to PNG standees (per epoch × state) like foliage.** Later: optionally export the face list as a mesh |
| 8 | New special-object keys for monuments (see §8.2) | **Registered in the Stage Creator catalogue and placed in the monument stages** next to the trigger zones / NPC places they decorate (those keep their behaviour). The rope bridge is a connector skin (`connectorTypes:rope_bridge` + monument link), not a special key |
| 9 | Interiors | **Made now** (Tier 3 furniture); the showcase previews them on the stage floor |

---

## 3. Data model — `world-objects.json`

```jsonc
{
  "schemaVersion": 1,
  "objects": [
    {
      "id": "crate",                                   // slug, unique
      "label": "Crate",
      "category": "container",                         // see category list below
      "scope": "generic",                              // generic | monument | town_monument | epoch_landmark | puzzle
      "status": "draft",                               // draft | production
      "links": [                                       // which catalogue keys this object is the visual for
        { "catalogue": "overlay", "key": "crate", "default": true },
        { "catalogue": "prefabs", "key": "crate" }
      ],
      "monument": null,                                // monument objects: { "monumentId", "role": "hero"|"support", "scenarioIds": [] }
      "size": { "w": 1, "d": 1, "h": 1 },             // bricks; prefilled from the linked catalogue entry
      "biomes": ["*"],                                 // or ["forest", "tundra"]
      "form": "folded",                                // standee | folded | layered
      "source": {                                      // how the base (fantasy) look is made
        "type": "procedural",                          // procedural | sprite | ai
        "generator": "box",
        "params": { "material": "planks", "bands": 2, "wear": 0.3, "lean": 0 },
        "seed": "crate"
      },
      "palette": { "main": "#B5835A", "dark": "#7A5234", "light": "#D9B38C", "accent": "#C9A24D" },
      "epochs": {                                      // per-epoch treatment
        "stone_age": { "mode": "swap", "label": "Wicker basket", "source": { "type": "procedural", "generator": "basket", "params": {} } },
        "fantasy":   { "mode": "look" },               // look = base art + epochLook tint / overlay / rim
        "sci_fi":    { "mode": "swap", "label": "Cargo pod", "source": { "type": "sprite", "sprite": "WorldObjects/crate/sci_fi" } }
      },
      "states": [                                      // chest: closed/open · ship: docked/absent · farmhouse: day/night
        { "id": "default", "when": null }              // a state may also hide the object ("hidden": true) or bring its
      ],                                               // own art ("source": …), e.g. desert boulder → geyser → turbine
      "motion": { "sway": 0, "flicker": 0, "bob": 0, "spin": 0 },  // wind-reactive ribbons, flames, bobbing ships
      "emission": null,                                // { "color": "#FFD27A", "amount": 0.8 } for lanterns / runes / circuits
      "anchor": [0.5, 1.0],                            // standee base point (fraction of the image)
      "faces": null                                    // talking objects: { "set": "...", "states": ["slumbering","awake"] } (Elder Bough)
    }
  ]
}
```

**Categories:** `container` · `fence` · `light` (lanterns, torches, campfires, candles) · `marker` (signposts,
headstones, notice boards) · `clutter` (rubble, stalagmites, crystals, mushrooms) · `furniture` · `structure`
(well, tent, hut, warehouse, lighthouse) · `mechanism` (puzzle) · `landmark` (monument and epoch objects).

**Art provenance** (on `sprite` and `ai` sources): `{ "origin": "import"|"ai", "file": "...", "model": "...",
"prompt": "...", "promptVersion": 1, "referenceImage": "...", "createdAt": "..." }`. This is never the key. The
validator rejects anything that `looksLikeKey()`.

**Epoch modes:** `look` uses the base art with the existing epoch look applied (cheap, consistent). `swap` uses
a different generator or sprite for that epoch, for when the object really changes form (torch → oil lantern →
glow-lamp). Monument objects always `swap`, because `epochSkins.propTheme` asks for different things
(mossy_megalith / runestone_shrine / overgrown_relay).

**States** map to the stage's `when` flags, e.g. `harbor_ship.states = [{id:"docked", when:{flags:["harbor:ship_docked"]}}, {id:"absent"}]`.
The preview has a state toggle. Export writes one image per epoch × state.

---

## 4. The three ways to make an object

### 4.1 Procedural (setting pickers + tweaks)

`packages/stage-studio/src/worldObjects.ts` contains pure, deterministic, tested functions shipped in
`/ui/engine.js`. It builds on the `setPieces.ts` primitives (`extrudeProfile`, `pyramidFaces`, `patternLines`,
`decorateFaces`, `planeRect`) and on `cardboardShapes.ts` (`CardDesign`, palettes, `cuteFace`).

```
buildWorldObject(def, { epoch, state, seed }) → { form: 'folded', parts: SetPart[] } | { form: 'standee', design: CardDesign }
worldObjectGenerators() → [{ id, form, params: [{ key, type, min, max, step, default, options }] }]
worldObjectBounds(result) → { w, d, h }     // must fit def.size (validator warns when it doesn't)
```

Generator families (about 12 cover the first 60 objects):

| Generator | Form | Makes |
| --- | --- | --- |
| `box` | folded | crate, chest body, table, long table, bed, counter, desk, wardrobe, bookshelf, altar, kitchen range |
| `drum` (n-sided prism) | folded | barrel, well, pillar, tower, lighthouse, fountain basin |
| `stone` (standing slab) | folded | runestone, headstone, monolith, big rock, ruin wall, anvil |
| `prism` | folded | tent, hut roof, lean-to |
| `log` | folded | fallen log, woodpile, bench |
| `post_sign` | standee | signpost, notice board, lantern post, torch, bridge post with ribbons |
| `rail` | standee | fences: stick / picket / rail / iron / laser rail |
| `flame` | standee (animated) | campfire, candles, torch flame, braziers |
| `cluster` | standee (crossed cards) | crystals, glow mushrooms, stalagmites, rubble |
| `figure` | standee | scarecrow, statue silhouette |
| `hull` | standee | ship / canoe / hover skiff (side-view) |
| `cascade` | standee (animated, layered) | waterfall ribbons, mist |

**Setting pickers** (same for every generator; each maps to generator params):
Biome · Epoch · Material (wood / planks / stone / brick / metal / bone / wicker / cloth / crystal / ice) ·
Wear (new / worn / ruined) · Size preset (S / M / L, or the catalogue footprint) · Palette (auto from biome /
monument `paletteHex` + `accentHex`, or custom).

**Tweaks:** each generator's own sliders (plank count, bands, roundness, lean, moss / snow, rim, flame height…)
plus seed re-roll 🎲 and "lock seed". Every control is bound to a JSON path, exactly like the foliage sidebar.

### 4.2 Import

Drop a PNG / JPG / sheet. The pipeline is: background removal (`spriteImport/background.ts`) → trim →
set the base anchor (click the foot line) → optional split into layers (chest base / lid / inside, door
frame / panel) → save to the playground sprites. **First test case:** re-import
`Sprites/Props/treasure_chest` and `wooden_door` as layered, stateful world objects.

### 4.3 Define + AI (attached key)

- **Key:** the Stage Studio gets `/api/hub-gemini-key` (the same handler as Puppet Maker, moved to shared
  code). The AI panel shows the key state (none / saved / verified / invalid). AI buttons are disabled without
  a key.
- **Prompt builder** (pure, tested): `worldObjectPrompt(def, { epoch, biome, state, notes })`. It combines:
  - the house art guide: die-cut painted cardboard, 2.5D papercraft style, 2–3 flat tones, ink lines, front-facing,
    base on the bottom edge, plain flat background for removal, no shadows, no text;
  - the object definition: label, category, size ratio, material, palette;
  - for monument objects, auto-context: the monument's `loreText` and `propTheme` for that epoch, its
    palette / accent hex, and the descriptions of the scenarios that mention the object.
- **Reference image (optional):** send the *procedural render* as a composition guide. The AI then keeps the
  footprint and proportions, and gives us a predictable silhouette.
- **Candidates:** ask for 2–4, pick one, then it runs through the import pipeline (background removal, trim,
  anchor). The result is a **draft**, like Puppet Maker.
- **Batch actions** (each needs a cost confirmation first): *Generate epoch set* (3 calls), *Generate states*,
  *Fill missing art for this monument*.
- **Text model assist (optional):** "Describe from monument" fills in the label, category, size, states and
  epoch labels from the monument record as JSON, for the designer to review.

---

## 5. UI (Stage Studio)

- **Top bar:** a mode switch **Foliage | World Objects**. The biome / epoch / seed pickers stay shared.
- **Library (left drawer in World Objects mode):**
  - grouped by category, with filters: Generic / ★ Monument / Town monument / Epoch landmark / Puzzle;
  - "Missing art", "Used in stages", Draft / Production;
  - each row shows a thumbnail, link chips (`overlay:crate`) and a usage count.
- **Preview (same canvas):**
  - the object stands centre-stage on a 1-brick grid with Mortimer beside it for scale;
  - toggles for epoch (with a 3-up "compare epochs" view), state and day / night (lanterns, the orchard door);
  - wind, so ribbons, flags and flames move;
  - "Show in scene" drops it into the current foliage scene. It can also be placed with the existing
    **+ Place** tool, because world objects appear in `/api/stage-props`.
- **Sidebar panels:**
  1. **Definition:** id, label, category, scope, links (with a picker of catalogue keys), size (prefilled from
     the catalogue), biomes.
  2. **Monument link:** monument picker; role hero / support; scenario checkboxes; shows lore and propTheme
     per epoch.
  3. **Look:** source tabs **Procedural | Import | AI**, then the pickers and tweaks, or the file, or the prompt
     and candidates.
  4. **Epochs & States:** per-epoch mode (look / swap) and source, plus the state list with `when` flags.
  5. **Motion & Light:** sway, flicker, bob, emission.
  6. **Usage:** which stages / towns place the linked keys (click to open in Stage Creator :4105).
- **Coverage view:** a table of every catalogue key (overlay, objects, specialObjects, townBuildings, prefabs,
  epoch landmarkIds) with columns *has object*, *art per epoch*, *states* and *used by*. This is the team's
  to-do list, and the §8 priorities are pre-sorted in it.
- **Save / Revert / Validation** work exactly as for foliage (validate-on-save, inline issues, and unsaved
  drafts survive a reload).

---

## 6. Server & shared code

New endpoints on the Stage Studio server:

| Endpoint | Purpose |
| --- | --- |
| `GET /api/world-objects?scope=` | merged definitions + validation |
| `PUT /api/world-objects?target=playground\|master` | validate + save (hot-reload muted for the saving page) |
| `POST /api/world-objects/:id/art` | `{ epoch, state, layer?, pngBase64, provenance }` → writes the playground sprite |
| `POST /api/world-objects/:id/promote` | copy playground art + definition to master |
| `GET /api/world-objects/coverage` | catalogue keys × objects × stage / town usage |
| `GET /api/monuments` | read-only monuments (for the link panel and prompt context) |
| `GET /api/hub-gemini-key` | same contract as Puppet Maker |

Refactors, so nothing is copied:
- `puppet-maker/src/engine/gemini.ts`: move the generic parts (request builders, parsers, key status, model
  lists) to `shared/src/gemini.ts`. The puppet prompts stay in puppet-maker.
- Move the hub key handler to `shared/src/hubKey.ts`, used by both servers.
- Move the background removal and PNG encoding used by import to `shared/` (or import them cross-package,
  as `exportFoliage.ts` already does with `raster.ts`).
- Add `WorldObjectsFile` / `WorldObjectDefinition` to `shared/src/schemas.ts`.

---

## 7. Validation, export, tests

**Validator** (`validateWorldObjects(file, catalogue, monuments, epochs)`):
- **Errors:**
  - ids are unique slugs;
  - links resolve to catalogue keys;
  - monument and scenario ids exist;
  - epoch keys are known;
  - state ids are unique and `when` is well formed;
  - generator and params are in range;
  - sprite files exist;
  - provenance contains no key.
- **Warnings:**
  - the built bounds differ from the catalogue footprint by more than 25 %;
  - a catalogue key has more than one `default`;
  - a production object is missing art for some epoch × state.
- **Infos:**
  - catalogue keys without any world object (the coverage count).

**Export:** `exportWorldObjects.ts` writes per-epoch × state trimmed PNGs + `world-objects.json` into Unity
`Assets/Resources/WorldObjects/`. Stage Creator's `stages.json` export adds `visual: <worldObjectId>` next to
each `specialObjects` entry.

**Tests** (`tests/stage-studio/world-objects*.test.ts`, same style as the foliage ones):
- Generators: deterministic per seed, bounds fit the size, every param extreme builds.
- Prompt builder: contains the monument lore / propTheme, never contains a key.
- Validator cases, and the store merge (playground over master by id).
- Server: CRUD, art upload, coverage, hub key.
- Headless-Chrome UI: switch mode, pick an object, change epoch / state, tweak, save.
- Data integrity: every `specialObjects` key has a world object (warning until Phase 5, then an error).

---

## 8. Which objects, in which order

The ranking uses the stage data (how often each key is placed across the 15 stages), its gameplay role (rest,
loot, navigation, triggers), whether a monument needs it, and how many biomes use it.

Overlay placements today: tree 265, pine 289, bush 124, tall_grass 119, flowers 111, rock 64 (already covered by
foliage cutouts), **fence 46, stool 18, rubble 11, crate 8, crystals 7, candles 6, mushrooms 6, barrel 5,
stalagmite 5.** Object placements: **bed 10, pillar 10, table 9, long_table 7, big_rock 7, wardrobe 4, house 4,
tent 4, bookshelf 3, altar 3**, then 1–2 each for the rest.

### 8.1 Generic objects

**Tier 1: the core outdoor kit (build first; every biome, most-used or gameplay-critical)**

| # | Object | Links | Form / generator | Epoch forms (stone / fantasy / sci-fi) | States | Why |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | **Fence** | overlay `fence` | standee / `rail` | stick & bone · rail / picket · laser rail | — | Most-placed non-foliage item (46) |
| 2 | **Crate** | overlay `crate`, prefab `crate` | folded / `box` | wicker basket · wooden crate · cargo pod | — | Harbor, camps, pushable puzzle block |
| 3 | **Barrel** | overlay `barrel` | folded / `drum` | clay urn · barrel · fuel drum | — | Pairs with crates everywhere |
| 4 | **Treasure chest** | object `chest`, prefab `chest`, `loot` hot spot | layered (import existing art) | log coffer · chest · lockbox | closed / open | Loot spots; proves the import + states pipeline |
| 5 | **Campfire** *(new key)* | `safe_rest` hot spot visual | standee / `flame` (animated) | fire pit · campfire & pot · heat beacon | lit / out | Rest points currently have no visual |
| 6 | **Signpost** *(new key)* | entrance / `leadsTo` visual | standee / `post_sign` | ochre-arrow cairn · wooden signpost · holo-sign | — | Navigation at every stage exit |
| 7 | **Lantern post / torch** *(new key)* | light | standee / `post_sign` + emission | torch · oil lantern · glow-lamp | lit / unlit | Night behaviours, lantern-lit harbor |
| 8 | **Big rock** | object `big_rock` | alias of the foliage rock cutouts at 2×2×2 | (foliage epoch look) | — | 7 placements; nearly free |
| 9 | **Fallen log** | object `fallen_log` | folded / `log` | — (look) | — | Forest staple; cover and seating |
| 10 | **Ruin wall** | object `ruin_wall` | folded / `stone` | barrow stones · ruined wall · collapsed bulkhead | — | Ruins appear in every epoch's lore |
| 11 | **Tent** | object `tent` | folded / `prism` | hide lean-to · canvas tent · pop-up shelter | — | 4 placements (Windgap camps) |
| 12 | **Well** | object `well` | folded / `drum` | stone ring · well & winch · pump head | — | Towns / castle garden |

**Tier 2: cave clutter and ground detail (cheap; the `cluster` generator makes most of them)**
Stalagmite, crystals (emission), glow mushrooms (emission), rubble, stool, candles (animated flame), plus a
new **gravestone** (needed by Strawland Orchard anyway) and a new **woodpile / hay bale** for farms and camps.

**Tier 3: interiors (Tavern, Inn, Castle drafts)**
Bed (10), pillar (10), table (9), long table (7), wardrobe (4), bookshelf (3), altar (3), fireplace (animated),
throne, bar counter, kitchen range, reception desk. *The preview needs an "interior" backdrop (floor + back
wall, no sky); see open question 4.*

**Tier 4: big structures and town buildings**
Warehouse, dock crane, lighthouse (emission), tower, hut, market stall. Houses, castles and castle walls already
exist as set pieces; link them instead of rebuilding them.

**Tier 5: puzzle mechanisms (art with states; behaviour stays in Puzzle Creator)**
Lever (up / down), pressure plate (up / down), gate and doorway (open / closed), ladder, clockwork lift, vine
curtain (sways), mirror (rotations), beam emitter, light crystal (off / on), wall switch, loose boulder.

**Connector skins:** ladder, bridge and rope bridge. Stairs and ramp already exist as set pieces.

### 8.2 Special objects linked to monuments

Each monument gets a **hero** object (its identity) and the **support** objects its scenarios mention. Monument
objects always use per-epoch `swap` art driven by `epochSkins.propTheme`, and are auto-filled from
`monuments.json`. ★ = key already registered in the catalogue; ＋ = new key to register (decision 8).

| Monument | Object | Key | Epoch forms (propTheme) | States / motion | Replaces / decorates |
| --- | --- | --- | --- | --- | --- |
| **Sunlit Glade** | **Erana's Runestone** (hero) | ★ `sunlit_runestone` | mossy megalith · runestone shrine · overgrown relay | glowing runes (emission), sunbeam cards | already placed |
| | Sparkling dig-spot | ＋ `glade_dig_spot` | buried flint glint · brass glint · beacon ping | hidden / glinting / dug | `trigger_zone` "Sparkling dig-spot" |
| **Elder Bough** | **The Elder Bough** (hero) | ★ `big_talking_tree` | ochre-spiral totem tree · talking elder tree · bio-spire archive | **faces:** slumbering / awake / talking (hinged brow, clacking jaw, sap tears); leaves sway | already placed (also used at Riverside Shrine) |
| **Thunderfall Basin** | **The Great Falls** (hero) | ＋ `thunderfall_falls` | glacial cascade · enchanted pleated falls · hydro spillway | animated ribbons + mist; night fairy motes | *nothing today:* "The Giant Waterfall" has no object |
| | Hidden alcove mouth | ＋ `thunderfall_alcove` | rock shelf · dry smugglers' alcove · turbine intake | hidden / revealed | `npc_anchor` "Hermit's alcove" |
| **Windgap Crossing** | **Rope-bridge skin** (hero) | ＋ `windgap_rope_bridge` (connector skin) | sinew & cedar · timber & rope · cable catwalk | sways with the wind | `rope_bridge` connector |
| | Ribbon posts | ＋ `windgap_ribbon_post` | sinew-tied stakes · prayer-ribbon posts · cable stanchion | ribbons whip in the wind (a perfect use of the wind system) | bridge ends |
| **Strawland Orchard** | **Crooked Scarecrow** (hero) | ★ `crooked_scarecrow` | straw effigy · cardboard scarecrow · scare-drone on a pole | leans / sways; day / night | already placed |
| | Weathered farmhouse | ＋ `orchard_farmhouse` | collapsed longhouse · boarded farmhouse · dark homestead | **day (boarded) / night (candle lit, door ajar)** | generic `house` "Weathered farmhouse" + night `trigger_zone` |
| | Tilted headstone | ＋ `orchard_headstone` | barrow stone · tilted headstone · memorial plate | ghost-glow at night | `npc_anchor` "Tilted headstone (ghost)" |
| | Graveyard iron fence | variant of **Fence** (`monument: strawland_orchard`) | — | — | fence overlay |
| | Gnarled apple tree | new foliage cutout `tree_apple_gnarled_a` | (foliage look) | fallen paper apples | hand-placed trees |
| **The Harbor** | **The Ship** (hero) | ★ `harbor_ship` | great canoe · galleon · supply hover-skiff | **docked / absent** (`harbor:ship_docked`); bobs | already placed (`when`) |
| | Harbor bell | ＋ `harbor_bell` | conch post · harbor bell · beacon mast | idle / ringing | `trigger_zone` "Harbor bell" |
| | Long pier | ＋ `harbor_pier` | driftwood jetty · stone quay · rusting pier | — | berth `keep_clear` edge |

**Town monuments** (special objects with `sideView`, used by town layouts):
★ `statue_of_val` (Canopy Hearth), ★ `trigs_fountain_of_yufe` (Sun-Dune Oasis; animated water),
★ `ember_anvil` (Cinder Watch; glowing embers), ★ `frost_bell` (Rime Outpost; frostglass emission).

**Epoch landmarks** (`epochs.json → biomes[].landmarkIds`; not registered as special objects yet):
`desert_boulder`, with the state chain **intact boulder → steam geyser → geothermal turbine**. It is the best
stress test for epoch-driven states. Also `ancient_hollow_tree`, `magma_vent` and `glacial_monolith`.

### 8.3 Suggested first slice (proves every path end to end)

1. **Crate** (procedural folded, epoch swap)
2. **Fence** (procedural standee)
3. **Treasure chest** (import of the existing layered art, closed / open)
4. **Erana's Runestone** (monument-linked, AI epoch set from `monuments.json`, emission)
5. **Harbor Ship** (monument-linked, docked / absent state from a `when` flag, bobbing motion)

### 8.4 As built (world-objects.json)

Generated from the data — 84 objects (★ = default visual for the key). Every object is a procedural draft with
art for all three epochs; `base + look` epochs use the base art with the epoch look.

| Scope | Object | Links | Generator / style | Stone age · Fantasy · Sci-fi | States |
| --- | --- | --- | --- | --- | --- |
| generic | `big_rock` | `objects:big_rock`★, `prefabs:boulder`★ | stone/boulder | base + look · base + look · base + look | — |
| generic | `crystals` | `overlay:crystals`★ | cluster/crystals | base + look · base + look · base + look | — |
| generic | `fallen_log` | `objects:fallen_log`★ | log/log | base + look · base + look · base + look | — |
| generic | `glow_mushrooms` | `overlay:mushrooms`★ | cluster/mushrooms | base + look · base + look · base + look | — |
| generic | `rubble` | `overlay:rubble`★ | cluster/rubble | base + look · base + look · base + look | — |
| generic | `stalagmite` | `overlay:stalagmite`★ | cluster/stalagmites | base + look · base + look · base + look | — |
| generic | `barrel` | `overlay:barrel`★ | barrel/barrel | Clay urn · Barrel · Fuel drum | — |
| generic | `crate` | `overlay:crate`★, `prefabs:crate`★ | crate/planks | Wicker basket · Wooden crate · Cargo pod | — |
| generic | `treasure_chest` | `objects:chest`★, `prefabs:chest`★, `hotspotTypes:loot`★ | chest/chest | Log coffer · Treasure chest · Lockbox | closed, open |
| generic | `fence` | `overlay:fence`★ | fence/rail | Stick fence · Rail fence · Laser rail | — |
| generic | `altar` | `objects:altar`★ | furniture/altar | base + look · base + look · base + look | — |
| generic | `bar_counter` | `objects:bar_counter`★ | furniture/counter | base + look · base + look · base + look | — |
| generic | `bed` | `objects:bed`★ | furniture/bed | base + look · base + look · base + look | — |
| generic | `bookshelf` | `objects:bookshelf`★ | furniture/bookshelf | base + look · base + look · base + look | — |
| generic | `fireplace` | `objects:fireplace`★ | furniture/fireplace | base + look · base + look · base + look | — |
| generic | `kitchen_range` | `objects:kitchen_range`★ | furniture/kitchen_range | base + look · base + look · base + look | — |
| generic | `long_table` | `objects:long_table`★ | furniture/long_table | base + look · base + look · base + look | — |
| generic | `pillar` | `objects:pillar`★ | furniture/pillar | base + look · base + look · base + look | — |
| generic | `reception_desk` | `objects:reception_desk`★ | furniture/desk | base + look · base + look · base + look | — |
| generic | `stool` | `overlay:stool`★ | furniture/stool | base + look · base + look · base + look | — |
| generic | `table` | `objects:table`★ | furniture/table | base + look · base + look · base + look | — |
| generic | `throne` | `objects:throne`★ | furniture/throne | base + look · base + look · base + look | — |
| generic | `wardrobe` | `objects:wardrobe`★ | furniture/wardrobe | base + look · base + look · base + look | — |
| generic | `statue` | `objects:statue`★ | statue/hero | Carved idol · Hero statue · Android memorial | — |
| generic | `campfire` | `objects:campfire`★, `hotspotTypes:safe_rest`★ | campfire/campfire | Fire pit · Campfire & cookpot · Heat beacon | lit, out |
| generic | `candles` | `overlay:candles`★ | lantern/candles | base + look · base + look · base + look | — |
| generic | `lantern_post` | `objects:lantern_post`★ | lantern/lantern | Torch · Lantern post · Glow-lamp | lit, unlit |
| generic | `gravestone` | `objects:gravestone`★ | stone/headstone | Barrow stone · Headstone · Memorial plate | — |
| generic | `signpost` | `objects:signpost`★ | signpost/post | Ochre-arrow cairn · Wooden signpost · Holo-sign | — |
| generic | `dock_crane` | `objects:dock_crane`★ | tower/crane | base + look · base + look · base + look | — |
| generic | `house` | `objects:house`★ | house/cottage | Longhouse · Cottage · Prefab homestead | — |
| generic | `hut` | `objects:hut`★ | house/longhouse | base + look · base + look · base + look | — |
| generic | `lighthouse` | `objects:lighthouse`★ | tower/lighthouse | base + look · base + look · base + look | — |
| generic | `plank_bridge` | `connectorTypes:bridge`★ | bridge/timber | base + look · base + look · base + look | — |
| generic | `rope_bridge` | `connectorTypes:rope_bridge`★ | bridge/timber | base + look · base + look · base + look | — |
| generic | `ruin_wall` | `objects:ruin_wall`★ | ruin/blocks | Barrow stones · Ruined wall · Collapsed bulkhead | — |
| generic | `tent` | `objects:tent`★ | tent/canvas | Hide lean-to · Canvas tent · Pop-up shelter | — |
| generic | `tower` | `objects:tower`★ | tower/tower | base + look · base + look · base + look | — |
| generic | `town_castle_gate` | `townBuildings:castle_gate`★ | mechanism/gate | base + look · base + look · base + look | closed, open |
| generic | `town_chapel` | `townBuildings:chapel`★ | house/cottage | Hide & timber chapel · Chapel · Prefab chapel | — |
| generic | `town_house` | `townBuildings:house`★ | house/cottage | Hide & timber town house · Town house · Prefab town house | — |
| generic | `town_inn` | `townBuildings:inn`★ | house/cottage | Hide & timber inn · Inn · Prefab inn | — |
| generic | `town_market_stall` | `townBuildings:market_stall`★ | tent/stall | base + look · base + look · base + look | — |
| generic | `town_shop` | `townBuildings:shop`★ | house/cottage | Hide & timber shop · Shop · Prefab shop | — |
| generic | `town_smithy` | `townBuildings:smithy`★ | house/cottage | Hide & timber smithy · Smithy · Prefab smithy | — |
| generic | `town_stable` | `townBuildings:stable`★ | house/cottage | Hide & timber stable · Stable · Prefab stable | — |
| generic | `town_tavern` | `townBuildings:tavern`★ | house/cottage | Hide & timber tavern · Tavern · Prefab tavern | — |
| generic | `town_watchtower` | `townBuildings:watchtower`★ | tower/watchtower | Lookout platform · Watchtower · Sensor mast | — |
| generic | `town_workshop` | `townBuildings:workshop`★ | house/cottage | Hide & timber workshop · Workshop · Prefab workshop | — |
| generic | `warehouse` | `objects:warehouse`★ | house/cottage | base + look · base + look · base + look | — |
| generic | `well` | `objects:well`★ | well/stone | Stone ring · Well & winch · Pump head | — |
| puzzle | `beam_emitter` | `prefabs:beam_emitter`★ | mechanism/beam_emitter | base + look · base + look · base + look | off, on |
| puzzle | `doorway` | `prefabs:doorway`★ | mechanism/doorway | base + look · base + look · base + look | closed, open |
| puzzle | `gate` | `prefabs:gate`★ | mechanism/gate | base + look · base + look · base + look | closed, open |
| puzzle | `ladder` | `prefabs:ladder`★, `connectorTypes:ladder`★ | mechanism/ladder | base + look · base + look · base + look | — |
| puzzle | `lever` | `prefabs:lever`★ | mechanism/lever | base + look · base + look · base + look | up, down |
| puzzle | `lift` | `prefabs:lift`★ | mechanism/lift | base + look · base + look · base + look | down, up |
| puzzle | `light_crystal` | `prefabs:light_crystal`★ | mechanism/light_crystal | base + look · base + look · base + look | off, on |
| puzzle | `mirror` | `prefabs:mirror`★ | mechanism/mirror | base + look · base + look · base + look | — |
| puzzle | `pressure_plate` | `prefabs:pressure_plate`★ | mechanism/pressure_plate | base + look · base + look · base + look | up, pressed |
| puzzle | `vine_curtain` | `prefabs:vines`★ | cluster/reeds | base + look · base + look · base + look | — |
| puzzle | `wall_switch` | `prefabs:wall_switch`★ | mechanism/wall_switch | base + look · base + look · base + look | off, on |
| monument | `orchard_iron_fence` | `overlay:fence` | fence/iron | Bone stick fence · Iron fence · Dead laser rail | — |
| monument | `crooked_scarecrow` | `specialObjects:crooked_scarecrow`★ | scarecrow/scarecrow | Straw effigy · Crooked scarecrow · Scare-drone | day, night |
| monument | `elder_bough` | `specialObjects:big_talking_tree`★ | bigtree/elder | Totem great tree · Talking elder tree · Bio-spire archive | slumbering, awake, talking |
| monument | `harbor_bell` | `specialObjects:harbor_bell`★ | bell/bell | Conch post · Harbor bell · Beacon mast | idle, ringing |
| monument | `harbor_ship` | `specialObjects:harbor_ship`★ | ship/galleon | The great canoe · Galleon · Supply hover-skiff | docked, absent |
| monument | `sunlit_runestone` | `specialObjects:sunlit_runestone`★ | stone/slab | Mossy megalith · Runestone shrine · Overgrown relay | — |
| monument | `thunderfall_alcove` | `specialObjects:thunderfall_alcove`★ | alcove/smuggler | Rock shelf · Smugglers’ alcove · Turbine intake | hidden, revealed |
| monument | `thunderfall_falls` | `specialObjects:thunderfall_falls`★ | waterfall/enchanted | Glacial cascade · Enchanted falls · Hydro spillway | — |
| monument | `glade_dig_spot` | `specialObjects:glade_dig_spot`★ | digspot/brass | Buried flint · Brass glint · Beacon ping | glinting, hidden, dug |
| monument | `orchard_headstone` | `specialObjects:orchard_headstone`★ | stone/headstone | Barrow stone · Tilted headstone · Memorial plate | day, night |
| monument | `windgap_ribbon_post` | `specialObjects:windgap_ribbon_post`★ | ribbons/prayer | Sinew stake · Prayer-ribbon post · Cable stanchion | — |
| monument | `harbor_pier` | `specialObjects:harbor_pier`★ | pier/jetty | Driftwood jetty · Stone quay · Rusting pier | — |
| monument | `orchard_farmhouse` | `specialObjects:orchard_farmhouse`★ | house/farmhouse | Collapsed longhouse · Haunted farmhouse · Dark homestead | day, night |
| monument | `windgap_rope_bridge` | `connectorTypes:rope_bridge` | bridge/timber | Sinew & cedar bridge · Timber rope bridge · Cable catwalk | — |
| town_monument | `ember_anvil` | `specialObjects:ember_anvil`★ | anvil/anvil | Striking stone · The Great Anvil · Forge press | — |
| town_monument | `frost_bell` | `specialObjects:frost_bell`★ | bell/frost | base + look · base + look · base + look | still, ringing |
| town_monument | `statue_of_val` | `specialObjects:statue_of_val`★ | statue/hero | Carved idol of Val · Statue of Val · Val memorial android | — |
| town_monument | `trigs_fountain_of_yufe` | `specialObjects:trigs_fountain_of_yufe`★ | fountain/stone | Oasis spring · Fountain of Yufe · Water reclaimer | — |
| epoch_landmark | `ancient_hollow_tree` | `landmarks:ancient_hollow_tree`★ | bigtree/hollow | base + look · base + look · base + look | — |
| epoch_landmark | `desert_boulder` | `landmarks:desert_boulder`★ | stone/boulder | base + look · base + look · base + look | intact_boulder, steam_geyser, geothermal_turbine |
| epoch_landmark | `glacial_monolith` | `landmarks:glacial_monolith`★ | stone/menhir | base + look · base + look · base + look | — |
| epoch_landmark | `magma_vent` | `landmarks:magma_vent`★ | vent/magma | base + look · base + look · base + look | — |

### 8.5 Animated effects — living cardboard

Builds can carry an `fx` list next to their parts. Each entry is data (`{ type, x, y, z, w, h, …params }`);
`worldObjectFxFrame(fx, t)` in `src/worldObjects.ts` turns it into flat cardboard shapes for time `t`. It is
pure and seeded (`woRand`), so the same `t` always gives the same frame — the preview, the baked PNGs (frozen
at `t = 1.35`) and a future Unity port all agree. The export manifest carries the `fx` per epoch and state.
Almost everything steps in stop-motion (8–15 fps) with a little "boil" (hand-cut jitter) per step.

| fx | What it draws |
| --- | --- |
| `cascade` | The falling water: a pleated curtain of paper strips that scrolls down with a surging flow, plus loose **sheets** that catch and unspool at the lip, accelerate and stretch as they fall, flutter so their kraft-brown backs flash, and crumple before the pool. Now and then a stiff **slab** (about 8%) or a **paper ball** tumbles down. `stopMotion` snaps time to a frame rate (12 fps by default) so it moves like hand-animated stop-motion, not smooth video. `erratic` adds wobble, gusts and late or early releases |
| `splash` | Foam cards and droplets jumping where the water hits the pool |
| `pool` | Ripple rings spreading out across the pool and foam flecks drifting on it |
| `mist` | Soft spray clouds rising from the plunge (drawn blurred, not as cardboard) |
| `river` | Sliding stripes and wave crests, for the optional river leaving the pool |
| `motes` | Glowing specks (the "enchanted" look) |
| `flames` | Flickering paper flames — torches, candles, campfire and beacon, table and altar candles, fireplace and kitchen range, the magma vent |
| `rig` | Cut-out parts of a standee moved about a pivot: `swing` (the harbor, frost and conch bells ring out — a strong stroke that decays and is struck again), `spin` (the geothermal turbine fan), `talk` (the Elder Bough's mouth chatters), `blink` (its eyes), `rise` (its sleeping Z's float up one after another), `bob`. `woRigFx` lifts the parts out of the card and marks them bake-only |
| `rings` | Paper sound rings spreading from a ringing bell / conch / beacon mast; full ellipses for the sci-fi dig spot's sonar ping |
| `smoke` | Cut-paper cloud puffs with printed shading that rise, swell, drift and break up: chimneys (not a boarded-up farmhouse by day; longhouses smoke through the ridge), campfires (a wisp when out), the magma vent (dark), turbine steam. With `burst` it is the **geyser**: it erupts every few seconds in a tall roaring column and breathes low wisps in between |
| `sparks` | `burst`: a white flash and a shower of sparks flung up and out, falling under gravity — the Great Anvil rings on its own every few seconds (`strikes`); `embers`: glowing flecks rising off the anvil and the magma vent |
| `jets` | Fountain water: streams arcing from the top with teardrop droplets riding them and foam crowns where they land; every bowl spills over its rim into the one below; the stone-age spring burbles |
| `glints` | Paper stars popping up, turning and shrinking away: the dig spot while something is buried, the lit light crystal |
| `leaves` | Leaves fluttering down from the giant trees, flipping to show their pale backs (the bio-spire sheds glowing data flakes) |
| `ribbons` | The Windgap ribbon post's ribbons whipping in the wind, waves running down them, lifted by gusts |

The **waterfall** generator always builds a pool: a cliff with a notch, water on top, side ledges, the lip, the
pleated curtain, and at the bottom a pool with a bank, rim rocks and boulders on each side. The pool can
drain into a river (`river: none | front | left | right`, `riverLength`), or not. Tweaks: `sheets`, `speed`,
`erratic`, `stopMotion` (fps, 0 = smooth), `mist`, `glow`, `poolSize`. Each epoch has its own look for
`thunderfall_falls`: **glacial** (ice shards and floating floes), **enchanted** (glowing motes) and
**spillway** (a dam with glowing split-flap panels). The hidden state of `thunderfall_alcove` shows a live
cascade in front of the shelf.

Drawing (`ui/preview.js` `drawFxItem`): every fx shape is a cardboard card with a kraft edge, an ink outline,
grain and an optional glow. Mist is the only soft shape. Lights come on at night. Scroll the mouse wheel to
zoom the showcase.

**Stills, live bases and framing (what the game gets).** A still picture (thumbnail, baked PNG) prints
everything frozen: bake-only parts (the tilted bell, the flames) and the water of falls and fountains, but not
passing things (`worldObjectFxInStill`: no smoke, sparks, glints or falling leaves). *Bake PNGs* also renders a
**live base** for every state with effects — the picture without what the effects draw themselves — and sends
each picture's **framing** (where the object origin is, how tall the picture is in world units), which the
server moves into the trimmed PNG and keeps next to it (`bake__<epoch>__<state>[__live].json`). The export adds
`frames`, `liveArt` and `liveFrames` per epoch × state; the game shows `liveArt` and plays `fx` over it, or
shows the still `art` without animation. Contract: `docs/unity-importer/schemas/world-objects.schema.json`;
conformance vectors for a C# port of `worldObjectFxFrame`: `docs/unity-importer/world-object-fx-conformance.json`
(`npm run world-objects:vectors`; a test fails while it is out of date).

---

## 9. Phases

The plan as proposed, and what was delivered (✅ done · ◐ done with a difference, see the note).

| Phase | Planned | Delivered |
| --- | --- | --- |
| ✅ 0. Groundwork | Decisions signed off; shared Gemini + hub key; schema types | `shared/src/gemini.ts`, `hubKey.ts`, `browserModules.ts` (Puppet Maker re-exports, its 164 tests pass); `WorldObjectDefinition` in `schemas.ts` |
| ✅ 1. Data + engine | store, validator, first generators, read-only preview | `worldObjects.ts`: 31 generators (named after what they make — `crate`, `barrel`, `stone`, `fence`, `signpost`… rather than the planned `box` / `drum` / `post_sign`), resolution, validation, prompts; `worldObjectStore.ts`; showcase renderer in `preview.js` |
| ✅ 2. Editor | mode switch, panels, pickers & tweaks, save / revert, coverage | `ui/objects.js`: library, filters, search, coverage, Definition / Monument / Look / States / Motion / Usage panels, compare epochs, night, place in scene |
| ◐ 3. Import | background removal, anchor, **layers**, promote; re-import the chest and door props | PNG / JPG import with background removal and trimming, art per epoch and per state, promote to master, **anchor editor** (click the image where the object touches the floor; the standee sinks onto that point; Reset returns to bottom centre). *Not done:* multi-part layered sprites (the chest is procedural with closed / open states instead) |
| ◐ 4. AI | key panel, prompts, candidates, epoch sets, reference image, provenance | All of it, tested end to end with a stubbed Gemini. *Not run against the live API here* (no key in this environment) — try it with the hub key |
| ✅ 5. Monument pack | every §8.2 object; new keys registered and placed; docs | 8 new special keys placed in 5 monument stages (no new errors / warnings), 4 new generic keys, every monument has its hero object; docs updated |
| ✅ 6. Generic tiers | tiers 1–5 and an interior backdrop | tiers 1–5, connector skins, the 11 town buildings, and an **Interior** toolbar toggle that draws a room backdrop per epoch (hide walls / plank & plaster / bulkhead panels); it switches on automatically for furniture |
| ◐ 7. Scene & Unity | scatter world objects from foliage bands; export; `visual` ids | world objects are placeable props in the foliage scene (+ Place in scene), **scattered from foliage bands** (`band.objects: [{ id, weight, height }]`, edited in the band editor), Bake PNGs, `exportWorldObjects.ts` (manifest + PNGs + per-epoch/state `fx`), `visual` in `stages.json`. *Not done:* the Unity-side importer |

---

### What is left

- **Art polish:** the procedural looks are a first pass — review them per object in the showcase (Compare epochs,
  Night) and tweak params, or replace them with imported / AI art. Everything is a draft; mark objects
  production once reviewed (production needs art for every epoch × state).
- **Town buildings** are first drafts (house generator with floors, signs, awnings, steeples, barn doors); the
  2D town layouts will want side-view specific art later.
- **Unity side:** spawn `Resources/WorldObjects` art by `visual` / default links, apply the epoch look, evaluate
  state `when` flags, and use `lights` / `motion`.
- **Unity fx:** port `worldObjectFxFrame` to C# and check it against `world-object-fx-conformance.json`, or drive
  particle systems from the exported `fx` entries. Re-bake (*Bake PNGs*) so every picture has its framing and
  animated states have their live base.
- **Ideas:** per-state AI generation in one go, a "describe with AI" pass for generic objects, layered
  multi-part sprites for imported art (so imported bells could swing too), birds / crows for the scarecrow at
  night, water lapping at the pier and the docked ship.

## 10. Open questions (answered)

1. ~~Confirm the scale~~ — 1 brick = 1 world unit, cartoony proportions; set-piece houses stay diorama scale.
2. Should the stage export carry `visual` ids, or should Unity map catalogue key → world object itself?
3. For AI art, which image model should be the default? (Puppet Maker defaults to the newest image model
   from the key's model list.)
4. ~~Interiors~~ — made now; the **Interior** toggle previews them in a room backdrop for each epoch.
5. ~~New special keys~~ — approved and placed; the Strawland farmhouse is now the special object `orchard_farmhouse`.
6. ~~Housekeeping~~ — `STAGE_AGENT_INSTRUCTIONS.md` now says `ember_anvil` (and documents the world-object export).
