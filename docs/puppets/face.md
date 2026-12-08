# Faces — feature sets & the expression engine

Code: `packages/puppet-maker/src/engine/face.ts` (feature faces), `src/rig.ts`
(`PuppetExpressionEngine`, `PuppetRig2D.resolveFaceState`), built-in art `src/art/faceParts.ts`,
features cut from a picture `src/faceExtract.ts`.
Tests: `tests/puppet-maker/face-features.test.ts`, `tests/puppet-maker/face-picture.test.ts`.

## Feature faces

A face is **up to four features drawn on the faceless front head**, in this order: `eyes`, `brows`,
`nose`, `mouth`. Each feature uses a **set** from the face library plus a **placement** stored on the
puppet:

```json
"features": {
  "eyes":  { "set": "eyes_round",   "x": 0.55, "y": 0.50, "size": 1.0, "width": 1.1, "spacing": 0.30, "rotation": 0 },
  "brows": { "set": "brows_soft",   "x": 0.55, "y": 0.39, "size": 1.0, "width": 1.0, "spacing": 0.32 },
  "nose":  { "set": "nose_button",  "x": 0.57, "y": 0.60, "size": 1.0, "width": 1.0 },
  "mouth": { "set": "mouth_cartoon","x": 0.57, "y": 0.70, "size": 1.0, "width": 1.0 },
  "expressions": { "menace": { "mouth": "grin" } }
}
```

| Placement | Meaning | Range |
| --- | --- | --- |
| `x`, `y` | centre, as fractions of the head sprite (0,0 = top-left) — *left/right*, *up/down* | 0..1 |
| `size` | uniform size multiplier of the set's default size | 0.3..3 |
| `width` | horizontal stretch — *wider / narrower* (height unchanged) | 0.4..2.5 |
| `spacing` | eyes & brows: distance between the two centres, fraction of head width | 0.05..0.8 |
| `rotation` | tilt in degrees (the second eye / brow tilts mirrored) | −45..45 |

Layout (`layoutFeatureFace`), in head-sprite pixels (head `W × H`):

```
baseW = set.size · size · W          w = baseW · width          h = baseW · set.aspect
eyes, brows: left one at (x·W − spacing·W/2, y·H), right one at (x·W + spacing·W/2, y·H), drawn
             mirrored — or, for a pair set, its own right sprite (w·right.scale, h from right.aspect)
nose / mouth: centre (x·W, y·H)
```

### Brows

Brows are their own feature (since D42): any brow style goes with any eyes. A brow set only needs an
`idle` sprite — for every other expression the brows **move** (`BROW_MOTION`, applied when the set
has no sprite of its own for that expression; `"motion": false` turns it off):

| Expression | Move (screen-left brow; the right one mirrors) |
| --- | --- |
| happy | up a little, outer end up |
| angry (menace …) | down, inner end down (+15°) |
| sad (worried) | inner end up (−14°) |
| surprised (shock) | raised high |
| hurt | down, frowning |
| dizzy | up, tilted |

Eye sets whose art carries brows for some expressions (angry, sad, surprised …) have **brow-less
copies** of those sprites (`browless: { angry: "angry_nobrow", … }`); when the puppet also wears a
`brows` feature they are used instead, so brows are never drawn twice. The generator makes them
automatically (every built-in eye set, `npm run gen:puppet-art`).

When brows are first picked in the Face step they are placed above the eyes (same centre and
spacing); *Brows follow the eyes* (on by default) moves them along when the eyes are dragged or slid.

Features are drawn right after the head sprite (under hair and hats). They are drawn only on the
**front** view; the back of the head has no face. When a puppet has both `features` and a legacy
`face`, `features` wins.

## Face sets (library)

```json
{ "id": "eyes_round", "feature": "eyes", "name": "Round", "spriteRoot": "FaceParts/eyes_round",
  "variants": { "idle": "idle", "blink": "blink", "happy": "happy", "angry": "angry", "sad": "sad",
                "surprised": "surprised", "hurt": "hurt", "dizzy": "dizzy" },
  "mirror": true, "size": 0.23, "aspect": 1.238 }
```

* Eye and brow art is the **screen-left** one (inner end, toward the nose, on the right); the other is
  its mirror image — unless the set is a **pair** (`right: { variants, aspect, scale }`): then the
  screen-right sprite is drawn as it is (e.g. the narrower far eye of a ¾ face). Expressions without
  a right-hand sprite fall back to the mirrored left one.
* `size` = default drawn width as a fraction of the head width; `aspect` = sprite height / width (so
  layouts never need to load images).
* Built-in (36 sets):

  | Feature | Sets (id suffix — look) |
  | --- | --- |
  | Eyes (10) | `bead`, `round`, `sparkle` (anime, lashes), `sleepy`, `fierce` (almond, villain), `button` (tiny), `almond` (natural adult, heavy lid), `bigpupil` (kawaii, huge iris), `narrow` (stern / old, thick straight brow), `lashes` (doll, long lashes) |
  | Brows (6) | `thin`, `soft` (brown, tapered), `bold` (thick, heroic), `arched` (high, elegant), `bushy` (old / dwarf), `outlined` (golden fill + ink outline, painted style) |
  | Mouths (10) | `line` (simple), `cartoon`, `cat`, `toothy` (grin), `small` (tiny, cute), `smirk` (lopsided, rogue), `lips` (coloured lips), `fangs` (monster / vampire), `mustache` (mustache over the mouth), `soft_lips` (painted pink lips, no outline — like Girl start's example) |
  | Noses (10) | `dot`, `button`, `hook`, `triangle` (shadow), `nostrils`, `long`, `wide`, `snub` (upturned), `pointy` (goblin / witch, points to the facing side), `line` (manga L) |

  Combined with per-puppet placement (size, width, spacing, tilt, up/down/left/right) they give a
  wide range of faces from one library. They are drawn in code
  (`src/art/faceParts.ts`, regenerate with `npm run gen:puppet-art`), so adding a set is a code change
  that can be reviewed. AI-generated sets land in the playground library (see
  [ai-assist.md](ai-assist.md)).

### Expression vocabulary & fallbacks

`idle, blink, happy, angry, sad, surprised, hurt, dizzy, talk` — every eye set has all but `talk`,
every mouth set all but `blink`, noses and brows just `idle` (brows move instead). Other state names used by the game map onto them,
tried in order before `idle` (`EXPRESSION_ALIASES`):

| State | Tries |
| --- | --- |
| worried | sad |
| menace | angry |
| grin, laugh | happy |
| hurt_big | hurt |
| ko | dizzy → hurt |
| shock | surprised |
| sleepy | blink |

Blinking only swaps the **eyes** to `blink` (the mouth keeps its expression). A puppet can remap an
expression per feature (`features.expressions`).

## The expression engine

`PuppetExpressionEngine.step()` picks the active state each frame:

```
forcedState (set by the game or by an animation clip's face channel)
  > reaction   (if its priority ≥ the mood's)
  > mood       (highest priority whose condition holds)
  > ambient beat (only when nothing else is active)
  > defaultState / idle
```

* **Moods** (`puppet.moods`): `{ state, when }` — every field of `when` must hold:
  `hpBelow`, `hpAbove`, `isStaggered`, `isDead`, `flag` (alias `hasFlag`), `context`
  (`combat`, `exploration`, `cutscene` …), `intent` (combat intent shown, e.g. `Attack`).
  **Unknown fields fail closed** (a mood written for a newer engine never fires by accident).
* **Reactions** (`puppet.reactions`): `{ event, state, role, when, duration }` — `role`
  (`source` / `target`) must match the side of the event; `when` checks the event: `minHpLost`,
  `maxHpLost` (0 = a miss / block), `minHpLostPercent` (0..1). When several reactions match, the
  highest-priority state wins (a big hit shows `hurt_big`, not `hurt`). A running reaction is only
  interrupted by one of equal or higher priority.
* **Ambient** (`puppet.ambient`): every `minInterval..maxInterval` s (uniform random) a
  weight-random entry plays for its `duration`. Randomness is seeded by the puppet id, so a puppet
  behaves the same way every run (reproducible previews, tests and replays).
* **Priorities / durations**: legacy faces read them from `face.states`; feature faces use
  `FEATURE_FACE_STATES` (idle 0, talk 4, happy/grin 6, sad/worried 8, menace 9, angry 10 + head shake,
  surprised 12, hurt 20, dizzy 30, hurt_big 35, ko 50; surprised / hurt / hurt_big / ko don't blink).
* **Blink**: every `face.blink.minInterval` s (default 2.8) for `duration` (default 0.12) s.

Game events the data uses today: `OnAfterDamageTaken`, `OnAfterDamageDealt`, `OnBattleIntro`,
`OnPlayerSpotted` (bear). The engine is event-name agnostic.

> Bug fixed with this change: the engine used to ignore `when.context / intent / flag` (so the bear
> looked menacing all the time) and `role` / the `when` block of reactions (so it showed `hurt` when
> *it* hit the player for 0 damage). Both are covered by tests now.

## Legacy slot faces

Older puppets (Mortimer, the bear) use `face.slots` (named positions) and `face.states` (sprite per
slot per state, with `inherits`, `priority`, `blinkable`, modifiers). They keep working unchanged and
show in the studio; the Face step can switch a playground puppet to a feature face.

## Editing (Face step)

Pick a feature tab (*Eyes, Brows, Nose, Mouth*), click a set, then drag the feature on the zoomed
head (scroll to resize) or use the sliders — *Left ↔ Right, Up ↕ Down, Size, Wider ↔ narrower,
Eye / Brow spacing, Tilt*. The toolbar previews each expression; the strip shows them all at once.
Changes save to the puppet (import sessions keep them in the recipe; playground puppets in
`puppets.json`; master puppets are read-only).

## Taking features from a picture

*From the picture → ✂ Cut … from the picture* (Face step, any puppet with an example image — or the
sheet of an import session) turns a drawing of the finished character into face sets
(`POST /api/face-sets/from-picture`, `src/faceExtract.ts`):

1. **Box** the feature on the picture (wheel to zoom, right- or Space-drag to pan). Leave a little
   skin around it. If it touches hair or the face outline, draw a **lasso** around it instead.
   Eyes and brows: box the *screen-left* one; optionally the *screen-right* one too (a pair — the far
   eye of a ¾ face is narrower) — alone, a screen-right box is mirrored. Optionally box the **head**
   (ear to ear, crown to chin): the set then gets its size relative to the head and is placed where
   the picture has it.
2. The box is **keyed against the skin** around it: the skin colour is the most common light colour
   on the box border; alpha ramps with the colour distance (20 → 70) and semi-transparent pixels are
   un-mixed (`colour = a·ink + (1−a)·skin`), so anti-aliased edges sit cleanly on any head. Drawings
   entering from the box edge (hair, face outline) and specks are dropped; holes enclosed by the
   drawing (iris highlights, eye whites) are kept; soft pixels only survive next to the drawing (no
   blush patches). Small crops are upscaled (≈128 px wide) so the studio's zoomed head stays sharp.
3. **Expressions are derived** from that one drawing (every sprite of a set shares one canvas):
   * eyes — the upper lid is traced (per column, capped at the lid thickness, smoothed, brush-tapered):
     *blink* = the lid turned upside down (∪), *happy* = the lid as an arch (∩), *angry* / *sad* = the
     lid lowered over the eye, slanted toward / away from the nose, *surprised* = 10 % bigger,
     *hurt* = a chevron toward the nose, *dizzy* = a spiral — in the drawing's own ink and weight;
   * mouths — *happy* / *sad* bend the corners up / down, *talk* / *surprised* open it (the lower half
     moves down along the lip line over a dark opening), *angry* / *hurt* show clenched teeth,
     *dizzy* wobbles;
   * brows and noses keep one drawing (brows move with the expression).
4. Preview every expression, name it, **Save & put on the head**: the set lands in the playground face
   library (`data/playground/sprites/FaceParts/<id>/`, `source` records the picture) and on the head.

**Girl start** wears sets cut from her example image this way: `girl_start_eyes` (a ¾ pair, the far
eye 0.66× as wide), `girl_start_brows` (her visible right brow, mirrored), `girl_start_nose`,
`girl_start_mouth` (pink lips).
