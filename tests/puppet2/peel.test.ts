import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createImage, encodePng } from '../../packages/puppet-maker/src/spriteImport/raster.ts';
import {
  PEEL_ORDER,
  applyDetectedLayers,
  buildIsolateGarmentPrompt,
  buildPeelBodyPrompt,
  createDefaultPeelPipeline,
  mapBuildToBodyType,
  pickContrastingChroma,
  resetDownstreamPasses,
  totalHeightInches,
} from '../../packages/puppet2/src/peel.ts';
import {
  REF_HERO_RIG_HEIGHT,
  SLOT_RIG_HEIGHT_RATIO,
  applyGearTransformToDraft,
  buildDraftGarmentFromIsolated,
  chromaKeyAndDespill,
  compositeHairOntoHeroSheet,
  computeForegroundBounds,
  extractHalfUnionSprites,
  measureAndAnchorAlign,
} from '../../packages/puppet2/src/peelImage.ts';
import { buildGearExport, trimHeadCrown } from '../../packages/puppet2/src/exportRig.ts';
import { analyzeSheet } from '../../packages/puppet2/src/cut.ts';
import { createDefaultProject, defaultViewState } from '../../packages/puppet2/src/model.ts';
import { composeViewNodes } from '../../packages/puppet-maker/src/engine/layers.ts';
import { deformInternalLimbTransform } from '../../packages/puppet-maker/src/engine/skin.ts';

function fillRect(
  img: ReturnType<typeof createImage>,
  x0: number,
  y0: number,
  w: number,
  h: number,
  rgba: [number, number, number, number]
) {
  for (let y = y0; y < y0 + h; y++) {
    for (let x = x0; x < x0 + w; x++) {
      if (x < 0 || x >= img.width || y < 0 || y >= img.height) continue;
      const o = (y * img.width + x) * 4;
      img.data[o] = rgba[0];
      img.data[o + 1] = rgba[1];
      img.data[o + 2] = rgba[2];
      img.data[o + 3] = rgba[3];
    }
  }
}

describe('Layered Peel Studio', () => {
it('PEEL_ORDER places Hair early right after Hat and before Cloak/Jacket', () => {
  assert.deepEqual(PEEL_ORDER, [
    'hat',
    'hair',
    'cloak',
    'jacket',
    'gloves',
    'boots',
    'shirt',
    'pants',
    'hero_parts',
  ]);
});

it('pickContrastingChroma avoids garment colors (pink cloak -> green, green -> magenta)', () => {
  assert.equal(pickContrastingChroma('pink hooded cloak', ['pink']).hex, '#00FF00');
  assert.equal(pickContrastingChroma('forest green tunic', ['green']).hex, '#FF00FF');
  assert.equal(pickContrastingChroma('pink and emerald sash', ['pink', 'green']).hex, '#00FFFF');
  assert.equal(pickContrastingChroma('brown leather boots', ['brown']).hex, '#FF00FF');
});

it('mapBuildToBodyType and totalHeightInches map stature cleanly', () => {
  assert.equal(mapBuildToBodyType('petite'), 'slim');
  assert.equal(mapBuildToBodyType('slim'), 'slim');
  assert.equal(mapBuildToBodyType('standard'), 'standard');
  assert.equal(mapBuildToBodyType('athletic'), 'standard');
  assert.equal(mapBuildToBodyType('curvy'), 'curvy');
  assert.equal(mapBuildToBodyType('stout'), 'stout');
  assert.equal(totalHeightInches(5, 4), 64);
});

it('prompts enforce moderation-safe bodysuit swaps, no-skin isolation, and 2x2 boot order', () => {
  const pipe = createDefaultPeelPipeline('pg_elf', { build: 'petite', heightFeet: 5, heightInches: 4 });
  const detected = applyDetectedLayers(pipe, 'pg_elf', {
    layers: {
      hat: { present: false },
      hair: { present: true, description: 'long blonde hair', suggestedName: 'Long Blonde Hair', dominantColors: ['blonde'] },
      cloak: { present: true, description: 'pink hooded cloak', suggestedName: 'Pink Hooded Cloak', dominantColors: ['pink'] },
      boots: { present: true, description: 'brown cuffed boots', suggestedName: 'Brown Cuffed Boots', dominantColors: ['brown'] },
      shirt: { present: true, description: 'blue crop top', suggestedName: 'Blue Crop Top', dominantColors: ['blue'] },
      pants: { present: true, description: 'brown fitted pants', suggestedName: 'Brown Fitted Pants', dominantColors: ['brown'] },
    },
  });

  const cloak = detected.passes.find((p) => p.id === 'cloak')!;
  assert.equal(cloak.chromaHex, '#00FF00');
  const cloakIso = buildIsolateGarmentPrompt(cloak);
  assert.match(cloakIso, /CHROMA GREEN \(#00FF00\)/);
  assert.match(cloakIso, /ZERO skin/);
  assert.match(cloakIso, /HOLLOW/);
  assert.match(cloakIso, /NEVER raise, stand up, inflate, or conjure a hood/);

  const boots = detected.passes.find((p) => p.id === 'boots')!;
  const bootsIso = buildIsolateGarmentPrompt(boots);
  assert.match(bootsIso, /Top-Left = Left Boot \(Front/);
  assert.match(bootsIso, /Top-Right = Right Boot \(Front/);
  assert.match(bootsIso, /Bottom-Left = Left Boot \(Back/);
  assert.match(bootsIso, /Bottom-Right = Right Boot \(Back/);

  const shirt = detected.passes.find((p) => p.id === 'shirt')!;
  const shirtPeel = buildPeelBodyPrompt(shirt);
  assert.match(shirtPeel, /DIRECTLY REPLACE/);
  assert.match(shirtPeel, /#808080/);
  assert.match(shirtPeel, /athletic bodysuit/);

  const pants = detected.passes.find((p) => p.id === 'pants')!;
  const pantsPeel = buildPeelBodyPrompt(pants);
  assert.match(pantsPeel, /DIRECTLY REPLACE/);
  assert.match(pantsPeel, /#808080/);
});

it('chromaKeyAndDespill strips contrasting green chroma and hollow openings cleanly', () => {
  const img = createImage(64, 64);
  fillRect(img, 0, 0, 64, 64, [0, 255, 0, 255]); // chroma green bg
  fillRect(img, 14, 14, 36, 36, [220, 110, 150, 255]); // pink cloak body
  fillRect(img, 24, 24, 16, 16, [0, 255, 0, 255]); // hollow collar opening
  const { image } = chromaKeyAndDespill(encodePng(img), '#00FF00', 58, 2);

  // Corner background transparent
  assert.equal(image.data[3], 0);
  // Hollow collar opening transparent
  assert.equal(image.data[(32 * 64 + 32) * 4 + 3], 0);
  // Cloak interior opaque
  assert.equal(image.data[(18 * 64 + 18) * 4 + 3], 255);
});

it('measureAndAnchorAlign auto-aligns minor drift and pauses on >12% severe drift', () => {
  const master = createImage(200, 200);
  fillRect(master, 0, 0, 200, 200, [255, 255, 255, 255]);
  fillRect(master, 60, 40, 80, 120, [50, 60, 70, 255]); // master box: y=40..159 (h=120)
  const masterPng = encodePng(master);

  // Minor drift (~4% taller and shifted 6px) -> auto-aligned
  const minor = createImage(200, 200);
  fillRect(minor, 0, 0, 200, 200, [255, 255, 255, 255]);
  fillRect(minor, 66, 35, 80, 125, [50, 60, 70, 255]);
  const resMinor = measureAndAnchorAlign(encodePng(minor), masterPng, 0.12);
  assert.equal(resMinor.exceededThreshold, false);
  assert.equal(resMinor.aligned, true);
  assert.ok(resMinor.driftPct > 0.02 && resMinor.driftPct <= 0.12);

  // Severe drift (30% height jump) -> paused_drift
  const severe = createImage(200, 200);
  fillRect(severe, 0, 0, 200, 200, [255, 255, 255, 255]);
  fillRect(severe, 40, 10, 120, 170, [50, 60, 70, 255]);
  const resSevere = measureAndAnchorAlign(encodePng(severe), masterPng, 0.12);
  assert.equal(resSevere.exceededThreshold, true);
  assert.ok(resSevere.driftPct > 0.12);
});

it('buildDraftGarmentFromIsolated stages 2x2 boots with bodyType & sourceHeightInches', () => {
  const sheet = createImage(160, 160);
  fillRect(sheet, 0, 0, 160, 160, [255, 0, 255, 255]); // magenta chroma
  fillRect(sheet, 20, 20, 40, 45, [110, 70, 40, 255]); // LF
  fillRect(sheet, 100, 20, 40, 45, [110, 70, 40, 255]); // RF
  fillRect(sheet, 20, 95, 40, 45, [110, 70, 40, 255]); // LB
  fillRect(sheet, 100, 95, 40, 45, [110, 70, 40, 255]); // RB

  const built = buildDraftGarmentFromIsolated(encodePng(sheet), {
    gearId: 'pg_elf_boots',
    gearName: 'Brown Cuffed Boots',
    slot: 'boots',
    chromaHex: '#FF00FF',
    bodyType: 'slim',
    sourceHeightInches: 64,
    spriteRootPrefix: '__p2_draft__/pg_elf',
  });

  assert.equal(built.def.id, 'pg_elf_boots');
  assert.equal(built.def.slot, 'shoes');
  assert.equal(built.def.bodyType, 'slim');
  assert.equal(built.def.sourceHeightInches, 64);
  assert.equal(built.sprites.length, 4);
  assert.equal(built.def.views.front?.pieces.length, 2);
  assert.equal(built.def.views.back?.pieces.length, 2);
  assert.ok(built.sprites[0]!.image.width >= 35 && built.sprites[0]!.image.height >= 40);
});

it('resetDownstreamPasses resets target and downstream enabled passes without touching upstream', () => {
  const pipe = createDefaultPeelPipeline('pg_elf');
  for (const p of pipe.passes) p.status = p.enabled ? 'done' : 'skipped';
  const next = resetDownstreamPasses(pipe, 'cloak');
  assert.equal(next.passes.find((p) => p.id === 'hair')!.status, 'done');
  assert.equal(next.passes.find((p) => p.id === 'cloak')!.status, 'pending');
  assert.equal(next.passes.find((p) => p.id === 'jacket')!.status, 'pending');
  assert.equal(next.passes.find((p) => p.id === 'hero_parts')!.status, 'pending');
});

it('compositeHairOntoHeroSheet attaches early-peeled hair_front and hair_back onto Hero sheet', () => {
  const hero = createImage(200, 140);
  fillRect(hero, 0, 0, 200, 140, [255, 255, 255, 255]);
  fillRect(hero, 20, 20, 60, 100, [128, 128, 128, 255]); // body_front

  const hair = createImage(200, 140);
  fillRect(hair, 25, 20, 50, 70, [245, 210, 80, 255]); // hair_front (left)
  fillRect(hair, 120, 20, 50, 70, [245, 210, 80, 255]); // hair_back (right)

  const comp = compositeHairOntoHeroSheet(encodePng(hero), encodePng(hair));
  assert.ok(comp.hairFrontBounds);
  assert.ok(comp.hairBackBounds);
  assert.ok(comp.hairFrontBounds!.x < comp.hairBackBounds!.x);

  const analyzed = analyzeSheet(comp.png, 2);
  // Expect 3 distinct islands: body + hair_front + hair_back
  assert.equal(analyzed.islands.length, 3);
});

it('extractHalfUnionSprites preserves detached side hair wisps instead of dropping them', () => {
  const sheet = createImage(200, 120);
  // Left half: main hair + small detached side lock
  fillRect(sheet, 20, 15, 45, 70, [245, 210, 80, 255]);
  fillRect(sheet, 72, 30, 12, 40, [245, 210, 80, 255]);
  // Right half: solid back hair
  fillRect(sheet, 120, 15, 60, 80, [245, 210, 80, 255]);

  const analyzed = analyzeSheet(encodePng(sheet), { mode: 'alpha', tolerance: 24, whiteFringe: 0 });
  assert.equal(analyzed.islands.length, 3);
  const halves = extractHalfUnionSprites(analyzed);
  assert.ok(halves.left && halves.right);
  // Left union spans from x=20 to x=83 (width 64) — detached side lock is preserved!
  assert.ok(halves.left!.width >= 60);
  assert.equal(halves.right!.width, 60);
});

it('trimHeadCrown smoothly trims top cranium while preserving chin/jawline', () => {
  const head = createImage(100, 100);
  fillRect(head, 20, 10, 60, 80, [240, 200, 175, 255]); // y=10..89
  const trimmed = trimHeadCrown(head, 0.12);
  // Very top crown (y=12, center x=50) should be trimmed transparent
  assert.equal(trimmed.data[(12 * 100 + 50) * 4 + 3], 0);
  // Chin / lower face (y=85, center x=50) remains 100% opaque
  assert.equal(trimmed.data[(85 * 100 + 50) * 4 + 3], 255);
});

it('buildDraftGarmentFromIsolated scales raw AI gear down to 550px Hero rig proportions', () => {
  const big = createImage(800, 800);
  fillRect(big, 0, 0, 800, 800, [255, 0, 255, 255]);
  // Giant 320px-tall boots in 2x2 grid
  fillRect(big, 60, 40, 220, 320, [110, 70, 40, 255]);
  fillRect(big, 480, 40, 220, 320, [110, 70, 40, 255]);
  fillRect(big, 60, 430, 220, 320, [110, 70, 40, 255]);
  fillRect(big, 480, 430, 220, 320, [110, 70, 40, 255]);

  const built = buildDraftGarmentFromIsolated(encodePng(big), {
    gearId: 'pg_big_boots',
    gearName: 'Big Boots',
    slot: 'boots',
    chromaHex: '#FF00FF',
    bodyType: 'standard',
    sourceHeightInches: 68,
    spriteRootPrefix: '__p2_draft__/pg_elf',
  });
  const expectedH = Math.round(REF_HERO_RIG_HEIGHT * SLOT_RIG_HEIGHT_RATIO.boots);
  assert.ok(Math.abs(built.sprites[0]!.image.height - expectedH) <= 3);
});

it('applyGearTransformToDraft applies scale, x/y offset, and behind band cleanly', () => {
  const sheet = createImage(160, 160);
  fillRect(sheet, 0, 0, 160, 160, [0, 255, 0, 255]);
  fillRect(sheet, 15, 20, 50, 100, [220, 110, 150, 255]); // front
  fillRect(sheet, 95, 20, 50, 100, [220, 110, 150, 255]); // back
  const built = buildDraftGarmentFromIsolated(encodePng(sheet), {
    gearId: 'pg_elf_cloak',
    gearName: 'Pink Cloak',
    slot: 'cloak',
    chromaHex: '#00FF00',
    bodyType: 'slim',
    sourceHeightInches: 64,
    spriteRootPrefix: '__p2_draft__/pg_elf',
  });
  const baseH = built.sprites[0]!.image.height;
  const updated = applyGearTransformToDraft(
    built.def,
    built.sprites,
    { front: { x: 10, y: -20, scale: 0.75, rot: 0, pivotX: 0.5, pivotY: 0.4, band: 'behind' } },
    1
  );
  const frontPiece = updated.def.views.front!.pieces[0]!;
  assert.equal(frontPiece.band, 'behind');
  assert.deepEqual(frontPiece.at, [10, 20]); // y flipped to rig-up
  assert.ok(Math.abs(updated.sprites[0]!.image.height - Math.round(baseH * 0.75)) <= 2);
});

it('cloak back defaults to body, front split produces body+behind, and behindLayerOrder stacks Hair behind Cloak', () => {
  const sheet = createImage(160, 160);
  fillRect(sheet, 0, 0, 160, 160, [0, 255, 0, 255]);
  fillRect(sheet, 15, 20, 50, 100, [220, 110, 150, 255]); // front cloak
  fillRect(sheet, 95, 20, 50, 100, [220, 110, 150, 255]); // back cloak
  const built = buildDraftGarmentFromIsolated(encodePng(sheet), {
    gearId: 'pg_elf_cloak',
    gearName: 'Pink Cloak',
    slot: 'cloak',
    chromaHex: '#00FF00',
    bodyType: 'slim',
    sourceHeightInches: 64,
    spriteRootPrefix: '__p2_draft__/pg_elf',
  });
  // Back view cloak defaults to `body` so it renders OVER the hero's back
  assert.equal(built.def.views.back!.pieces[0]!.band, 'body');

  // Front view split via gearStrokes creates `body` collar + `behind` cape drape
  const splitRes = applyGearTransformToDraft(
    built.def,
    built.sprites,
    { front: { x: 0, y: 0, scale: 1, rot: 0, pivotX: 0.5, pivotY: 0.9 } },
    1,
    { front: [{ band: 'behind', kind: 'brush', radius: 45, points: [{ x: 100, y: 180 }] }] },
    { front: { x: 100, y: 100 } }
  );
  const fPieces = splitRes.def.views.front!.pieces;
  assert.equal(fPieces.length, 2);
  assert.equal(fPieces[0]!.band, 'body');
  assert.equal(fPieces[1]!.band, 'behind');

  // Verify behind-band sort: Hair behind (orderBias -10) draws BEFORE Cloak behind
  const baseNodes = [
    { id: 'torso', parent: '', x: 0, y: 200, sprite: 'torso', order: 4 },
    { id: 'head', parent: 'torso', x: 0, y: 350, sprite: 'head', order: 5 },
  ];
  const hairGarment = {
    id: 'pg_hair',
    name: 'Hair',
    slot: 'hair' as const,
    spriteRoot: 'Wardrobe/pg_hair',
    views: {
      front: {
        pieces: [{ bone: 'head', sprite: 'front_hair_behind', pivotX: 0.5, pivotY: 0.5, band: 'behind' as const, orderBias: -10 }],
      },
    },
  };
  const composed = composeViewNodes(baseNodes, [splitRes.def, hairGarment], 'front');
  const behindIds = composed.nodes.filter((n) => n.band === 'behind').map((n) => n.garment);
  assert.deepEqual(behindIds, ['pg_hair', 'pg_elf_cloak']);
});

it('deformInternalLimbTransform returns deformed ankle position & accumulated rotation when knee bends', () => {
  const joints = [
    { at: { x: 0, y: 80 }, dir: { x: 0, y: 1 }, angle: 30, radius: 20 }, // knee bends +30 deg
    { at: { x: 0, y: 160 }, dir: { x: 0, y: 1 }, angle: -10, radius: 15 }, // ankle bends -10 deg
  ];
  const ankle = deformInternalLimbTransform({ x: 0, y: 160 }, joints);
  // Ankle is well past knee (w=1 -> full 30 deg) and right at ankle joint (w=0.5 -> -5 deg) => +25 deg
  assert.ok(Math.abs(ankle.rotDeg - 25) < 0.01);
  assert.ok(ankle.x < -30); // rotated clockwise (x goes negative for +y vector)
});

it('islandAnchors sets per-island boot pivots and replaceBaseLimb defaults OFF unless enabled', () => {
  const sheetImg = createImage(160, 160);
  fillRect(sheetImg, 0, 0, 160, 160, [255, 255, 255, 255]);
  fillRect(sheetImg, 20, 20, 40, 50, [110, 70, 40, 255]); // LF
  const analyzed = analyzeSheet(encodePng(sheetImg), 2);
  const proj = createDefaultProject('pg_boots_test', 'Test Boots', 'gear');
  proj.gearSlot = 'boots';
  proj.assignments[String(analyzed.islands[0]!.id)] = 'boots_lf';
  proj.islandAnchors = { boots_lf: { x: 10, y: 10 } };
  const exp = buildGearExport(proj, analyzed);
  const lf = exp.def.views.front!.pieces[0]!;
  assert.ok(Math.abs(lf.pivotX - 0.25) < 0.02);
  assert.ok(Math.abs(lf.pivotY - 0.8) < 0.02);

  // Pants: replaceBaseLimb defaults false -> no `replaces`
  const pantsImg = createImage(160, 160);
  fillRect(pantsImg, 0, 0, 160, 160, [255, 255, 255, 255]);
  fillRect(pantsImg, 30, 10, 100, 140, [90, 70, 50, 255]);
  const pSheet = analyzeSheet(encodePng(pantsImg), 2);
  const pProj = createDefaultProject('pg_pants_test', 'Test Pants', 'gear');
  pProj.gearSlot = 'pants';
  pProj.assignments[String(pSheet.islands[0]!.id)] = 'pants_front';
  pProj.views.front = defaultViewState(pSheet.islands[0]!.bounds.width, pSheet.islands[0]!.bounds.height, 'front');
  const expOff = buildGearExport(pProj, pSheet);
  assert.equal(expOff.def.views.front!.pieces.some((p) => p.replaces), false);

  pProj.replaceBaseLimb = true;
  const expOn = buildGearExport(pProj, pSheet);
  assert.equal(expOn.def.views.front!.pieces.some((p) => p.replaces === true), true);
});
});
