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
*Extended by D42:* brows became a fourth feature, and sets can also be cut from a picture.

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

## D32 — Cuts and rigs are checked; the automatic seam is always one click away

**Decision.** The import pipeline checks every cut (`spriteImport/seamCheck.ts`): limb seams must
cut across their limb, a hand- or AI-placed seam far (> 5 % of the body height, or turned > 40°)
from where the automatic cut puts the same joint is flagged, left / right parts of the same kind
must be about the same size, an upper arm must not take half the torso. The rig is checked too
(`engine/rigCheck.ts`): bones of one limb pointing > 75° apart at rest, missing widths, a torso pivot
below the hips, hands without grips. Hand-placed seams are always compared with the automatic ones
(shown as green dashes); every finding offers *Use automatic*. AI seams get `extendStart` /
`extendEnd` / `snapEnds` and are checked right after they are applied, with the automatic seams
offered for the flagged joints.
**Why.** Girl start was saved with seams that cut through the chest and the back (the right
"forearm" held the whole arm, the back view's left "upper arm" held the upper back): the tools
printed a note but let a worse cut silently replace a good automatic one. Rules that any engine or
agent can re-run are cheaper than noticing torn puppets in animation.

## D33 — Placement tools: pairs, snapping as a proposal, "skin showing"

**Decision.** Pairs (boots, gloves) are fitted one drawing at a time (Shift = both); arrow keys and
number fields move precisely; *Snap to body* keeps the size and moves a drawing onto its slot's
anchor (sole on the ground under its foot, fist over its hand, hood around the neck …); *Copy size*
carries a garment's size to the other view. Snapping and copying are server-side **proposals** the
studio applies as ordinary settings patches. A placement check reports body parts a garment should
hide but doesn't (bare toes, a hand sticking out of a glove) and zones set to *In front of all*.
Long hair can hang behind the shoulders (`drape`), the chin line is adjustable, and a cloak's
default hood line follows the placed drawing.
**Why.** The old controls moved both boots together in 2 px steps on a flat sheet: placing Girl
start's boots left bare toes and couldn't fix one side. Proposals (not server writes) keep undo and
the studio's caches consistent. The shirt had been set to *In front of all* to get it over the hair
— that zone also covers every arm crossing the chest; `drape: "behind"` solves the real problem.

## D34 — Held items are angled from the hand (`itemFrame: "hand"`)

**Decision.** Grip nodes carry the rest hand axis (`grip.axis`); a clip's `item` angle is measured
from it like one more joint (0 = continuing the hand, 90 = a sword in a fist, + = forward). Items
declare their main axis (`held.axis`) and an optional extra angle. The shipped clips were migrated
once (`scripts/migrate-clip-items.ts`, `item′ = 180 − item`, exact for hands hanging straight down)
and carry `itemFrame: "hand"`; clips without it keep the legacy rule. `sword_idle`'s breathing stop
(which flipped the blade by 74°) was fixed in the same pass.
**Alternatives.** Keep angles relative to the sprite's upright (the legacy rule) and tune per rig;
a per-puppet item offset.
**Why.** The legacy angle depended on how each rig's hand hangs at rest, so the same clip held a
sword differently on an A-posed body. Measuring from the hand is what an animator means by "the
blade is at a right angle to the fist" on every rig, and it is what an engine can reproduce from the
rig alone. Rigs cut before grips had an axis fall back to the hand bone, or to the forearm when the
hand bone points back up the arm (hands measured to their underlap).

## D35 — Fingers close over the handle with an overlay cut from the hand

**Decision.** No fist art: the importer cuts a finger overlay from each hand (and each glove on it)
— the hand beyond a line a little before the grip point, or a lassoed region — drawn only when that
hand holds an item in the `grip` layer, right after the item. Items also choose `over` (a shield
face over the hand) or `under` (seen from behind, the arm in front of the straps) per view. A `hands`
channel (`grip` / `open`) lets a clip show an item on the open palm. One item per hand
(`clip.hand`, `requires.offhand`, `offItem`).
**Alternatives.** Fist sprites per hand (new art, or AI), drawing the item over the whole hand.
**Why.** The cut-out trick reads as a closed hand in every shipped pose, needs no extra drawings
(layered sheets and single images alike), and gloves follow automatically. Fist sprites remain
possible later as another hand pose.

## D36 — Leftover generator white is peeled, island references survive it

**Decision.** `background.whiteFringe` (px) peels near-white pixels that touch the outside or a hole
(white halos, a white speck in the face opening of a hair drawing); interior whites stay. Item
sprites made by the image generator had a white die-cut border: `scripts/clean-item-sprites.ts`
peeled it from the bellows, spinner and shield (the sheets keep the originals). Because island ids
follow reading order, a background change can renumber them; the session remaps garment tags, fits
and assignments by matching island bounds.
**Why.** Girl start's hair and head showed white specks, and the items a white outline that looks
like a sticker next to painted characters. The remap was found the hard way: peeling one pixel off
a glove's top edge swapped the glove row's ids and sent both gloves onto the wrong hands.

## D37 — Girl start is the reference for the editing tools

**Decision.** Girl start (`pg_ai_layers_mxc53jt6`, playground, layered) was re-cut with the
automatic seams, 2 px of leftover white removed, the shirt back over its own parts, long hair
hanging behind the arms (`drape: "behind"`), the cloak's hood snapped around the neck and traced
over the shoulders with one zone stroke, and finger overlays on both hands and gloves. Its original
seams and zones are kept as a test fixture (`tests/puppet-maker/fixtures/girl-start-original.json`)
so the checks keep catching them.
**Why.** A real AI-generated layered sheet exercises every tool (cut, zones, pairs, hood, long hair,
gloves, held items) and every clip in both views.

## D38 — The studio renderer runs in Node for review and tests

**Decision.** `scripts/lib/softCanvas.ts` implements the part of Canvas2D the studio renderer uses
(transforms, clip paths, `drawImage`), so `scripts/render-puppet.ts` renders contact sheets of any
puppet × clips / pose checks × views × held items with the real `ui/renderer.js` and `ui/scene.js`
(the Animations step's scene code), and tests can check drawing order (the finger overlay test).
**Why.** Visual regressions (torn sleeves, bare toes, a blade through the floor) were only visible in
a browser; a dependency-free software canvas keeps the zero-dependency rule and works in CI.

## D39 — Clothing layer order per puppet and view

**Decision.** A puppet can reorder its clothing slots per view (`layerOrder`, bottom → top), edited
by dragging rows in *Outfit & layers*. The rank replaces the default slot index in the draw sort, so
it applies within every zone and body part; zones and limb groups still come first.
**Alternatives.** Per-piece `orderBias` on wardrobe garments; a free per-node draw order.
**Why.** Girl start's long hair and her cloak's cape both hang behind the body: which goes over the
other is a property of this outfit on this character (and of the view), not of the garments — the
same cloak on a short-haired puppet doesn't care. A slot order is small, portable to a game engine
and can't break the limb grouping (D19).

## D40 — Limb rules belong to the rig

**Decision.** `rig.views[view].limbDepth` gives each limb a rule (`rig`, `swing`, `front`, `back`) for
that view, edited in *Joints & motion*. Walks use it (the swing angle comes from the gait), clips use
it between their explicit and `auto` depths.
**Why.** Which arm can disappear behind the body and which leg is in front depends on how the
character is drawn (a 3/4 pose, an A-pose), not on the animation: the far arm of Girl start vanished
behind her every stride of the procedural walk, which no clip setting could fix.

## D41 — Cuts can be drawn freehand

**Decision.** Any seam can be redrawn as a curve in one stroke; *Hip line through the crotch* draws
the hip line from hip to hip down through the groin, the lowest point becoming the crotch (hip L /
hip R / the top of *Between legs* in one go). Drawn seams are marked `drawn` and the cut check no
longer compares them with the automatic cut (it still checks that they cut across).
**Why.** Bodies don't split on straight lines: the legs start along the groin's V, the thighs touch
along a curve. Bend points by double-clicking were possible but slow; a stroke is how an artist
would mark it. Girl start's front view now uses a V-shaped hip line — kicks and strides turn the
thigh from the groin instead of from a horizontal cut.

## D42 — Brows are a feature; faces can be cut from the example image

**Decision.** `brows` is a fourth face feature (paired like eyes, drawn after them). Brow sets need
one drawing: for other expressions the brows *move* (`BROW_MOTION`: raise, frown, tilt) unless the
set has its own sprite. Eye sets with brows baked into some expressions carry brow-less copies
(`browless`) used when brows are worn. Eye / brow sets may be **pairs** (`right`: the screen-right
sprite as drawn, with its own aspect and width). The Face step can **cut a feature out of a picture**
(box or lasso → skin key with colour un-mixing → derived expressions → playground face set).
**Alternatives.** Keep brows in the eye art (can't mix styles, can't match a reference); draw a
brow sprite per expression (four times the art for a shape that mostly moves); redraw each face by
hand in code to match an example (slow, never exact).
**Why.** The fastest way to make a puppet look like its concept art is to use the concept art:
Girl start's eyes, brows, nose and pink lips now come from her example image, and her ¾ face keeps
its narrower far eye. Deriving expressions from the lid and lip line keeps a one-picture set
reacting to the expression engine in the drawing's own ink.

## D43 — Worn garments replace the body under them

**Decision.** Pants, shoes, shirts, jackets and gloves stand in for the body parts they cover: when
cut, a garment grows over the hidden extensions of the parts it covers (extruding its own pixels)
and over thin slivers of body along its edge; a part it covers (≥ 95 % of the visible art, nothing
bare at a child's joint) is marked `replaces` and is not drawn while the garment is worn.
**Alternatives.** Keep drawing the body under everything (today's look at rest, but the bare suit
peeks through every gap a bend opens); mask the body by the garment at draw time (per-frame
compositing in every renderer, and it still leaves the hidden extensions bare); bake one sprite per
outfit (combinatorial).
**Why.** The artifacts came from the body's *hidden* art: Girl start's thigh underlap and a bump of
her bodysuit showed between her legs on every wide stance. Doing it once at cut time keeps renderers
simple (one flag to skip a node) and works for any outfit combination; the joint guard keeps necks,
shoulders and knees that really show.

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
* Puppets saved before D34 / D35 (the example heroes, Mortimer) have no `grip.axis` and no finger
  overlays until they are re-opened and saved: items then use the hand / forearm bone's axis and are
  drawn over the whole hand.
* One item per hand; a two-handed grip on one item (a bellows pumped with both hands, a greatsword)
  is not modelled — the second hand can follow with a reach target.
* Deep hip flexion (crouches beyond ~50°) can still show a small flap of trousers at the hip.
* Features cut from a picture derive their expressions by geometry (lid traced, lips split along the
  lip line): very stylised eyes (no distinct upper lid) or open-mouthed drawings derive poorly — box a
  neutral face, or add hand-made variants. Blush and other skin shading is not a feature yet.
