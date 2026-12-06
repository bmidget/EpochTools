# Puppet format

Types: `shared/src/schemas.ts` (`PuppetDefinition`, `PuppetRigData`, `PuppetRigNodeData`, …).

## Files

| What | Master (read-only for tools) | Playground (written by the studio) |
| --- | --- | --- |
| Puppets | `data/master/BaseCampaign/puppets.json` (+ `Sprites/<…>/rig.json` when `rig` is not inline) | `data/playground/sprites/puppets.json` (rig inline) |
| Puppet sprites | `data/master/Sprites/<spriteRoot>/…` | `data/playground/sprites/Imported/<id>/rig/*.png` |
| Import recipe (to re-open & re-cut) | — | `data/playground/sprites/Imported/<id>/import.json` + `source.png` |
| Garments | `data/master/Sprites/Wardrobe/wardrobe.json` | `data/playground/sprites/Wardrobe/wardrobe.json` + `Wardrobe/<garment>/*.png` |
| Clips / animation set | `data/master/Sprites/Animations/{clips,animation_set}.json` | `data/playground/sprites/Animations/clips.json` |
| Face sets | `data/master/Sprites/FaceParts/face_sets.json` + `FaceParts/<set>/*.png` | `data/playground/sprites/FaceParts/…` |
| Props & reference items | `data/master/Sprites/Props/props.json` | — |

Sprite paths in JSON are relative to the sprite root and have no extension. A sprite path is looked
up in `data/master/Sprites` first, then `data/playground/sprites`.

## PuppetDefinition

| Field | Meaning |
| --- | --- |
| `id` | Unique id (`^[a-z][a-z0-9_]{1,47}$`). Playground ids must not collide with master ids. |
| `name` | Display name. |
| `spriteRoot`, `size` (`height`, `footprint` in world units), `rig` | As before — see *Rig* below. With `height` set, `size` is derived from it. |
| `height` | **New.** Standing height `{ "feet": 5, "inches": 11 }` — soles to the top of the head. Drives `size.height` (see [Height](#height)). |
| `composition` | `layered` or `single_image` (see below). **Missing = `single_image`** (every legacy puppet). |
| `bodyType` | Body shape tag used to choose garment variants: `slim`, `curvy`, `stout` or any custom tag. |
| `outfit` | Layered only. Garment per slot: `{ "shirt": "pg_hero_man_shirt", "hat": null, … }`. Values are garment *families* (or ids) in the wardrobe. |
| `features` | Feature face (eyes / nose / mouth) — [face.md](face.md). Takes precedence over a legacy `face`. |
| `face`, `moods`, `reactions`, `ambient` | Expression engine data (legacy slot faces live in `face`) — [face.md](face.md). |
| `animations` | Optional per-puppet clip choice per animation-set slot: `{ "victory": "my_dance" }`. |
| `replaces` | Id of a **master** puppet this puppet takes over (see below). |
| `actions` | Legacy keyframed actions (still read; the clip editor can convert them). |

### `composition`: `layered` vs `single_image`

* **`layered`** — the rig is a bare *base body* (bald, faceless, in underwear). Everything worn comes
  from wardrobe garments listed in `outfit`, drawn as extra layers that move with the bones. The game
  may swap any garment at runtime.
* **`single_image`** — clothes, hair and accessories are baked into the body sprites (the puppet was
  made from one finished image / sheet). The joints, parts, face and animations are fully usable, but
  **the game must never draw outfit garments on it**: they would be drawn over clothes that are
  already there. A `single_image` puppet that lists an `outfit` is an error (`resolveOutfit` ignores
  it and reports it).

The importer stamps `layered` when the sheet is a layered sheet (auto-detected, or chosen in
*Views & layers*), otherwise `single_image`. Legacy puppets have no field and are treated as
`single_image`.

### Replacing a master puppet (`replaces`)

Master puppets (Mortimer, the bear …) are shipped data and the tools never change them. To improve
one, build a new (playground) puppet — e.g. a layered rebuild of Mortimer — and set
`"replaces": "mortimer"`. Rule for the game (`resolvePuppetId` in `shared/src/puppetAssets.ts`):

> When the game asks for puppet *X*, use the puppet whose `replaces` is *X* if one exists, else *X*.

Only master ids can be replaced and a puppet cannot replace itself (the studio validates both).
Example: `pg_mortimer` (a re-cut of Mortimer's sheet with a whole right forearm, a jaw-following
neck and a feature face — decision D31) replaces `mortimer`. The
library marks the master as *replaced by …*. Promoting a replacement into master data is a deliberate
manual step (copy files), never done by the tools.

## Height

Every puppet should say how tall it is, in feet and inches — that is what places characters in the
world and next to each other. Code: `packages/puppet-maker/src/engine/stature.ts` (pure, shared by
the studio and the server); tests: `tests/puppet-maker/stature.test.ts`.

```json
"height": { "feet": 5, "inches": 11 },
"size":   { "height": 1.803, "footprint": 0.93 },
"rig":    { "height": 550, "crown": 550, "pixelsPerUnit": 305, … }
```

* `height` is measured from the soles to the **top of the head** — not hair spikes, a hat or ears.
  `rig.crown` (rig px above the ground) says where the head ends in the art; default `rig.height`,
  which is right for bald layered base bodies. For single images with big hair, drag the *top of
  head* line in the studio (*Height & lineup*).
* **1 world unit = 1 metre** (0.3048 units per foot) — the convention of the stage engine / Unity
  and of the props (the door is sized in metres).
* Derived (the tools keep them in sync; the validator warns `PUPPET_HEIGHT_MISMATCH` otherwise):

  ```
  size.height     = inches × 0.0254 × rig.height / crown      (the whole sprite, hair included)
  rig.pixelsPerUnit = rig.height / size.height
  size.footprint  scales with size.height
  ```

* A game places a puppet by `size.height` (or `rig.pixelsPerUnit`): two puppets of 6′ 0″ and 5′ 4″
  stand at exactly 72 : 64, whatever resolution their sprites were cut at.
* Puppets without `height` keep their old `size.height`; the studio shows the height it implies
  (e.g. the master Mortimer at 2.432 units is 7′ 11.5″ — the old world scale was "chibi-large").
  Valid range 1′ 0″ … 12′ 0″, `0 ≤ inches < 12` (`PUPPET_BAD_HEIGHT`).
* In the import recipe the height lives in `settings.meta.height` / `meta.crown` (new imports
  start at **5′ 8″**, `DEFAULT_STATURE`); for other playground puppets
  `PUT /api/puppets/:id/meta { height, crown }`.
* Examples: `pg_hero_man` 5′ 11″, `pg_hero_woman` 5′ 5″, `pg_mortimer` 5′ 9″ (crown below the
  hair spikes).

## Rig

`rig.views.front` / `rig.views.back` each hold a flat list of nodes forming a tree (`parent` ids;
`body` is the root, it has no sprite). Coordinates are rig pixels, origin on the ground line at the
character's centre, **y up**. `rig.height` is the character height in rig px, `rig.pixelsPerUnit`
converts to world units, `rig.motion.facing` is `1` when the art faces right, `-1` when it faces left.
`rig.crown` (**new**, optional) is the top of the head in rig px ([Height](#height)).
`rig.skin` (**new**, optional) turns on [soft joints](layers-and-outfits.md#soft-joints): a global
softness multiplier (1 = as authored per node `bend`; 0 / missing = rigid paper hinges).

| Node field | Meaning |
| --- | --- |
| `id`, `parent`, `x`, `y` | Bone id, parent bone, rest position of the pivot (rig px). |
| `sprite`, `pivotX`, `pivotY` | Sprite (relative to `rig.spriteRoot`) and where the pivot sits in it — fractions, **`pivotY` measured up from the bottom**. |
| `order` | Draw order (higher = in front). |
| `motion` | How animations move it: `body`, `head`, `limb` (`chain`, `side`, `segment` 0/1/2, `gain`, `phase`, `bendDir`, `footLock`), `spring`, `soft`, `flap`, `rigid`. |
| `axis`, `length` | Rest direction (degrees, 0 = +x, 90 = up) and length of the bone (rig px). |
| `width` | **New.** Rest thickness across the bone (rig px), measured at 35 / 50 / 65 % of its length (median). Used to resize garments drawn for another body. |
| `layer` | **New.** Clothing layer of the node; `base` for the body of a layered puppet. |
| `bend` | Softness of the joint at this node's pivot (blend radius = `bend` × joint width), used when `rig.skin` > 0 — see [soft joints](layers-and-outfits.md#soft-joints). (The field already existed in rig.json, written by the importer with no consumer; it now has this meaning. Rigs without `rig.skin` stay rigid.) |
| `joints`, `jointOverlap` | Internal elbow/knee + wrist/ankle of a single-sprite limb (bent in the renderer). |
| `sole` | Heel / toe points used to plant the feet. |
| `facelessSprite` | Head without a face (for slot / feature faces). |

### Standard bones of a layered base body

`torso, head, arm_l, arm_r, forearm_l, forearm_r, leg_l, leg_r, shin_l, shin_r, foot_l, foot_r`
(hands `palm_*` optional). Limbs must be **segmented** (elbow / knee / ankle cuts) so each garment
piece can ride its own segment — `checkLayeredBase()` reports missing bones. Grip nodes `hand_l` /
`hand_r` (no sprite) mark where held items attach.

## Validation summary (what tools and the game can rely on)

* `validateGarment`, `validateClip`, `validateFaceSet`, `validateFeatureFace`, `validateAnimationSet`
  (engine modules) — used by the studio API on save and by the tests on the shipped data.
* Playground saves are refused for master ids (`409`) and for invalid `replaces`, face sets or outfit
  slots (`400`).
