import type {
  GarmentDefinition,
  GarmentPieceData,
  LayerSlot,
  PuppetDefinition,
  PuppetRigNodeData,
  PuppetRigViewData,
} from '../../../shared/src/schemas.ts';
import { applyStature } from '../../puppet-maker/src/engine/stature.ts';
import { type RgbaImage, createImage, pointInPolygon, resizeImage } from '../../puppet-maker/src/spriteImport/raster.ts';
import {
  type AnalyzedSheet,
  type BodySocketPartId,
  cutBody5Parts,
  cutGearBySockets,
  extractIsland,
} from './cut.ts';
import {
  type GearSlot,
  type HairZoneStroke,
  type HeroIslandSlot,
  type PartTransform,
  type Puppet2Project,
  type ViewName,
  defaultLimbLayering,
} from './model.ts';

/** Resizes an RGBA image by `s` (clamped >= 1x1). */
function scaleImg(img: RgbaImage, s: number): RgbaImage {
  if (Math.abs(s - 1) < 0.002) return img;
  return resizeImage(img, Math.max(1, Math.round(img.width * s)), Math.max(1, Math.round(img.height * s)));
}

/**
 * Smoothly trims the top `frac` (0..0.28) of a bald head sprite into a compact,
 * gently rounded crown cap so swappable hairstyles cover the head cleanly without
 * the top of the bald cranium poking through. Preserves chin/jawline & ears 100%.
 */
export function trimHeadCrown(img: RgbaImage, frac = 0.1): RgbaImage {
  const f = Math.max(0, Math.min(0.28, Number.isFinite(frac) ? frac : 0));
  if (f < 0.005) return img;
  const { width: w, height: h } = img;
  const out = createImage(w, h);
  out.data.set(img.data);

  // Measure actual opaque vertical bounds so trimming is relative to the skull itself
  let y0 = h;
  let y1 = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (img.data[(y * w + x) * 4 + 3]! >= 16) {
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  if (y1 <= y0) return out;
  const skullH = y1 - y0 + 1;
  const trimY = y0 + skullH * f;
  // Gentle curved arch across the crown so the trimmed top stays naturally rounded rather than flat-chopped
  const archDrop = skullH * Math.min(0.08, f * 0.55);
  const cx = w * 0.5;
  const rx = Math.max(1, w * 0.48);

  for (let y = 0; y < h; y++) {
    if (y > trimY + archDrop + 2) break;
    for (let x = 0; x < w; x++) {
      const dx = (x - cx) / rx;
      const curveY = trimY + archDrop * Math.min(1, dx * dx);
      if (y < curveY) {
        out.data[(y * w + x) * 4 + 3] = 0;
      }
    }
  }
  return out;
}

/** Splits a sprite into `behind` (behind whole body) and `body` (over body/head) using user brush/lasso strokes. */
export function splitSpriteByStrokes(
  spriteImg: RgbaImage,
  t: PartTransform,
  strokes: HairZoneStroke[] | undefined
): { front: RgbaImage; behind: RgbaImage | null } {
  if (!strokes?.length) return { front: spriteImg, behind: null };
  const { width: w, height: h } = spriteImg;
  const front = createImage(w, h);
  const behind = createImage(w, h);
  const pw = w * t.scale;
  const ph = h * t.scale;
  const px = t.pivotX * pw;
  const py = (1 - t.pivotY) * ph;
  let hasBehind = false;

  const hitBrush = (st: HairZoneStroke, bx: number, by: number): boolean => {
    const r = Math.max(1, st.radius ?? 16);
    const r2 = r * r;
    const pts = st.points;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i]!;
      const b = pts[i + 1] ?? a;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const l2 = dx * dx + dy * dy;
      const u = l2 > 0 ? Math.max(0, Math.min(1, ((bx - a.x) * dx + (by - a.y) * dy) / l2)) : 0;
      const qx = a.x + dx * u - bx;
      const qy = a.y + dy * u - by;
      if (qx * qx + qy * qy <= r2) return true;
    }
    return false;
  };

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if (spriteImg.data[i + 3]! < 16) continue;
      // Convert sprite-local pixel to body-local coordinates (matching Sub-mode B stroke coords)
      const bx = t.x - px + x * t.scale;
      const by = t.y - py + y * t.scale;
      let band: 'behind' | 'body' = t.band === 'behind' ? 'behind' : 'body';
      for (const st of strokes) {
        const hit = st.kind === 'lasso' ? st.points.length >= 3 && pointInPolygon({ x: bx, y: by }, st.points) : hitBrush(st, bx, by);
        if (hit) band = st.band;
      }
      const dst = band === 'behind' ? behind : front;
      if (band === 'behind') hasBehind = true;
      dst.data[i] = spriteImg.data[i]!;
      dst.data[i + 1] = spriteImg.data[i + 1]!;
      dst.data[i + 2] = spriteImg.data[i + 2]!;
      dst.data[i + 3] = spriteImg.data[i + 3]!;
    }
  }
  return { front, behind: hasBehind ? behind : null };
}

export interface ExportedSprite {
  name: string;
  image: RgbaImage;
}

export interface HeroExportBundle {
  puppet: PuppetDefinition;
  sprites: ExportedSprite[];
  hairGarment: { def: GarmentDefinition; sprites: ExportedSprite[] } | null;
}

export interface GearExportBundle {
  def: GarmentDefinition;
  sprites: ExportedSprite[];
}

function findIslandForSlot(project: Puppet2Project, slot: string): number | null {
  for (const [idStr, s] of Object.entries(project.assignments)) {
    if (s === slot) return Number(idStr);
  }
  return null;
}

/**
 * Builds a clean, game-ready `PuppetDefinition` (`category: 'hero'`, `composition: 'layered'`)
 * with `torso -> neck -> head` hierarchy, un-cut `arm_l/r` & `leg_l/r` with internal soft-joint
 * bend dots, and an optional separate `hair` `GarmentDefinition`.
 */
export function buildHeroExport(project: Puppet2Project, sheet: AnalyzedSheet): HeroExportBundle {
  const sprites: ExportedSprite[] = [];
  const rigViews: Record<string, PuppetRigViewData> = {};
  const hairSprites: ExportedSprite[] = [];
  const hairViews: Partial<Record<ViewName, { pieces: GarmentPieceData[] }>> = {};

  let refRigHeight = 550;

  for (const view of ['front', 'back'] as ViewName[]) {
    const bodyId = findIslandForSlot(project, `body_${view}` as HeroIslandSlot);
    if (bodyId == null) continue;
    const bodyExt = extractIsland(sheet, bodyId);
    if (!bodyExt) continue;

    const vs = project.views[view];
    const w = bodyExt.image.width;
    const h = bodyExt.image.height;
    const scale = 550 / Math.max(1, h);
    if (view === 'front') refRigHeight = Math.round(h * scale);

    const cut = cutBody5Parts(bodyExt.image, vs.cuts, 4);
    const groundY = h;
    const originX = w / 2;

    const toRig = (pt: { x: number; y: number }): [number, number] => [
      Math.round((pt.x - originX) * scale * 10) / 10,
      Math.round((groundY - pt.y) * scale * 10) / 10,
    ];

    const nodes: PuppetRigNodeData[] = [];
    const ll = { ...defaultLimbLayering(view), ...(vs.limbLayer || {}) };
    const orders: Record<BodySocketPartId, number> = {
      leg_l: ll.leg_l === 'front' ? 4.1 : 1.2,
      leg_r: ll.leg_r === 'front' ? 4.15 : 1.25,
      arm_l: ll.arm_l === 'front' ? 4.6 : 2.2,
      arm_r: ll.arm_r === 'front' ? 4.65 : 2.25,
      torso: 4,
    };

    const torsoRigPos = toRig(cut.torso.pivot);
    // Hard skeleton root (`body`): torso, leg_l, and leg_r all ride on `body` so gait bob,
    // foot planting (`bodyDy`), and body lean never detach torso from hips/legs.
    nodes.push({ id: 'body', role: 'body', parent: '', x: torsoRigPos[0], y: torsoRigPos[1] });

    for (const id of ['leg_l', 'leg_r', 'arm_l', 'arm_r', 'torso'] as BodySocketPartId[]) {
      const piece = cut[id];
      const spriteName = `${view}_${id}`;
      const scaledSprite = scaleImg(piece.sprite, scale);
      sprites.push({ name: spriteName, image: scaledSprite });

      const px = (piece.pivot.x - piece.origin.x) / Math.max(1, piece.sprite.width);
      const py = 1 - (piece.pivot.y - piece.origin.y) / Math.max(1, piece.sprite.height);
      const rigPos = toRig(piece.pivot);
      const parent = id === 'arm_l' || id === 'arm_r' ? 'torso' : 'body';

      const isArm = id === 'arm_l' || id === 'arm_r';
      const isLeg = id === 'leg_l' || id === 'leg_r';
      const side = id.endsWith('_l') ? 'l' : 'r';

      // Internal bend dots for un-cut limbs (converted to scaled sprite-local rig px)
      let joints: Array<{ id: string; role: string; x: number; y: number }> | undefined;
      let length: number | undefined;
      let axis: number | undefined;
      if (isArm) {
        const eb = side === 'l' ? vs.bends.elbow_l : vs.bends.elbow_r;
        const wr = side === 'l' ? vs.bends.wrist_l : vs.bends.wrist_r;
        joints = [
          { id: `elbow_${side}`, role: `forearm_${side}`, x: Math.round((eb.x - piece.origin.x) * scale), y: Math.round((eb.y - piece.origin.y) * scale) },
          { id: `wrist_${side}`, role: `wrist_${side}`, x: Math.round((wr.x - piece.origin.x) * scale), y: Math.round((wr.y - piece.origin.y) * scale) },
        ];
        const dx = wr.x - piece.pivot.x;
        const dy = wr.y - piece.pivot.y;
        length = Math.round(Math.hypot(dx, dy) * scale * 10) / 10;
        axis = Math.round(((Math.atan2(-dy, dx) * 180) / Math.PI) * 100) / 100;
      } else if (isLeg) {
        const kn = side === 'l' ? vs.bends.knee_l : vs.bends.knee_r;
        const an = side === 'l' ? vs.bends.ankle_l : vs.bends.ankle_r;
        joints = [
          { id: `knee_${side}`, role: `shin_${side}`, x: Math.round((kn.x - piece.origin.x) * scale), y: Math.round((kn.y - piece.origin.y) * scale) },
          { id: `ankle_${side}`, role: `foot_${side}`, x: Math.round((an.x - piece.origin.x) * scale), y: Math.round((an.y - piece.origin.y) * scale) },
        ];
        const dx = an.x - piece.pivot.x;
        const dy = an.y - piece.pivot.y;
        length = Math.round(Math.hypot(dx, dy) * scale * 10) / 10;
        axis = Math.round(((Math.atan2(-dy, dx) * 180) / Math.PI) * 100) / 100;
      } else {
        axis = 90;
        length = Math.round(scaledSprite.height * 0.75 * 10) / 10;
      }

      nodes.push({
        id,
        role: id,
        kind: isArm ? 'arm' : isLeg ? 'leg' : 'torso',
        ...(isArm || isLeg ? { side } : {}),
        sprite: spriteName,
        parent,
        x: rigPos[0],
        y: rigPos[1],
        pivotX: Math.round(px * 1000) / 1000,
        pivotY: Math.round(py * 1000) / 1000,
        order: orders[id],
        motion:
          id === 'torso'
            ? { type: 'body' }
            : { type: 'limb', chain: isArm ? 'arm' : 'leg', side, segment: 0, gain: 1, mirror: false },
        ...(length !== undefined ? { length, axis } : {}),
        bendStart: 8,
        bend: isArm || isLeg ? 0.25 : 0,
        ...(joints ? { joints, jointOverlap: Math.max(16, Math.round(22 * scale)) } : {}),
        width: Math.round(scaledSprite.width * 0.6),
      });
    }

    // Separate Neck (parented to torso)
    let neckRigPos = torsoRigPos;
    const neckId = findIslandForSlot(project, `neck_${view}` as HeroIslandSlot);
    let hasNeck = false;
    if (neckId != null) {
      const neckExt = extractIsland(sheet, neckId);
      if (neckExt) {
        hasNeck = true;
        const t: PartTransform = vs.parts.neck;
        const spriteName = `${view}_neck`;
        const scaledNeck = scaleImg(neckExt.image, scale * t.scale);
        sprites.push({ name: spriteName, image: scaledNeck });
        neckRigPos = toRig({ x: t.x, y: t.y });
        nodes.push({
          id: 'neck',
          sprite: spriteName,
          parent: 'torso',
          x: neckRigPos[0],
          y: neckRigPos[1],
          pivotX: t.pivotX,
          pivotY: t.pivotY,
          order: 4.2,
          motion: { type: 'rigid' },
          width: scaledNeck.width,
        });
      }
    }

    // Separate Head (parented to neck when present, else torso)
    const headId = findIslandForSlot(project, `head_${view}` as HeroIslandSlot);
    if (headId != null) {
      const headExt = extractIsland(sheet, headId);
      if (headExt) {
        const t: PartTransform = vs.parts.head;
        const spriteName = `${view}_head`;
        const crownTrim = typeof vs.headCrownTrim === 'number' ? vs.headCrownTrim : 0.1;
        const trimmedHead = trimHeadCrown(headExt.image, crownTrim);
        const scaledHead = scaleImg(trimmedHead, scale * t.scale);
        sprites.push({ name: spriteName, image: scaledHead });
        const headRigPos = toRig({ x: t.x, y: t.y });
        nodes.push({
          id: 'head',
          role: 'head',
          kind: 'head',
          sprite: spriteName,
          parent: hasNeck ? 'neck' : 'torso',
          x: headRigPos[0],
          y: headRigPos[1],
          pivotX: t.pivotX,
          pivotY: t.pivotY,
          order: 5,
          axis: 90,
          length: Math.round(scaledHead.height * 0.8 * 10) / 10,
          motion: { type: 'head' },
          width: scaledHead.width,
        });
      }
    }

    // Separate Hair (exported as a replaceable GarmentDefinition, with optional painted behind-body split)
    const hairId = findIslandForSlot(project, `hair_${view}` as HeroIslandSlot);
    if (hairId != null) {
      const hairExt = extractIsland(sheet, hairId);
      if (hairExt) {
        const t: PartTransform = vs.parts.hair;
        const headRigPos = toRig({ x: vs.parts.head.x, y: vs.parts.head.y });
        const hairRigPos = toRig({ x: t.x, y: t.y });
        const at: [number, number] = [
          Math.round((hairRigPos[0] - headRigPos[0]) * 10) / 10,
          Math.round((hairRigPos[1] - headRigPos[1]) * 10) / 10,
        ];
        const split = splitSpriteByStrokes(hairExt.image, t, vs.hairStrokes);
        const behindBias = (vs.behindLayerOrder ?? 'hair_behind_cloak') === 'hair_over_cloak' ? 10 : -10;
        const pieces: GarmentPieceData[] = [];
        const frontName = `${view}_hair`;
        hairSprites.push({ name: frontName, image: scaleImg(split.front, scale * t.scale) });
        const frontBand = split.behind ? 'body' : view === 'back' ? 'body' : t.band === 'behind' ? 'behind' : 'body';
        pieces.push({
          bone: 'head',
          sprite: frontName,
          pivotX: t.pivotX,
          pivotY: t.pivotY,
          band: frontBand,
          ...(frontBand === 'behind' ? { orderBias: behindBias } : {}),
          at,
        });
        if (split.behind) {
          const behindName = `${view}_hair_behind`;
          hairSprites.push({ name: behindName, image: scaleImg(split.behind, scale * t.scale) });
          pieces.push({
            bone: 'head',
            sprite: behindName,
            pivotX: t.pivotX,
            pivotY: t.pivotY,
            band: 'behind',
            orderBias: behindBias,
            at,
          });
        }
        hairViews[view] = { pieces };
      }
    }

    rigViews[view] = { nodes };
  }

  const hairId = `${project.id}_hair`;
  const hairGarment: HeroExportBundle['hairGarment'] =
    Object.keys(hairViews).length > 0
      ? {
          def: {
            id: hairId,
            origin: 'playground',
            name: `${project.name} Hair`,
            slot: 'hair',
            bodyType: project.bodyType,
            spriteRoot: `Wardrobe/${hairId}`,
            views: hairViews,
          },
          sprites: hairSprites,
        }
      : null;

  const basePuppet: PuppetDefinition = {
    id: project.id,
    origin: 'playground',
    category: 'hero',
    name: project.name,
    composition: 'layered',
    bodyType: project.bodyType,
    spriteRoot: `Imported/${project.id}/rig`,
    height: project.height,
    size: { height: 1.727, footprint: 0.9 },
    outfit: {
      ...project.outfit,
      ...(hairGarment ? { hair: hairGarment.def.id } : {}),
    },
    ...(project.features ? { features: project.features } : {}),
    rig: {
      height: refRigHeight,
      pixelsPerUnit: 318,
      skin: 1,
      motion: { facing: 1 },
      spriteRoot: `Imported/${project.id}/rig`,
      views: rigViews,
    },
  };

  return {
    puppet: applyStature(basePuppet),
    sprites,
    hairGarment,
  };
}

/**
 * Builds a `GarmentDefinition` for a standalone Gear project (`cloak`, `jacket`, `shirt`, `pants`,
 * 4-piece `boots`, 4-piece `gloves`, or `hat`).
 */
export function buildGearExport(project: Puppet2Project, sheet: AnalyzedSheet): GearExportBundle {
  const gearSlot: GearSlot = project.gearSlot ?? 'cloak';
  const layerSlot: Exclude<LayerSlot, 'base'> =
    gearSlot === 'boots' ? 'shoes' : gearSlot === 'cloak' ? 'jacket' : gearSlot;
  const sprites: ExportedSprite[] = [];
  const views: Partial<Record<ViewName, { pieces: GarmentPieceData[] }>> = {};

  if (gearSlot === 'boots' || gearSlot === 'gloves') {
    const boneBase = gearSlot === 'boots' ? 'foot' : 'palm';
    for (const view of ['front', 'back'] as ViewName[]) {
      const pieces: GarmentPieceData[] = [];
      for (const side of ['l', 'r'] as const) {
        const key = `${gearSlot}_${side}${view === 'front' ? 'f' : 'b'}`;
        const islId = findIslandForSlot(project, key);
        if (islId == null) continue;
        const ext = extractIsland(sheet, islId);
        if (!ext) continue;
        const spriteName = `${view}_${boneBase}_${side}`;
        sprites.push({ name: spriteName, image: ext.image });
        const anchor = project.islandAnchors?.[key];
        const pivotX = anchor
          ? Math.max(0, Math.min(1, Math.round((anchor.x / Math.max(1, ext.image.width)) * 1000) / 1000))
          : 0.5;
        const pivotY = anchor
          ? Math.max(0, Math.min(1, Math.round((1 - anchor.y / Math.max(1, ext.image.height)) * 1000) / 1000))
          : gearSlot === 'boots' ? 0.82 : 0.5;
        pieces.push({
          bone: `${boneBase}_${side}`,
          sprite: spriteName,
          pivotX,
          pivotY,
          band: 'body',
        });
      }
      if (pieces.length) views[view] = { pieces };
    }
  } else {
    const replaceLimbs = Boolean(project.replaceBaseLimb);
    for (const view of ['front', 'back'] as ViewName[]) {
      const islId = findIslandForSlot(project, `${gearSlot}_${view}`);
      if (islId == null) continue;
      const ext = extractIsland(sheet, islId);
      if (!ext) continue;
      const cutPieces = cutGearBySockets(ext.image, gearSlot, view, project.views[view].cuts);
      const pieces: GarmentPieceData[] = [];
      for (const p of cutPieces) {
        const spriteName = `${view}_${p.bone}`;
        const px = (p.pivot.x - p.origin.x) / Math.max(1, p.sprite.width);
        const py = 1 - (p.pivot.y - p.origin.y) / Math.max(1, p.sprite.height);
        const isLimb = p.bone === 'leg_l' || p.bone === 'leg_r' || p.bone === 'arm_l' || p.bone === 'arm_r';
        const gStrokes = project.views[view].gearStrokes?.[project.id];
        if (gearSlot === 'cloak' && gStrokes?.length) {
          const split = splitSpriteByStrokes(
            p.sprite,
            { x: p.pivot.x, y: p.pivot.y, scale: 1, rot: 0, pivotX: px, pivotY: py, band: 'body' },
            gStrokes
          );
          sprites.push({ name: spriteName, image: split.front });
          pieces.push({
            bone: p.bone,
            sprite: spriteName,
            pivotX: Math.round(px * 1000) / 1000,
            pivotY: Math.round(py * 1000) / 1000,
            band: 'body',
          });
          if (split.behind) {
            const behindName = `${view}_${p.bone}_behind`;
            sprites.push({ name: behindName, image: split.behind });
            pieces.push({
              bone: p.bone,
              sprite: behindName,
              pivotX: Math.round(px * 1000) / 1000,
              pivotY: Math.round(py * 1000) / 1000,
              band: 'behind',
              motion: { type: 'spring', stiffness: 45, damping: 6, gravity: 0.9, inertia: 0.07, maxAngle: 28, sway: 1.5 },
            });
          }
        } else {
          sprites.push({ name: spriteName, image: p.sprite });
          pieces.push({
            bone: p.bone,
            sprite: spriteName,
            pivotX: Math.round(px * 1000) / 1000,
            pivotY: Math.round(py * 1000) / 1000,
            band: p.band,
            ...(replaceLimbs && isLimb ? { replaces: true } : {}),
            ...(gearSlot === 'cloak' && view === 'back'
              ? { motion: { type: 'spring', stiffness: 45, damping: 6, gravity: 0.9, inertia: 0.07, maxAngle: 28, sway: 1.5 } }
              : {}),
          });
        }
      }
      if (pieces.length) views[view] = { pieces };
    }
  }

  return {
    def: {
      id: project.id,
      origin: 'playground',
      name: project.name,
      slot: layerSlot,
      ...(gearSlot === 'cloak' ? { style: 'cloak' } : {}),
      stiff: gearSlot === 'boots' || gearSlot === 'gloves',
      bodyType: project.bodyType,
      spriteRoot: `Wardrobe/${project.id}`,
      views,
    },
    sprites,
  };
}
