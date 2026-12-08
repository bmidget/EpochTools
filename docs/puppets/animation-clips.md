# Animation clips — stops & holds

Code: `packages/puppet-maker/src/engine/clips.ts` · Tests: `tests/puppet-maker/clips.test.ts` ·
Data: `data/master/Sprites/Animations/clips.json` (playground overrides in
`data/playground/sprites/Animations/clips.json`).

## Why pose-to-pose

Our puppets are cut-out paper dolls; they read best with clear **key poses** that are **held**, not
with constantly drifting curves. Animators think in *stops* (the pose to hit) and *holds* (how long
to stay there). So a clip is a list of stops, each with the time to travel there and the time to
stay. Editing is then: pick a stop, pose the puppet, drag the move / hold lengths — the same mental
model as classic pose-to-pose animation, and far easier to keep consistent than per-channel curves.

Procedural motion stays where it beats hand-animation: **walking and running** come from the gait
solver (foot planting from the actual leg lengths), springs keep hair / capes / cloaks alive, the
expression engine blinks. A clip overrides the body pose; the rig keeps doing the rest.

## Format

```json
{
  "id": "open_chest", "name": "Open treasure chest", "category": "interact",
  "loop": false, "view": "front", "idle": 0.6, "grounded": true,
  "requires": { "prop": "chest" }, "propAt": [0.34, 0],
  "stops": [
    { "label": "approach", "move": 0,    "hold": 0.2, "ease": "easeInOut", "pose": { "prop": 0, "face": "idle" } },
    { "label": "bend & reach", "move": 0.45, "hold": 0.1, "pose": { "leg_l": [30, 60, 0], "torso": 30, "arm_r": [48, 18, 0] } },
    { "label": "lift lid", "move": 0.4, "hold": 0.1, "ease": "easeOut", "pose": { "arm_r": [95, 20, 0], "prop": 1, "face": "surprised" } }
  ],
  "markers": [ { "stop": 2, "type": "prop", "value": "open" }, { "stop": 2, "offset": 0.1, "type": "vfx", "value": "loot_sparkle" } ]
}
```

| Field | Meaning |
| --- | --- |
| `loop` | Loops back to stop 1 after the last hold. |
| `view` | `front`, `back` or `any` — the view the clip is authored for (doors are opened from behind). |
| `idle` | 0..1 — amount of breathing layered under the clip (torso ±0.9°, head ±0.7°). |
| `grounded` | Plant the lowest foot on the ground (default true). `body.y` then lifts the planted puppet. |
| `requires.item` | `any` or a grip type (`one_hand_blade`, `tool`, `device`, `shield` — [held items](#held-items)). `itemStart`: `held` / `hidden`; `hand`: `r` / `l` (the item's hand). |
| `requires.offhand` | Grip type of an item in the **other** hand (a shield). `offhandStart`: `held` / `hidden`. |
| `itemFrame` | `hand`: `item` / `offItem` are measured from the hand's axis ([held items](#held-items)). Every shipped clip uses it; missing = legacy angles (from upright). |
| `requires.prop`, `propAt` | Prop kind (`door`, `chest`) and where it stands: [forward, up] in puppet heights. |
| `overlap` | 0..0.5 — overlapping action: joints further down a chain start later and catch up ([below](#overlap)). |
| `depth` | Default limb depth for the clip (`{ arm_l: 'front' … }`, missing = `auto`) ([below](#limb-depth)). |
| `reachAnchor` | What reach targets are measured from: `handle` (default with a prop), `prop`, `ground` (default without), `head` ([below](#reach-targets)). |
| `stops[].move` | Seconds to travel from the previous pose to this one (first stop: from rest; loops: the wrap-around travel). |
| `stops[].hold` | Seconds the pose is held. |
| `stops[].ease` | `linear`, `easeIn`, `easeOut`, `easeInOut` (default), `snap`, `overshoot`. |
| `stops[].drift` | 0..0.5 — *moving hold*: during the hold the pose drifts this fraction toward the next stop. |
| `stops[].pose` | Sparse channels (below). **Missing channels carry over** from the previous stop (the first stop from rest). |
| `markers[]` | `{ stop, offset?, type, value? }` — fires `offset` s after `stop` is reached. |

### Channels & angle conventions

All angles are **anatomical degrees**, independent of which way the art faces:

| Channel | Values | + means |
| --- | --- | --- |
| `arm_l`, `arm_r` | `[shoulder, elbow, wrist]` | raise the arm forward · bend the elbow (forearm comes forward/up) · tip the hand forward |
| `leg_l`, `leg_r` | `[hip, knee, ankle]` | thigh forward · bend the knee (shin goes back) · **ankle = foot angle to the ground** (0 = flat, + = toes up) |
| `torso`, `head` | deg | lean / nod forward |
| `body` | `{ x, y, rot }` | forward offset, lift above the planted position (rig px at a 550 px tall rig; scaled with the puppet), lean of the whole body |
| `item` | deg | held item, from the hand's axis like one more joint after the wrist: 0 = the item continues the hand (a blade pointing on past the knuckles), 90 = at a right angle, tipped forward (a sword held in a fist), + = forward. Same look on every rig ([held items](#held-items)) |
| `offItem` | deg | the off-hand item (the other hand than `clip.hand`), same frame |
| `hands` | `{ arm_l?, arm_r? }`: `auto` · `grip` · `open` | discrete like `face`: `grip` closes the fingers over a held item (what `auto` does when holding), `open` shows the item over the open hand (offering it) |
| `prop` | 0..1 | prop progress (door / lid open) — tweened like any channel so the prop stays in sync |
| `face` | expression | applied from the start of the move into this stop, until another stop sets one |
| `depth` | `{ arm_l?, arm_r?, leg_l?, leg_r? }`: `auto` · `rig` · `front` · `face` · `back` | discrete like `face`: from the start of the move into this stop ([limb depth](#limb-depth)) |
| `reach` | `{ arm_l?, arm_r? }`: `[forward, up, weight]` | hand target in world units from the reach anchor; weight 0..1 tweened ([reach targets](#reach-targets)) |

`_r` is the limb on the side the character faces (screen right when the art faces right). Because
the ankle is relative to the ground, feet stay flat unless a stop says otherwise — crouches need no
foot counter-rotation.

### Conversion to screen rotation (what a renderer / engine does)

With `f` = art facing (+1 right, −1 left), rotations in screen convention (+ = clockwise):

```
arm:  upper = −shoulder·f    mid = −elbow·f    end = −wrist·f
leg:  upper = −hip·f         mid = +knee·f     end = (−ankle·f) − (upper + mid)
torso = torso·f   head = head·f   bodyRot = body.rot·f
item (itemFrame hand): direction = gripAxis − handRot + item·f   (rig degrees, y up; see held items)
item (legacy):         sprite rotation = handRot + item·f
bodyOffsetX = body.x·f·k   air = body.y·k        k = rig.height / 550
```

Limb rotations drive the nodes whose `motion` is `{ type: 'limb', chain, side, segment }`
(segment 0 = upper, 1 = mid, 2 = end; single-sprite limbs bend internally with mid / end).
`gain`, `mirror`, `bendDir` and `footLock` on a node still apply. `poseToScreen` and
`applyClipToPose` implement this exactly; both also return the screen `depth` per limb for the view
(`screenDepths`) and `applyClipToPose` the resolved reach targets.

## Limb depth

Our rigs tuck the arms **behind** the torso (the shoulder seam hides under the torso's shoulder).
That is right for arms hanging at the sides, wrong for almost every interaction: opening a chest,
holding a sword in guard, shading the eyes — the hands work **in front of the body**. Each limb
therefore has a depth per stop, in the character's own terms:

| Depth | Meaning | Front view draws it | Back view draws it |
| --- | --- | --- | --- |
| `auto` (default) | from the pose (below) | — | — |
| `rig` | the rig's own order | rig order | rig order |
| `front` | in front of the chest | over the torso, under the head | **behind** the body (hidden by the back) |
| `face` | in front of the face too | over everything | behind the body |
| `back` | behind the back | under everything | over the body |

`auto` (`resolveDepth`, thresholds `AUTO_DEPTH`): an arm raised forward (shoulder ≥ 5°) or with its
elbow bent forward (≥ 25°) is `front`; swung back (shoulder ≤ −20°) is `back`; a leg forward / back of
the hip line (±12°) is `front` / `back`; otherwise `rig`. The near arm of a 3/4 view crosses the
torso almost as soon as it moves forward, so the switch happens while the overlap is still tiny —
no visible pop. Explicit values win; a stop's depth applies from the start of the move into it.

Draw order (`sortForDraw(nodes, { depth })`, docs in [layers-and-outfits.md](layers-and-outfits.md#draw-order-exact)):
only segments from `DEPTH_FROM_SEGMENT` down move — **arms: forearm + hand (+ their clothes and the
held item)**, the upper arm keeps its rig place so the shoulder stays tucked (the cut-out animator's
trick); **legs: the whole leg**, but `front` legs stay under the torso (the hip stays tucked) and go
over the other limbs. A single-sprite limb (no lower segment) moves as a whole. `front` = just above
the torso group, `face` = above everything, `back` = below everything. The held item is drawn with
its hand, so a sword held behind the back goes behind the body.

### Limb rules of a rig (walks and clips)

A character drawn in a 3/4 pose has arms that should not disappear behind the body when they swing
back, and a near leg that is always the front leg — that is a property of the **rig**, not of each
clip. `rig.views[view].limbDepth` (edited in *Joints & motion → Arms & legs vs the body*) gives each
limb a rule for that view, in screen terms:

| Rule | Meaning |
| --- | --- |
| `rig` (default) | the rig's layer order; clips' `auto` depth still brings a raised arm in front |
| `swing` | in front of the body when the limb swings forward, behind when it swings back — in walks (from the gait) and in clips (from the pose); flipped for the back view like clip depths |
| `front` | always in front of the body (a leg: the front leg, over the other leg) |
| `back` | always behind the body |

Precedence per limb and frame (`resolveLimbDepths`, `engine/clips.ts`): the clip's **explicit** depth
→ the rule (`front` / `back`, or `swing` when the limb is clearly forward / back) → the clip's `auto`
depth → the rig order. Walks have no clip, so the rules are what lay the limbs out there (the swing
angle comes from the gait: `walkSwing` in `ui/renderer.js`). Girl start: the far arm stays in front,
the near arm swings, the right leg is the front leg (front view).

## Reach targets

A hand that must touch something — a chest lid, a door ring, an item on the floor, the brow — can't
be authored in angles alone: a 5′ 4″ and a 6′ 4″ character need different angles for the same
handle. A stop gives an arm a target `reach: { arm_r: [forward, up, weight] }` in **world units**
(metres) from the clip's anchor:

* `handle` (default when the clip needs a prop): the prop's `handle`, moving toward `handleOpen` as
  the `prop` channel opens it — the hands ride the lid / door ring;
* `prop`: the prop's bottom-centre; `ground`: the ground under the character (default otherwise);
* `head`: the head's pivot (the neck) this frame — hand to the brow, to the chin.

Anchor in rig px: `(propAt.x · rigHeight + handle.x · ppu) · facing, propAt.y · rigHeight + handle.y · ppu`
with `ppu = rigHeight / size.height` (`reachAnchor`, `reachTargets` in `engine/clips.ts`).

At draw time (`applyReach` in `ui/renderer.js`, math in `engine/reach.ts`): forward kinematics of
the authored pose gives shoulder, elbow and grip (`hand_*` node); the target is blended from the
authored grip position by the weight (`blendTarget`); two-bone IK (`solveReach`) keeps the current
elbow direction and returns extra upper-arm / forearm rotations (canvas degrees, applied through the
limb's `gain` / `mirror` / `bendDir`); 2–4 iterations absorb rig details. Out of reach → the arm
points straight at the target. Single-sprite arms bend at their internal elbow. The wrist keeps its
authored angle. Weights and offsets tween like any channel, so the hand travels onto the handle
during the move.

## Overlap

`overlap` (0..0.5) gives **overlapping action** — the successive breaking of joints of hand-drawn
animation: during a move, each channel starts `overlap × step` of the move later and catches up
(`lerpPoseStaggered`, steps `OVERLAP_STEPS`: shoulder / hip / torso / body / prop 0, elbow / head 1,
knee 0.5, wrist / item 2, ankle 1). Every channel still arrives exactly on the stop, so holds and
markers are unaffected. Shipped clips use 0.12 (0 = plain tween; `snap` moves ignore it).
Follow-through after a stop comes from springs (hair, capes) and `overshoot` eases.

## Timing & sampling

```
t = 0
for each stop i:
    if not (loop and i == 0): t += move_i        arrive_i = t
    t += hold_i                                  leave_i  = t
duration = t + (loop ? move_0 : 0)
```

At time `t` (wrapped into the duration for loops, clamped otherwise):

* **Before** `arrive_i` (after `leave_{i−1}`): moving — `u = (t − leave_{i−1}) / move_i`,
  `pose = lerp(holdEnd(i−1), pose_i, ease_i(u))`. The first stop moves from rest (non-loops).
* **Between** `arrive_i` and `leave_i`: holding — `pose = lerp(pose_i, pose_{i+1}, drift_i · easeInOut(u))`.
* After the last hold of a loop: wrap travel `lerp(holdEnd(last), pose_0, ease_0(w))`.
* `holdEnd(k) = lerp(pose_k, pose_{k+1}, drift_k)` — where a moving hold ended; the next move starts
  there so nothing jumps.

Ease functions (`x` in 0..1):

| Ease | f(x) |
| --- | --- |
| linear | x |
| easeIn | x² |
| easeOut | 1 − (1 − x)² |
| easeInOut | x < ½ ? 4x³ : 1 − (−2x + 2)³ / 2 |
| snap | x ≥ 1 ? 1 : 0 — *stepped*: the old pose is kept for the whole move, then the new one pops in |
| overshoot | 1 + 2.70158(x − 1)³ + 1.70158(x − 1)² |

Angles interpolate linearly in degrees (no wrap). Markers fire once per pass in `(t0, t1]`,
including across a loop's wrap (`markersBetween`).

## Markers (game sync points)

| Type | The game should… |
| --- | --- |
| `contact` | apply the hit / press / pick-up now (damage frame, switch press). |
| `sfx` / `vfx` | play the sound / effect named in `value`. |
| `grab` / `release` | show / hide the held item (attach to / detach from the hand); `value: "offhand"` = the off-hand item. |
| `prop` | advance the prop's state machine (`value`: `open`). The visual is driven by the `prop` channel. |
| `event` | a gameplay cue named in `value` (e.g. `walk_through` after a door opens). |

## Held items

Code: `packages/puppet-maker/src/engine/held.ts` (maths, grip types, profiles), `ui/renderer.js`
(drawing), `ui/scene.js` (clip scene). Tests: `tests/puppet-maker/held-items.test.ts`.

**Grip frame.** Each hand has a grip node `hand_l` / `hand_r` (no sprite): the point an item's
`grip` lands on, and the rest **hand axis** `grip.axis` (rig degrees, y up: wrist → knuckles; the
importer measures it, *Joints & motion → Hands & grips* edits it; missing = the axis of the bone the
grip hangs from). With `clip.itemFrame: "hand"` the `item` channel is an angle from that axis, like
one more joint after the wrist:

```
direction (rig deg, y up) = gripAxis − handRot + (item + held.angle) · f
sprite rotation (canvas)  = −(direction − held.axis)        (mirrored for art facing left)
```

`handRot` is the hand's world rotation this frame (canvas degrees, 0 at rest), `f` the art facing.
Because the axis belongs to the rig, one clip holds a sword the same way on an A-posed hero and on a
puppet whose hands hang straight down. Values to remember: `0` continues the hand, `90` is a sword in
a fist (blade forward when the arm hangs), `180` points back up the arm.

*Legacy clips* (no `itemFrame`) keep the old rule — the item sprite turns with the hand from
upright, `item` + = clockwise facing right. `legacyItemToHand(a) = 180 − a` converts them exactly for
hands hanging straight down (what the legacy values were authored on);
`scripts/migrate-clip-items.ts` migrated the shipped clips once, the clip editor has a *Convert to
hand frame* button for playground ones. Procedural presets (walk armed) still use the legacy rule.

**Fingers over the handle.** The importer cuts a **finger overlay** from each hand: the part of the
hand (and of a glove on it) beyond a line a little before the grip point — or a region lassoed in
*Joints & motion → Hands & grips*. Overlays are nodes `fingers_l` / `fingers_r` (`overItem`, riding
the hand bone, same sprite size and pivot) and glove pieces with `overItem: true`. They are **only
drawn when that hand holds an item in the `grip` layer**, right after the item:

```
… forearm, hand, glove (+ sleeve pieces) → ITEM → finger overlays (base, then glove)
```

so the fist closes around the handle without any new art; an empty hand draws nothing extra. A hand
pose `open` (the `hands` channel) skips the overlays: the item lies over the open hand.

**Item layers** (`held.layer`, per view `held.views.<view>.layer`): `grip` (default, above),
`over` — over the whole hand (a shield seen from the front), `under` — just below the hand's
forearm and hand (a shield seen from behind, the arm in front of its straps). Items are drawn with
their hand, so they follow its depth (behind the body when the arm swings back).

**Grip types** (clips require one; the game maps its own items): `one_hand_blade` (sword, knife),
`tool` (held by a handle and pointed — the bellows), `device` (held up by a handle — the clockwork
spinner), `shield` (strapped to the off-hand forearm). An item names its grip in `grip` /
`held.grip`, else it follows from `held.hold` (`thrust` → blade, `hang` → tool, `raise` → device,
`brace` → shield).

**Item profiles** (`Props/props.json → items`, playground overrides in
`data/playground/sprites/Props/props.json`): for previews and as the reference for engines —

| Field | Meaning |
| --- | --- |
| `grip` | grip type |
| `held.height` | size in metres (the sprite is scaled to it; 1 unit = 1 m) |
| `held.views.<front/back>.sprite`, `.grip` | art per view and the grip point in its pixels |
| `held.axis` | the item's main axis in its sprite (degrees, y up; 90 = pointing up from the grip) |
| `held.angle` | extra angle added to the clip's `item` (an item naturally held tilted) |
| `held.layer`, `held.views.<v>.layer` | `grip` / `over` / `under` (above) |

The Animations step has an **✋ Grip** editor: pause, drag the item on the canvas to move where the
hand holds it, Shift+drag to turn it (`held.angle`), set size / axis / layer, save (playground). A
knob on each held item (when pose handles are on) turns the stop's `item` / `offItem` channel.

**Two hands.** `clip.hand` holds the item, the other hand the off-hand item (`requires.offhand`,
`offItem`, `offhandStart`, markers with `value: "offhand"`). Two-handed grips on one item are not
modelled yet (a second hand can use a reach target).

## Props

* Props stand on the ground at `propAt` (puppet heights, forward / up) and draw `behind` the
  puppet, `between` its body and the hands in front of it (renderer option `between`, drawn just
  before the first hand that comes in front), or in `front` (`props.json → layer`). Drawing rules for
  the shipped props (`ui/props.js`):
  * **chest** (front view): `inside` drawn behind the base when open, then `base`, then the `lid`
    (hinged at the base top) raised by `0.62 · lidHeight · p` and squashed vertically to `1 − 0.6p`.
  * **door** (back view, behind the puppet): `light` in the doorway when open, the `panel` scaled
    horizontally to `1 − 0.82p` from its left hinge (darkening as it swings away), then the `frame`.

## Editing in the studio (Animations step)

* Left: the ideal animation set with what this puppet plays per slot (library default, the puppet's
  own pick, fallback or missing) plus other clips. Procedural slots (walk / run) show as procedural.
* Centre: live preview with the prop and the held items (toolbar: *Item* for the clip's hand,
  *Off-hand*, ✋ *Grip* editor). Pause → **pose handles** on elbows, wrists, knees, ankles, neck
  (torso lean), head top and pelvis (body x / y), and a knob on each held item (its `item` /
  `offItem` angle); dragging one rotates the joint above it. Onion skin ghosts the previous and next
  stops.
* Bottom: the timeline — hatched = move, solid = hold; drag a block's right edge to retime; click a
  stop to select & pose it; `+ Stop` copies the selected pose; markers sit under the track.
* Right: slot info and *this puppet plays …* (per-puppet choice), clip settings (overlap, default
  limb depth, reach anchor, item / off-hand needs, item hand), the selected stop's channels (empty =
  carried over, shown greyed) incl. item / off-hand angles, hand poses, limb depth selects and reach
  targets (weight, forward, up), markers, save. Reach targets show as
  red crosshairs on the canvas; drag one to move the target.
* Master clips are never edited: saving writes a playground copy with the same id (the merged data
  uses it). New clips are created with `+ New clip` / `Duplicate`.
* Legacy keyframed `actions` convert with `legacyActionToClip` (normalised times → moves, `swing` →
  the lead / off / both arms, `crouch` → bent legs, `contact` → a marker).
