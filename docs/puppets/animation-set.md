# The ideal animation set

Data: `data/master/Sprites/Animations/animation_set.json` (slots) and `clips.json` (the default
clips). Code: `packages/puppet-maker/src/engine/animationSet.ts` (`resolveSlot`, `coverageReport`).
Tests: `tests/puppet-maker/clips.test.ts`.

## What a slot is

The game never asks for a clip by file name; it asks for a **slot** ("open the door", "slash").
Each slot has a default — an authored clip or a procedural preset — and a fallback slot. A puppet
may pick its own clip for a slot (`puppet.animations`). So a puppet is animatable as soon as it has a
rig, every slot resolves to *something*, and special puppets can be given special moves without
changing the game.

Resolution (`resolveSlot`): the puppet's own pick for the slot → the slot's procedural preset → the
slot's default clip → repeat with the fallback slot (up to 5 deep). The studio shows the result per
slot: library default, the puppet's pick, fallback, or missing.

## Why these slots

* **Core** is what every character does on screen: stand, walk, run, jump, get hurt, be knocked out,
  celebrate. `idle` is the universal fallback, so a puppet with only an idle still works.
* **Emotes** carry dialogue and cutscenes without extra text (talk, nod, shake, look around, be
  surprised, wave).
* **Interactions** are the adventure verbs. Doors are walked *into* the screen, so `open_door` is
  authored for the **back view**; chests are opened facing the camera (**front view**). Both drive
  their prop through the `prop` channel so the lid / door always matches the hands, and expose
  markers for the game (`prop` when it opens, `event: walk_through` when the door is open).
  `item_get` (hold the find high) follows `open_chest` / `pick_up`.
* **Items** cover the sword (grip type `one_hand_blade`): draw, idle in guard, walk armed, slash,
  thrust, sheathe. Holding is done by the `item` channel plus `grab` / `release` markers; walking
  armed needs no clip because the gait keeps the holding arm steady.
* **Combat** gives attacks and defence that work without an item; sword attacks fall back to them.

Every slot also documents itself (`description`, `why`) in the JSON — the table below is generated
from it.

## Slots

### Core (every puppet)

| Slot | Req. | Plays | Loop | View | Needs | Markers | Fallback | What | Why |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `idle` | ✔ | `idle` | loop | any | — | — | — | Standing still; breathing and a slow weight shift. | Everything returns here; every other slot falls back to it, so a puppet with only an idle still works. |
| `walk` | ✔ | procedural `walk_natural` | loop | any | — | — | `idle` | Natural walking stride (gait solver plants the feet). | Walking is generated from the rig (leg lengths, foot planting), so it needs no authoring and stays correct when outfits or body types change. |
| `run` |  | procedural `run_natural` | loop | any | — | — | `walk` | Running stride with a flight phase. | Same gait solver as walk at a faster cycle; games that never run can skip it. |
| `jump` |  | `jump` | once | front | — | contact | `idle` | Crouch, launch, air, land. | Platforming and dodges; the "contact" marker is the take-off frame so physics can start on time. |
| `hurt` | ✔ | `hurt` | once | front | — | contact | `idle` | Small hit recoil, then back to idle. | Every combat hit needs instant feedback; the contact marker syncs the hit flash and damage numbers. |
| `hurt_big` |  | `hurt_big` | once | front | — | contact | `hurt` | Big hit: knocked back, lands and recovers. | Crits / heavy hits read differently from chip damage. |
| `knocked_out` | ✔ | `knocked_out` | once | front | — | contact | `hurt` | Buckles to the knees and slumps; holds the last pose. | Defeat must be unambiguous; it holds its last pose until the game removes the puppet. |
| `victory` |  | `victory` | loop | front | — | — | `idle` | Fist pump celebration (loops). | End of battle / quest complete beats. |

### Emotes (dialogue & cutscenes)

| Slot | Req. | Plays | Loop | View | Needs | Markers | Fallback | What | Why |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `talk` | ✔ | `talk` | loop | front | — | — | `idle` | Hand gestures with talking mouth shapes. | Dialogue is the most common cutscene state; the clip also cycles the talk expression. |
| `nod` |  | `nod` | once | front | — | — | `talk` | Nods yes: two quick dips of the head with a happy face. | Cheap, readable agreement in dialogue without a line of text. |
| `head_shake` |  | `head_shake` | once | front | — | — | `talk` | Shakes the head no (quick tilts side to side, sad face). | Disagreement or refusal in dialogue without a line of text. |
| `look_around` |  | `look_around` | once | front | — | — | `idle` | Hand to the brow (reach target from the head, drawn over the face), scans far and near. | Exploration beats (arriving somewhere new, searching). |
| `surprised` |  | `surprised` | once | front | — | — | `hurt` | Startled jump back. | Ambushes, reveals, the player being spotted. |
| `wave` |  | `wave` | loop | front | — | — | `talk` | Waving hello / goodbye (loops). | Greetings in towns and party scenes. |

### Interactions (props & items)

| Slot | Req. | Plays | Loop | View | Needs | Markers | Fallback | What | Why |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `open_door` | ✔ | `open_door` | once | back | prop: door | prop, event | `press_switch` | Back view: the hand lands on the ring (reach target), turns it, follows it as the door swings while the other hand pushes, ready to walk through. | Doors are entered by walking into the screen, so the clip is authored for the back view; the prop marker fires when the door starts to swing and the event marker when the game should move the puppet through. |
| `open_chest` | ✔ | `open_chest` | once | front | prop: chest | contact, prop | `pick_up` | Crouch behind the chest, both hands land on the lid (reach targets, hands in front of the body), lift it open with the lid, look at the loot, stand. | The core reward moment; the prop channel drives the lid so hands and lid always match, and the vfx marker times the sparkle. |
| `item_get` | ✔ | `item_get` | once | front | item: any | — | `victory` | Holds the new item high. | Shows the player what they found; plays right after open_chest or pick_up. |
| `pick_up` |  | `pick_up` | once | front | item: any | grab | `press_switch` | Crouches, the hand lands on the floor in front (reach target), grabs, rises holding it. | Items on the ground; the grab marker is when the item attaches to the hand. |
| `give` |  | `give` | once | front | item: any | release | `talk` | Offers the held item; releases it. | Trading and quest hand-ins; the release marker hands the item over. |
| `press_switch` |  | `press_switch` | once | front | — | contact | `idle` | Reaches forward and presses. | Levers, buttons, mechanisms; also the generic "use" fallback. |

### Items: one-handed blade

| Slot | Req. | Plays | Loop | View | Needs | Markers | Fallback | What | Why |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `draw_sword` |  | `draw_sword` | once | front | item: one_hand_blade | grab | `sword_idle` | Reaches for the hilt, draws, ends in guard. | Entering combat with a blade; the grab marker shows the sword in the hand. |
| `sword_idle` | ✔ | `sword_idle` | loop | front | item: one_hand_blade | — | `idle` | Guard stance holding the sword (loops). | The resting pose while armed; walking armed uses the walk slot with the item in hand. |
| `walk_armed` |  | procedural `walk_natural` | loop | any | item: one_hand_blade | — | `walk` | Walk with the item held (the gait keeps the holding arm steady). | No extra authoring: the gait solver applies the item hold pose to the arm. |
| `sword_slash` | ✔ | `sword_slash` | once | front | item: one_hand_blade | contact | `unarmed_strike` | Wind up over the shoulder, slash down and forward. | The basic armed attack; the contact marker is the damage frame. |
| `sword_thrust` |  | `sword_thrust` | once | front | item: one_hand_blade | contact | `sword_slash` | Pull back, lunge forward. | A second attack shape so combos read differently. |
| `sheathe_sword` |  | `sheathe_sword` | once | front | item: one_hand_blade | release | `idle` | Returns the sword to the hip. | Leaving combat; the release marker hides the sword. |

### Items: tools & devices

| Slot | Req. | Plays | Loop | View | Needs | Markers | Fallback | What | Why |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `tool_use` |  | `tool_use` | once | front | item: tool | contact | `press_switch` | Aims the tool held by its handle (the bellows) and works it twice; the contact marker is the first puff. | Tools are pointed at something rather than swung; one clip covers them through the grip type, and each tool's profile (axis, angle) makes it sit right in the fist. |
| `device_raise` |  | `device_raise` | once | front | item: device | contact | `item_get` | Brings the device held by its handle (the clockwork spinner) down, then thrusts it up overhead where it activates. | Devices are shown off and set off, not swung; the contact marker is when the effect starts. |

### Combat (no item needed)

| Slot | Req. | Plays | Loop | View | Needs | Markers | Fallback | What | Why |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `guard` | ✔ | `guard` | once | front | — | contact | `idle` | Arms up, braced. | Defend intent / blocking; works with or without an item. |
| `unarmed_strike` | ✔ | `unarmed_strike` | once | front | — | contact | `idle` | Wind-up and punch. | Attack when no weapon is equipped, and the fallback for any missing attack. |
| `staggered` |  | `staggered` | loop | front | — | — | `hurt` | Dizzy wobble (loops). | Stun / stagger status; loops until the status ends. |
| `shield_guard` |  | `shield_guard` | once | front | off-hand: shield | contact | `guard` | Raises the shield on the off-hand forearm in front of the body and braces behind it. | Blocking with a shield reads differently from an empty-handed guard; the shield rides the off-hand so a sword can stay in the main hand. |

## Props & held items for the set

| Prop / item | Used by | Definition |
| --- | --- | --- |
| `wooden_door` (kind `door`, 1.75 m wide, frame 2.4 m / panel 2.08 m tall, **behind** the puppet, ring handle at [0.38, 0.78] → [−0.43, 0.78] open) | `open_door` | `Props/props.json`, sprites `Props/wooden_door/{frame,light,panel}` |
| `treasure_chest` (kind `chest`, 0.95 × 0.6 m, **between** the body and the hands, lid lip at [0, 0.56] → [−0.02, 0.81] open) | `open_chest` | `Props/props.json`, sprites `Props/treasure_chest/{base,inside,lid}` |
| `iron_sword` (grip `one_hand_blade`, 0.95 m, grip at (60, 400) of 120 × 480, painted in the characters' watercolour-and-ink style from code) | sword slots, `any` | `Props/props.json → items`, sprites `Items/iron_sword/{front,back}` (`src/art/props.ts`) |
| `wind_bellows` (grip `tool`, 0.6 m, held by the right handle, body and nozzle along axis −98°) | `tool_use` | profile in `Props/props.json → items`, campaign item art `Items/wind_bellows/{front,back}` |
| `clockwork_spinner` (grip `device`, 0.7 m, held by the handle under the dial, axis 90°) | `device_raise` | profile in `Props/props.json → items`, art `Items/clockwork_spinner/{front,back}` |
| `ricochet_shield` (grip `shield`, 0.8 m, grip at the boss, straps along the hand axis; `over` the hand from the front, `under` it from behind) | `shield_guard` (off-hand) | profile in `Props/props.json → items`, art `Items/ricochet_shield/{front,back}` |

Props are sized in metres (1 world unit = 1 m), like puppet heights ([format.md](format.md#height)),
so a 5′ 4″ and a 6′ 4″ character open the same door. `handle` / `handleOpen` are where a hand
holds the prop closed / fully open: reach targets follow the handle as the `prop` channel opens it.
Held items are sized in metres too; how they sit in the hand (grip frame, finger overlays, layers)
is in [animation-clips.md](animation-clips.md#held-items). The campaign items' art had a white
die-cut border from the image generator; `scripts/clean-item-sprites.ts` peeled it off so they sit
in a hand like painted parts.

## Staging rules: making interactions look right

These are the rules the shipped clips follow, and what to check when authoring a new interaction:

1. **Hands that touch something use reach targets**, not hand-tuned angles
   ([animation-clips.md](animation-clips.md#reach-targets)). Angles only set the approach and the
   elbow direction; the arm is bent with two-bone IK so the grip lands on the handle on every puppet,
   whatever its height, arm length or crouch. Weight 0 → 1 during the move into the contact stop,
   back to 0 when letting go.
2. **Both hands work in front of the body.** Arms raised or bent forward are drawn in front of the
   chest (`auto` depth); the forearm and hand come over the torso while the shoulder stays tucked
   ([animation-clips.md](animation-clips.md#limb-depth)). In the back view the same arms are hidden by
   the back — correct for a door opened in front of the character.
3. **Props the hands open sit between the body and the hands** (`layer: "between"`): the chest covers
   the legs, the hands cover the chest. Doors stand behind the puppet (it walks into them).
4. **Stand close enough to reach.** Our characters are chibi (short arms): the chest stands at
   `propAt` 0.1 puppet heights (in front of the character), the door's ring ends up beside the body
   (`propAt` 0.12). If a reach target is out of range the arm points straight at it — visible in the
   editor as a hand short of the red target.
5. **Overlapping action** (`overlap` ≈ 0.12 on every shipped clip) makes the hand trail the shoulder
   and the head trail the torso, so moves read hand-animated rather than tweened.
6. **Hands near the face use `face` depth** (shading the eyes, hand to the chin) and a head-anchored
   reach target (`reachAnchor: "head"`).
7. **Items are angled from the hand** (`itemFrame: "hand"`): 90 holds a sword in a fist, 0 continues
   the hand. Keep a gripping hand's item between ~60 and ~120 so the handle crosses the fist (the
   finger overlay closes over it); use the `hands` channel `open` to show an item lying on the palm.
8. **Off-hand items** (a shield) ride the hand the item doesn't use; give that arm `front` depth when
   the item must cover the body.

The game substitutes its own door / chest art and items: clips only need the prop **kind** and the
item **grip type**. How the shipped props animate with the `prop` channel is described in
[animation-clips.md](animation-clips.md#props).

## Single images & fallbacks

Every slot works on every humanoid rig — layered or `single_image`, imported or hand-made — because
clips only use the standard bone chains (arms, legs, torso, head). Puppets with fewer bones (no
elbow cut) bend single-sprite limbs internally; puppets without legs (skirts, tails) keep their
planted body and animate the rest. A puppet made in a pinch from one image therefore gets the
whole set for free, just without outfits.
