# Decision log

Each entry: what we decided, the alternatives, and why. Newest topics last. When you change one of
these, update the entry (don't delete history — add "Superseded by …").

## D1 — One Create / Edit workspace

**Decision.** The Puppet Maker has a single workspace: Build (source → background → views & layers
→ cut → joints) → Dress (outfit & layers) → Face → Animate → Save, with a live preview in every step.
The old separate *Rig Tester* is folded into the Animations step (any puppet, any clip or preset,
items, props).
**Why.** Switching modes to see an animation broke the loop "change something → see it move". A
single document (an import session *or* a saved puppet) with previews inside keeps the loop tight and
lets every section (outfit, face, animations) work on any puppet.
**Details.** Saved puppets open as documents: imported ones reopen their import recipe (full
editing); master puppets open read-only (build steps locked); other playground puppets can edit
face / outfit / animation choices. Deep link: `/?puppet=<id>&step=<outfit|face|animate|preview>`.

## D2 — The TypeScript engine is the source of truth, shipped to the browser as-is

**Decision.** Runtime rules live in DOM-free TypeScript modules (`src/engine/*.ts`, `src/rig.ts`)
using erasable syntax only; the server serves them type-stripped (`GET /src/engine/<m>.ts`,
`node:module`'s `stripTypeScriptTypes`); UI code imports them with relative paths
(`../src/engine/layers.ts`) which also work when Node imports UI modules in tests.
**Why.** The preview must not drift from what the docs and tests define, and the game port needs a
single reference. Alternatives (duplicating logic in UI JS, a bundler) either drift or add
dependencies to a zero-dependency repo.
**Rules for engine modules.** No DOM, no Node APIs, no runtime imports outside `src/engine` / `rig.ts`,
only `import type` from `shared/`, no enums / parameter properties / namespaces.

## D3 — Clothing = garments riding bones; each piece is a clone of its bone

**Decision.** A layered puppet's rig is a bare base body. Garments (wardrobe items) are cut into
pieces per bone; at draw time each piece becomes a clone node of its bone.
**Alternatives.** (a) Pre-compose clothes into the body sprites — no swapping. (b) A separate
skeleton per garment — duplicated animation logic. (c) Mesh deformation — not our paper look, and
heavy for engines.
**Why.** Clones inherit everything the bone does (limb chains, springs, internal joints, paper flip)
for free, so garments never need animation code and any engine that can draw the base body can draw
outfits with one extra loop.

## D4 — Layered bodies use the standard segmented bones

**Decision.** `torso, head, arm, forearm, leg, shin, foot` per side (hands optional), limbs cut at
elbow / knee / ankle.
**Why.** Garments must ride the segment they cover (a bracer on the forearm, a boot on the foot).
Single-sprite bent limbs still work (joints are moved onto the garment sprite) but segmented limbs
give clean sleeves and trouser legs.

## D5 — Draw order: three bands + a slot stack per bone

*Superseded in part by D19 (limb groups) and D20 (`under` zone).*

**Decision.** `behind` → `body` → `front`; inside `body`, bone order first, then slot
(base, pants, shoes, shirt, jacket, gloves, hair, hat).
**Why.** Per-bone stacks keep a sleeve with its arm (so an arm behind the torso takes its sleeve
behind too) while a shirt still covers a waistband. Bands handle the things that truly span the body:
a cape behind it, the inside of the hair behind the face.

## D6 — Resize per bone on the fly; body-type variants only when needed

**Decision.** Pieces record the bone metrics they were cut on (`length`, `width`, `axis`); on another
body they stretch along / across the bone (clamped 0.5–2×, turn ±35°). Outfits name garment
*families*; a family may contain variants per `bodyType` (slim / curvy / stout / custom).
**Why.** The goal is swappable outfits across characters without drawing three versions of every
item. Per-bone scaling handles proportions that differ between bodies; variants remain available for
the shapes scaling can't fix.

## D7 — `single_image` stamp

**Decision.** `composition: "single_image"` (and every puppet without the field) means clothes are
baked in: joints, parts, face and animations work, but the game must never draw outfits on it.
**Why.** In a pinch a sprite can be made from one image; the game needs to know it can't be dressed.

## D8 — Master puppets stay read-only; new puppets can `replace` them

**Decision.** Tools never write master data. A playground puppet with `replaces: "<masterId>"` is
used wherever the game asks for that master id.
**Why.** Master is the shipped game; experiments must not damage it. Replacement gives a clean path
to rebuild a master character (e.g. a layered Mortimer) and try it everywhere before promoting it.

## D9 — Playground overrides master library records by id

**Decision.** Clips, garments and face sets merge by id with playground winning. Editing a master
clip saves a playground copy with the same id.
**Why.** Same rule as the rest of the repo (`mergeById`), so it is predictable; master stays pristine.

## D10 — Clips are pose-to-pose: stops & holds, anatomical angles

**Decision.** A clip is a list of stops (`move`, `hold`, `ease`, `drift`, sparse `pose`), channels
carry forward, angles are anatomical (`shoulder`, `elbow`, `hip`, `knee` …), the ankle is the
foot's angle to the ground, `snap` is stepped (holds the old pose for the move, then pops).
**Why.** Stops & holds is how animators plan cut-out animation and makes editing direct (pose a
stop, drag its timing). Anatomical angles make clips independent of the art's facing and portable
between puppets. A ground-relative ankle keeps feet flat in crouches without counter-animation.
Moving holds (`drift`) stop held poses from looking frozen; the next move starts where the drift
ended so nothing jumps.

## D11 — Walking and running stay procedural

**Decision.** `walk`, `run`, `walk_armed` slots play the gait solver, not clips.
**Why.** The solver plants feet from the real leg lengths of each body and adapts to held items;
hand-authored walk cycles would slide on other bodies and outfits.

## D12 — The ideal set is slots with defaults and fallbacks

**Decision.** The game asks for slots (`open_door`, `sword_slash` …) defined in
`animation_set.json`; each has a default clip / preset, a fallback slot, required markers and a
documented *why*. Doors are authored for the back view, chests for the front; props are driven by a
`prop` channel and marker.
**Why.** Any puppet is fully animatable immediately; special characters can override single slots;
the game syncs to markers instead of timings.

## D13 — Items by grip type; the reference sword lives with the props

**Decision.** Clips require a grip type (`one_hand_blade`); the preview sword is defined in
`Props/props.json → items`, not in the campaign's `items.json`.
**Why.** Combat items carry cards, triggers and balance data; adding an item there just to preview
an animation would change the game. The game maps its own items to grip types.

## D14 — Feature faces: eyes, nose, mouth sets generated from code

**Decision.** Faces are three features (eyebrows live in the eye art) from sets with one sprite per
expression, placed per puppet (position, size, width, spacing, tilt). Built-in sets are drawn in code
(`src/art`) and exported to PNG.
**Why.** Mix-and-match faces on any faceless head, tunable per puppet without new art; code-drawn
sets are reviewable, consistent in style and easy to extend. PNG outputs keep engines simple.

## D15 — Expression engine: complete conditions, fail closed, seeded randomness

**Decision.** Moods understand `context`, `intent`, `flag`; reactions `role` and `when`; unknown
condition keys fail closed; the strongest matching reaction wins; ambient beats are weighted and use a
PRNG seeded by the puppet id.
**Why.** The shipped data already used those fields and the old engine silently ignored them
(a permanently menacing bear, hurt faces on the attacker). Failing closed prevents the same class of
bug in future; seeding keeps previews and tests reproducible.

## D16 — AI: bring your own key, browser-only, drafts only

**Decision.** Gemini first; the key lives in `localStorage` and goes straight to Google; every call
is confirmed; outputs become import sessions / face-set previews; prompts target the importer's
sheet layout.
**Why.** Users pay for their own usage; the studio never stores or proxies secrets; AI output is
reviewed through the same tools as hand-drawn art.

## D17 — Touch-ups are recipe edits (basic paint / erase)

**Decision.** Erase, restore and a colour **paint** brush are background edits in the import recipe,
replayed on every rebuild. No full painting tool.
**Why.** Small fixes (a stray pixel, a gap in an outline) must survive re-cutting; real painting
belongs in the artist's own program.

## D18 — In-page saves don't hot-reload the page

**Decision.** Clip, meta and face-set saves mute the hot reload for the files they write.
**Why.** Reloading while someone edits a clip loses their place; other data edits still reload.

## D19 — Draw order groups whole limbs

**Decision.** Inside the body band, nodes are grouped by limb chain (`arm:l`, `leg:r` …; other bones
are their own group); groups sort by their front-most base part; inside a group: `under` pieces,
base parts, then garments by slot, then bone order.
**Alternatives.** Keep the per-bone stack (D5) and fix cases with `orderBias`.
**Why.** Stress renders showed the upper arm's / thigh's bare skin covering the forearm's sleeve or
the boot top at the joint (skin patches at knees and elbows). A limb is one piece of cloth-over-body:
all its clothes must be above all its skin.

## D20 — Wrap-around garments use zones, not more drawings

**Decision.** Four zones: `behind` (the whole body), `under` (below the base part it rides),
`body` (over it), `front` (the whole body). The importer picks zones per pixel (hairline, neck strip,
split lines, strokes); users paint zones and parts with a brush / lasso.
**Alternatives.** Ask artists to draw hair-front / hair-back, cuff-front / cuff-back … separately.
**Why.** Almost every garment wraps around its part (the inside of hair, a cuff or boot opening, a
hood vs. a cape): it needs two depths *relative to its own part*. Splitting the drawing is what the
zones do automatically; asking for more drawings doubles the art work and the fitting, and AI /
artists rarely produce them consistently.

## D21 — Soft joints: bend the art around elbows, knees, hips, wrists, ankles

**Decision.** Optional per rig (`rig.skin`, default 1 for new imports) and per joint (`bend`): both
sides of a joint turn pixels near it by the same smooth rule, so limbs and clothes stay one tube.
Capped at 60° of soft bend; the rest hinges rigidly. Shoulders stay rigid by default.
**Alternatives.** (a) Bigger rigid overlaps — still corners and tears at > 90°. (b) Full mesh
skinning with weights — heavy to author and to port, and not our paper look. (c) Stretching whole
sprites — distorts faces of boots and bracers.
**Why.** It answers "can the pieces stay connected?" with a rule any engine can implement with a
triangle strip, needs no new data from artists, and degrades to the old paper hinge at extreme
angles where bending would fold the limb inside out.

## D22 — Stiff garments hinge

**Decision.** `GarmentDefinition.stiff` (default for shoes and gloves) skips soft bending.
**Why.** Bent boots and leather bracers looked melted; cloth looks right soft.

## D23 — Slots stay conservative; unusual garments are painted onto parts

**Decision.** Automatic cutting only uses the bones a slot normally covers (gloves: palm + forearm;
shoes: foot + shin). Zone strokes can assign pixels to any standard bone.
**Why.** Allowing gloves to reach the upper arm split ordinary bracers at the elbow whenever the fit
was a few pixels off. Thigh boots and opera gloves are rare; painting a part is a one-stroke fix.

## D24 — Garment pixels follow the garment, sleeves must wrap

**Decision.** A garment pixel rides the part it connects to *through the garment*; for shirts and
jackets an arm keeps pixels only where the garment spans the arm's width (wrap test).
**Why.** "Nearest part" glued a vest's sash and sides to the hanging hand and arm, so bits of vest
flew off when the arm rose. Connectivity + wrap test keep vests on the torso and sleeves on arms.

## D25 — Layered bodies are cut at the wrists

**Decision.** Layered humanoids get `palm_*` bones by default (single images keep their setting).
**Why.** Gloves need a wrist: the fist must turn without dragging the cuff, and the cuff must stay
on the forearm.

## D26 — Keep segmented limbs; render them as one continuous limb

**Decision.** Layered bodies stay cut into segments (upper arm / forearm / hand, thigh / shin /
foot). Soft joints (D21) make the segments *render* as one continuous limb in the normal range.
**Alternative considered.** "Whole limbs": keep each arm / leg as one uncut sprite and bend it.
We tried it on the example hero (same sheet, joint cuts off, the existing internal-joint bending):
bracers and boots stretched with the bend, knees smeared, and the result was clearly worse in the
stress poses. A better whole-limb mesh would in the normal range look the same as soft-jointed
segments — the maths is the same — but it loses what segments give:
(1) **per-segment depth**: the forearm and hand come in front of the chest while the shoulder stays
tucked behind the torso (D27) — impossible with one sprite; (2) a rigid hinge with underlap past 60°
(a single mesh folds inside out when kneeling); (3) stiff gear (boots, bracers) that hinges instead of
bending; (4) hands that turn at the wrist and garments per segment (bracer vs sleeve).
**What we agree with.** The *look* of a whole limb — no seams, no hard corners — is the goal; it is
delivered by soft joints + limb-group draw order (D19), not by merging the sprites.

## D27 — Limb depth is authored per stop, in the character's terms

**Decision.** Each limb has a depth per stop: `auto` (from the pose), `rig`, `front` (in front of the
chest), `face`, `back`. The renderer maps it per view (front of the chest = hidden by the back in the
back view). Only the forearm + hand move in front; the shoulder stays tucked.
**Alternatives.** (a) Draw arms in front of the torso in the rig — then arms hanging at the sides
cover the torso's edge and the shoulder seams show; (b) a per-rig fixed order — wrong for half the
clips either way; (c) screen-space values — a clip would need separate front / back versions.
**Why.** Interactions (chests, swords, guards, waving) need both arms working in front of the body,
while idle / walk keep the tucked-arm look. Character terms + `auto` make most clips right with no
authoring, and the same clip works from behind.

## D28 — Reach targets (two-bone IK) for hands that touch the world

**Decision.** Stops can give an arm a target in world units from an anchor (prop handle, prop,
ground, head) with a weight; the renderer solves two-bone IK on the authored pose. Props declare
`handle` and `handleOpen` so hands ride a lid or door as it opens. Props the hands work on can be
drawn `between` the body and the hands.
**Why.** Angles can't make a hand land on a handle for characters of different heights and arm
lengths — and heights now differ by design (D29). IK on top of authored angles keeps the animator's
pose (crouch, lean, elbow direction) and only corrects where the hand ends up.

## D29 — Heights in feet & inches; 1 world unit = 1 metre

**Decision.** `puppet.height = { feet, inches }` (soles → top of head, `rig.crown`) drives
`size.height`, `size.footprint` and `rig.pixelsPerUnit`, with 0.3048 units per foot.
**Alternatives.** (a) Keep authoring `size.height` in units — nobody thinks in units; (b) a
"chibi" scale where 2.2 units ≈ 5′ 10″ — would match the old master sizes but not the props, which
are already in metres (a 2.08 m door panel was shorter than a 2.2-unit hero).
**Consequence.** Master puppets keep their old sizes (Mortimer reads as 7′ 11.5″) until replaced by
puppets with a height; new puppets stand at true size. The lineup in *Height & lineup* shows both.
**Confirmed** by the project owner: real metres, not a chibi scale. New imports start at 5′ 8″
(`DEFAULT_STATURE`, set when the import session is created) so no new puppet is ever unsized.

## D31 — Mortimer is rebuilt as a replacement, not edited

**Decision.** `pg_mortimer` (playground, `replaces: "mortimer"`, 5′ 9″) is a re-cut of the original
sheet; the master stays untouched. The recipe (`Imported/pg_mortimer/import.json`) records the fixes:
a neck seam that follows the jaw (the old straight cut left the chin on the torso), an elbow seam at
the real elbow, the right forearm + bracer painted out of the torso (the art draws it over the
body — the master cut had no forearm, so the bent arm showed a floating fist), the left hand painted
onto the forearm, the right forearm drawn in front of the torso (as in the art), a feature face, and
the loose cape flap under the left hand erased (it floated away whenever the torso leaned — the cape
above it is hidden behind the arm, so a single image has nothing to connect it with).
**Why.** D8: tools never write master data; the replacement is used wherever the game asks for
`mortimer`, and promoting it to master is a manual step once approved.


## D30 — Overlapping action as a clip setting

**Decision.** `clip.overlap` staggers the start of distal channels (elbow, wrist, head, knee, ankle,
item) within each move; every channel still lands on the stop.
**Why.** It is the cheapest step from "tweened" to "hand-animated" (successive breaking of joints)
and never moves stops, holds or markers — the game's sync points stay exact.

## Known limitations / next steps

* Combat arena and stage studio draw rigs without outfits or feature faces (they only show master,
  `single_image` puppets today). Port `composeViewNodes` + `layoutFeatureFace` when they show
  playground / layered puppets.
* Soft joints bend around joints only (no cloth simulation, no squash inside a part); zone splits are
  lines, a hairline, a wrap test and user strokes — not ink-line aware.
* The clip editor poses by rotating joints (FK handles); two-bone IK (`solveTwoBone`) exists in the
  engine for "reach a target" handles.
* Limb depth (D27) switches whole draw groups; an arm crossing in front of the *face* needs `face`
  set by the animator (auto never picks it). Reach targets bend arms only — crouch / lean for very low
  or far targets is still authored.
* Single-image puppets (like the rebuilt Mortimer) only have what the picture shows: parts hidden
  behind other parts are guessed by fills, so deep crouches and leans show some rough edges (coat
  hems, the back of the cape). Layered sheets don't have this problem.
* AI calls are not exercised by automated tests (no key in CI); request building and response
  parsing are.
