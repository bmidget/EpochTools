# Faces — feature sets & the expression engine

Code: `packages/puppet-maker/src/engine/face.ts` (feature faces), `src/rig.ts`
(`PuppetExpressionEngine`, `PuppetRig2D.resolveFaceState`), built-in art `src/art/faceParts.ts`.
Tests: `tests/puppet-maker/face-features.test.ts`.

## Feature faces

A face is **three features drawn on the faceless front head**: `eyes`, `nose`, `mouth` (eyebrows are
part of the eye art for the expressions that need them). Each feature uses a **set** from the face
library plus a **placement** stored on the puppet:

```json
"features": {
  "eyes":  { "set": "eyes_round",   "x": 0.55, "y": 0.50, "size": 1.0, "width": 1.1, "spacing": 0.30, "rotation": 0 },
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
| `spacing` | eyes only: distance between the eye centres, fraction of head width | 0.05..0.8 |
| `rotation` | tilt in degrees (the second eye tilts mirrored) | −45..45 |

Layout (`layoutFeatureFace`), in head-sprite pixels (head `W × H`):

```
baseW = set.size · size · W          w = baseW · width          h = baseW · set.aspect
eyes:  left eye centre  (x·W − spacing·W/2, y·H), right eye (x·W + spacing·W/2, y·H) drawn mirrored
nose / mouth: centre (x·W, y·H)
```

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

* Eye art is the **screen-left eye** (inner corner on the right); the other eye is its mirror image.
* `size` = default drawn width as a fraction of the head width; `aspect` = sprite height / width (so
  layouts never need to load images).
* Built-in (29 sets):

  | Feature | Sets (id suffix — look) |
  | --- | --- |
  | Eyes (10) | `bead`, `round`, `sparkle` (anime, lashes), `sleepy`, `fierce` (almond, villain), `button` (tiny), `almond` (natural adult, heavy lid), `bigpupil` (kawaii, huge iris), `narrow` (stern / old, thick straight brow), `lashes` (doll, long lashes) |
  | Mouths (9) | `line` (simple), `cartoon`, `cat`, `toothy` (grin), `small` (tiny, cute), `smirk` (lopsided, rogue), `lips` (coloured lips), `fangs` (monster / vampire), `mustache` (mustache over the mouth) |
  | Noses (10) | `dot`, `button`, `hook`, `triangle` (shadow), `nostrils`, `long`, `wide`, `snub` (upturned), `pointy` (goblin / witch, points to the facing side), `line` (manga L) |

  Combined with per-puppet placement (size, width, spacing, tilt, up/down/left/right) they give a
  wide range of faces from one library. They are drawn in code
  (`src/art/faceParts.ts`, regenerate with `npm run gen:puppet-art`), so adding a set is a code change
  that can be reviewed. AI-generated sets land in the playground library (see
  [ai-assist.md](ai-assist.md)).

### Expression vocabulary & fallbacks

`idle, blink, happy, angry, sad, surprised, hurt, dizzy, talk` — every eye set has all but `talk`,
every mouth set all but `blink`, noses just `idle`. Other state names used by the game map onto them,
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

Pick a feature tab, click a set, then drag the feature on the zoomed head (scroll to resize) or use
the sliders — *Left ↔ Right, Up ↕ Down, Size, Wider ↔ narrower, Eye spacing, Tilt*. The toolbar
previews each expression; the strip shows them all at once. Changes save to the puppet (import
sessions keep them in the recipe; playground puppets in `puppets.json`; master puppets are read-only).
