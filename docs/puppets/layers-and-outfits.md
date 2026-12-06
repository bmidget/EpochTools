# Layers & outfits

Code: `packages/puppet-maker/src/engine/layers.ts` (runtime model) and
`src/spriteImport/garments.ts` (building garments from a layered sheet).
Tests: `tests/puppet-maker/layers-outfits.test.ts`, `layered-import.test.ts`.

## Slots

A layered puppet's rig is a bare **base body**. Clothing is split into slots, stacked bottom (drawn
first) to top **on every limb**:

| # | Slot | Label | Bones it may cover |
| --- | --- | --- | --- |
| 0 | `base` | Base body | (the body itself) |
| 1 | `pants` | Pants | torso (waistband), leg_*, shin_* |
| 2 | `shoes` | Shoes / boots | foot_*, shin_* (boot shafts — long boots reach up the shin) |
| 3 | `shirt` | Shirt | torso, arm_*, forearm_* |
| 4 | `jacket` | Jacket / cloak | torso, arm_*, forearm_* (a `cloak` style rides the torso only) |
| 5 | `gloves` | Gloves / bracers | palm_* (the hand, cut at the wrist), forearm_* (cuffs, bracers) |
| 6 | `hair` | Hair | head |
| 7 | `hat` | Hat | head |

*Gloves and bracers are the same slot. Cloak and jacket share a slot: `style: "cloak"` changes how
it is cut (torso only, cape behind the body on a spring).* Why this order: boots go over trousers,
a shirt over the waistband, a jacket over the shirt, bracers over sleeves, hair over a jacket collar
and a hat over hair — the common layering for our characters. A per-piece `orderBias` and the zones
below handle the exceptions.

**Why the bone lists are conservative.** A slot may only use the bones it normally covers. We tried
letting gloves reach the upper arm (for opera gloves): automatic cutting then split ordinary bracers
at the elbow whenever the fit was a few pixels off. Unusual garments (thigh boots, long gloves, a
sleeve that ends at the wrist) are handled by **painting the part** for those pixels in the zone
painter (a `bone` stroke, below) — any standard bone can be painted, not just the slot's own.

## Zones (bands)

Clothes wrap around the body: the front of a cuff is over the wrist but its opening is behind the
hand; the fringe is over the forehead but the inside of the hair is behind the face; the hood of a
cloak is over the shoulders but its cape hangs behind the body. So one drawing needs *two depths
relative to its own body part*. We solve that with **zones**, not by drawing garments in more
pieces — the artist draws each garment once, the importer decides per pixel:

| Zone (`band`) | Drawn | Used for |
| --- | --- | --- |
| `behind` | before the whole body | a cloak's cape, hair hanging behind the neck |
| `under` | in its limb's group, **below the base part** | the inside of the hair (behind the face), a cuff or boot opening behind the hand / leg |
| `body` | in its limb's group, over the base part (default) | almost everything |
| `front` | after the whole body | things that must cover raised arms (rare) |

Defaults (`defaultBands`, overridable per garment and view in `layers.bands["<key>:<view>"]`):

* **hair, front view** — mode `face`: hair lying *on the head* below a curved hairline (`line` at the
  middle, dipping `dip` = 14 % of the head height at the temples) is `under` the head, so the face
  shows through; hair hanging below the chin inside a strip behind the neck (`neck` = 55 % of the
  half head width) is `behind` the body; everything else — fringe, sides, strands draping over the
  shoulders — is `body` (over the head). *Why the neck strip and not "everything below the chin":*
  with a straight line the shoulders of a shirt cut across the hair in a hard horizontal edge; hair
  that falls beside the neck drapes over the shoulders in the drawings, so it stays on top.
* **cloak, front view** — mode `split` at 14 % of the torso height: hood / collar above on the torso,
  cape below `behind` the body (and on a spring). Back view — on the torso over the back.
* everything else — `body`.

**Painting zones** (Outfit step → select a garment → *Zones*): show the zone map (tint per zone,
dark lines where the body part changes), then paint with a brush or a lasso. A stroke
(`layers.bands[key].strokes[]`: `{ band?, bone?, polygon? | points + radius }`) sets the zone, the
**body part** the pixels ride, or both; later strokes win. Use it for a sleeve cuff that should ride
the hand, a thigh boot's top on the thigh, a scarf end that should hang behind, etc. The zone map is
served by `GET /api/import/sessions/:id/zones/:key/:view`.

## How garments move: clone nodes

A garment piece rides exactly one bone. At draw time **each piece becomes a clone of its bone** —
same `parent`, rest `x`/`y`, `motion`, `joints` — carrying the garment sprite and pivot
(`composeViewNodes`). So a sleeve moves exactly like the forearm without any special animation code,
springs and internal joints included. Exceptions:

* A piece with `at` and/or `motion` (a cloak's cape) hangs from its bone at the offset `at` (the
  shoulders) with its own motion (a `spring`). It becomes a child of the bone instead of a clone.
* If the body lacks the piece's bone, the piece goes one step up the chain
  (`palm → forearm → arm`, `foot → shin → leg`) — `BONE_FALLBACK`.
* On a single-sprite limb with internal joints, the bone's joints are moved onto the garment sprite
  (`joints − bonePivotPx + piecePivotPx`) so the sleeve bends with the arm.
* With soft joints on (below) a clone bends exactly like its bone, so clothes stay on the body at
  every angle.

## Draw order (exact)

```
nodes = base nodes (layer "base", band "body", slotRank 0)
      + one clone per garment piece (layer = slot, band = piece.band, slotRank = slot index,
        order = bone.order + piece.orderBias)
group(node) = "<chain>:<side>" for limb bones (arm:l, leg:r …, from motion.chain / side), else the bone id
sort (stable):
  1. band: behind < (under, body) < front
  2. inside under/body: group, by the highest base order in the group
                        then slot rank (under = −1, base = 0, pants = 1 …)
                        then bone order
  limb depth this frame (clips, docs/puppets/animation-clips.md#limb-depth) moves the lower
  segments of a chain into their own group: front = just above the torso group, face = above
  everything, back = below everything; front legs stay just under the torso
     inside behind/front: slotRank, then order
```

*Why limb groups and not a stack per bone.* With a stack per bone the upper arm's bare skin (drawn
with the upper arm) could cover the forearm's sleeve, and a thigh could cover a boot top — visible
as skin patches at elbows and knees. Grouping the whole limb keeps every garment on a limb above
every base part of that limb, while an arm behind the torso still takes its sleeves behind too.
A shirt's torso piece is over the pants' waistband piece (slot 3 > slot 1); hair is drawn with the
head group (heads have the highest order), so a fringe covers the forehead — and a feature face is
drawn right after the head sprite, *before* the hair; `under` pieces of the head go below the head.

## Soft joints

Code: `packages/puppet-maker/src/engine/skin.ts` (math, shared by Node and the browser),
`ui/renderer.js → drawSkinnedNode`. Tests: `tests/puppet-maker/soft-joints.test.ts`.

Rigid paper parts either open a wedge or show a hard corner when a knee, elbow or hip bends far, and
garments cut on those parts tear with them. A **soft joint** bends the art *around* the joint
instead of hinging it:

* every pixel within a blend band (`radius` on each side of the joint line) turns by a fraction of
  the joint's angle that depends only on how far along the bone it sits (smoothstep);
* both sides use the same rule — the parent's art near the joint turns *forward* by `w·θ`, the
  child's turns *back* by `(1−w)·θ` — so both sides (and every garment riding them) land on exactly
  the same place: the limb stays one connected tube at any angle;
* `pin` joints (hip, shoulder) only bend the child, so the top of a thigh stays flush with the
  waistband while the leg swings; `both` joints (elbow, knee, wrist, ankle) bend both sides;
* only the first **60°** (`MAX_SOFT_DEG`) is bent softly; the rest is added as a classic rigid hinge,
  because bending further would fold the inside of the limb over itself (kneeling and crouching
  still look like paper cut-outs overlapping at the knee — by design);
* `radius = bend × joint width`, widened with the angle so the inner edge never folds
  (`≥ θ·w/4 · 1.15`), and kept below 45 % of either bone's length.

Rig fields: `rig.skin` (global softness, 1 = as authored, 0 / missing = rigid — the legacy look) and
per node `bend` (softness of the joint at the node's pivot). New rigs get `DEFAULT_BEND`: elbows .45,
wrists .35, hips .35, knees .45, ankles .3, shoulders 0 (the shoulder is covered by the torso in our
art, and bending it smears the sleeve's cap). The importer's *Joints & motion* step has a
**Soft joints (stretch)** slider (`fill.softJoints`, 0–2).

**Stiff garments** (`GarmentDefinition.stiff`, default for shoes and gloves; toggle per garment in
the Outfit step) never bend — they hinge with their part. Bending a boot or a leather bracer looked
melted; cloth (trousers, sleeves, skirts) looks right soft.

What an engine needs to reproduce it: for each sprite of a limb part, find its joints
(`skinJointsFor`), then draw the sprite as a strip of small triangles across the blend band, moving
each vertex with `deformPoint` (or, per pixel, `jointTwist`). Parts without joints, stiff garments
and rigs with `skin` 0 draw as plain rotated sprites.

## Garment format (wardrobe)

```json
{
  "id": "pg_hero_man_shirt", "name": "Shirt", "slot": "shirt",
  "family": "pg_hero_man_shirt", "bodyType": "slim", "style": null, "stiff": false,
  "spriteRoot": "Wardrobe/pg_hero_man_shirt",
  "reference": { "puppet": "pg_hero_man", "rigHeight": 550, "pixelsPerUnit": 250 },
  "views": {
    "front": { "pieces": [
      { "bone": "torso", "sprite": "front_torso_body", "pivotX": 0.54, "pivotY": 0.05, "band": "body",
        "ref": { "length": 163.2, "width": 123, "axis": 90 } },
      { "bone": "torso", "sprite": "front_torso_behind", "pivotX": 0.5, "pivotY": 0.97, "band": "behind",
        "at": [0, 148], "motion": { "type": "spring", "stiffness": 55, "damping": 7, "gravity": 0.55, "inertia": 0.045, "maxAngle": 16, "sway": 1.2 },
        "ref": { "length": 163.2, "width": 123, "axis": 90 } }
    ] },
    "back": { "pieces": [ … ] }
  }
}
```

* `pivotX` / `pivotY`: where the **bone pivot** sits in the piece's sprite (fractions, y up from the
  bottom, like rig nodes) — may lie outside the sprite.
* `ref`: the bone's `length`, `width`, `axis` on the body the garment was cut on (the *reference*).
* `at`: offset of the piece's own pivot from the bone pivot, reference rig px, y up.
* `stiff`: the garment hinges instead of bending on soft joints (boots, bracers, armour).

## Resizing to another body

Garments are cut on one body and worn by any layered body. Per piece, with `ref` (reference bone)
and `target` (the wearer's bone):

```
along  = clamp(target.length / ref.length, 0.5, 2)
across = clamp(target.width / ref.width,  0.5, 2)        (along if a width is missing)
turn   = clamp(target.axis − ref.axis, −35°, 35°)
M = R(−turn) · R(a) · diag(along, across) · R(−a)        a = −ref.axis (canvas angle of the bone)
```

`M` (`fitMatrix`, canvas convention `[a, b, c, d]`) is applied in sprite space around the pivot;
`at` offsets go through the same matrix (`applyFitToOffset`). On the reference body `M` is the
identity. Why per bone: a stout body has longer/wider bones in different proportions than a slim
one; scaling the whole outfit uniformly would leave sleeves too short or trousers too tight.

## Body types & variants

Outfits name a garment **family**. A family can hold variants drawn for specific body types
(`bodyType: "stout"`). `resolveOutfit` picks, per slot: the family variant for the puppet's
`bodyType`, else the exact id named, else a variant with no body type, else any variant. Because
resizing happens on the fly, one drawing per garment is usually enough; add variants only when a
shape really differs (a corset on a stout body, a cape that must flare wider).

## Importing a layered sheet

The ideal layered sheet (the artist guide and the AI prompt both ask for it; see
`data/master/Sprites/Examples/hero-*-full-example.jpg`):

```
column 1            column 2               column 3               column 4
BASE BODY front     hair (front)           hair (back)            BASE BODY back
(bald, blank face,  shirt / vest (front)   shirt (back)           
 underwear)         jacket / cloak (front) jacket / cloak (back)  
pants (front)                                                      pants (back)
shoes pair · gloves/bracers pair (bottom row, front then back)
```

Everything at the scale it is worn, separate drawings with space around them, plain background.

Pipeline (`SpriteImportPipeline`):

1. **Recognise** (`detectLayeredSheet`): ≥ 5 drawings, the two tallest of similar height (the
   bodies) and the third clearly shorter. The user can force *Layered* / *Single image* in
   *Views & layers* (`layers.composition`).
2. **Tag** (`autoLayerTags`): the two bodies become the base figures (front = left). Other drawings
   go to the nearest body's view and are classified by size relative to the body: < 32 % of its
   height → shoes (about square) or gloves (taller than wide); > 56 % → jacket (`cloak` when wider
   than 85 % of the body); medium ones by vertical order — the top one near the head line is hair,
   one with two legs at the bottom is pants, else shirt. At most two shoe / glove drawings per view
   (the ones nearest the body); extras are ignored. Every tag is editable (`layers.tags`).
3. **Cut the body** exactly like a single image (seams, joints, fills) — garment islands are never
   part of the body.
4. **Fit & size** (`autoFit`): an anchor per slot (hair top at the head top, shirt top at the torso
   top, pants from the hips, shoes on the feet, gloves at the hands), then a ±8 % search maximising
   the overlap with the bones the slot covers (with a soft pull to the anchor). Users move, size,
   stretch and rotate each drawing on the canvas (corner handles = size, edge handles = width /
   height, knob = rotation) or with sliders and nudges:
   `layers.fit[islandId] = { dx, dy, scale, sx?, sy?, rot? }` (`placeIsland`: resized about the
   drawing's centre, then rotated). *Why per drawing and not per piece:* the artist drew the garment
   for this body; a global fit keeps its proportions, the per-bone resizing (below) handles other
   bodies.
5. **Cut the garment** (`cutGarment`):
   * **Part per pixel by connectivity through the garment.** Garment pixels lying on a base part the
     slot may use take that part; the rest take the part they connect to *through the garment
     itself* (geodesic growth inside the garment), falling back to the nearest part for drawings
     that don't touch the body. *Why:* a vest's sash hanging next to the hand is connected to the
     vest, not to the hand — "nearest part" glued it to the forearm.
   * **Sleeves only where they wrap** (`unwrapSeeds`): for shirts and jackets, an arm part keeps
     garment pixels only in cross-sections where the garment reaches both edges of the arm; where
     it merely overlaps the arm's inner edge (a vest's side beside a hanging arm) the pixels stay on
     the torso. Fewer than 15 % wrapped → no sleeve at all.
   * **Joint overlap:** each child piece also takes the garment pixels within about half its limb's
     width across its joint (into the parent's area; 4 px … 8 % of the body height), like the
     body's own underlap, so hinges never open a wedge.
   * **Seam padding:** a piece reaches 2 px under the neighbouring pieces drawn above it, so two
     pieces meeting on a zone cut (hood over / cape behind) never show a hairline gap when scaled.
6. **Zones** — see *Zones* above; strokes are applied last.
7. **Mirror** a garment view that has no drawing from the other view (noted in the UI).
8. **Export** (`buildRig`): base nodes get `layer: "base"` and `width`; every garment becomes a
   wardrobe definition (`<puppetId>_<key>`) whose pieces carry the bone metrics; the puppet gets
   `composition: "layered"` and an `outfit` of its own garments. Saving writes the garments to the
   playground wardrobe, so every layered puppet can wear them.

## Wrists, knees, ankles & long boots

* **Wrists.** Layered bodies are cut at the wrists by default (`palm_*` bones), so a glove's fist
  rides the hand and the cuff rides the forearm; the fist turns at the wrist without tearing the
  bracer. (Single images keep their previous hands setting.)
* **Knees and ankles.** Trouser legs split at the knee along the base body's seam, boots at the
  ankle; both get the joint overlap and — trousers — soft knees. Boots are stiff.
* **Long boots.** The `shoes` slot covers foot and shin, so a boot shaft up to the knee rides the
  shin. Thigh boots: paint their top onto `leg_*` with a part stroke.
* **Long gloves / gauntlets** ride palm + forearm; paint an over-the-elbow part onto `arm_*`.

## Can a layered sheet make a smooth, connected puppet? (assessment)

Checked on the two example sheets with stress poses (arm raised 100°/elbow 120°, leg 70°/knee 110°),
every shipped clip in the front view and the door / sword / wave clips in the back view (see `tests/puppet-maker/soft-joints.test.ts` for the math,
`layered-import.test.ts` for the cutting):

* **Yes for the normal range** (walk, run, attacks, chests, doors, waves): with limb-group draw
  order, connectivity cutting, wrap-tested sleeves, joint overlap and soft joints, limbs and clothes
  stay connected and no skin shows through clothes.
* **Deep crouches / kneeling** (> 60° + at knee and hip): the soft part is capped, the rest hinges;
  the result reads as paper cut-outs overlapping, not as a bent tube. Clip authors keep knees ≤ 110°.
* **The art sets the ceiling:** a base body drawn in an A-pose with separated limbs and bald head
  (as in the examples) cuts cleanly; arms drawn touching the torso or garments drawn much wider than
  the body need zone painting. Each garment needs its own drawing per view; a missing back view is
  mirrored from the front.

### Whole limbs instead of segments?

We compared the segmented hero with the same sheet imported as **whole limbs** (one sprite per arm /
leg, bent at internal joints): in stress poses the whole-limb version stretched the bracers and
boots and smeared the knees, and it cannot put a forearm in front of the chest while the shoulder
stays tucked. Segments + soft joints render as one continuous limb in the normal range and keep
per-segment depth, stiff gear and hinges for extreme angles — see decision D26 in
[decisions.md](decisions.md).

## Limitations (and the way forward)

* Long coats are cut onto the torso / legs and can separate at the hip on big strides — use a
  `cloak` style or split the coat into a jacket + skirt garment.
* Zone splits are lines, a hairline, the wrap test and user strokes — not ink-line aware.
* Other studios (combat arena, stage) draw master rigs as single images; they do not compose
  outfits or soft joints yet (they only show master puppets, which are all `single_image` today).
