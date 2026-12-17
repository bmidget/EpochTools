import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { DataRepository } from '../../shared/src/repository.ts';
import { validateCampaign } from '../../shared/src/validator.ts';
import { createImage, encodePng } from '../../packages/puppet-maker/src/spriteImport/raster.ts';
import {
  PUPPET2_STYLE_RULE,
  autoAssign2x2,
  createDefaultProject,
  defaultSocketCuts,
  puppet2GearPrompt,
  puppet2HeroPrompt,
} from '../../packages/puppet2/src/model.ts';
import { analyzeSheet, cutBody5Parts, cutGearBySockets, renderCutPreviewRgba } from '../../packages/puppet2/src/cut.ts';
import { buildGearExport, buildHeroExport } from '../../packages/puppet2/src/exportRig.ts';
import { createPuppet2Server } from '../../packages/puppet2/src/server.ts';

function fillRect(
  img: { width: number; height: number; data: Uint8Array },
  x0: number,
  y0: number,
  w: number,
  h: number,
  rgba: [number, number, number, number]
) {
  for (let y = y0; y < y0 + h; y++) {
    for (let x = x0; x < x0 + w; x++) {
      if (x < 0 || y < 0 || x >= img.width || y >= img.height) continue;
      const i = (y * img.width + x) * 4;
      img.data[i] = rgba[0];
      img.data[i + 1] = rgba[1];
      img.data[i + 2] = rgba[2];
      img.data[i + 3] = rgba[3];
    }
  }
}

/** Draws a synthetic 4-part Hero sheet on #FFFFFF: front/back body, neck, head, hair. */
function makeSyntheticHeroSheet(): Uint8Array {
  const img = createImage(420, 260);
  fillRect(img, 0, 0, 420, 260, [255, 255, 255, 255]);
  // Front body (x=20..120, y=30..230)
  fillRect(img, 50, 30, 40, 90, [128, 128, 128, 255]); // torso
  fillRect(img, 24, 38, 26, 70, [220, 180, 150, 255]); // arm_l
  fillRect(img, 90, 38, 26, 70, [220, 180, 150, 255]); // arm_r
  fillRect(img, 52, 120, 16, 100, [220, 180, 150, 255]); // leg_l
  fillRect(img, 72, 120, 16, 100, [220, 180, 150, 255]); // leg_r
  // Back body (x=150..250, y=30..230)
  fillRect(img, 180, 30, 40, 90, [128, 128, 128, 255]);
  fillRect(img, 154, 38, 26, 70, [220, 180, 150, 255]);
  fillRect(img, 220, 38, 26, 70, [220, 180, 150, 255]);
  fillRect(img, 182, 120, 16, 100, [220, 180, 150, 255]);
  fillRect(img, 202, 120, 16, 100, [220, 180, 150, 255]);
  // Front & back heads
  fillRect(img, 280, 20, 44, 48, [235, 195, 165, 255]);
  fillRect(img, 345, 20, 44, 48, [235, 195, 165, 255]);
  // Front & back necks
  fillRect(img, 292, 90, 20, 20, [235, 195, 165, 255]);
  fillRect(img, 357, 90, 20, 20, [235, 195, 165, 255]);
  // Front & back hair
  fillRect(img, 275, 140, 54, 70, [240, 200, 70, 255]);
  fillRect(img, 340, 140, 54, 70, [240, 200, 70, 255]);
  return encodePng(img);
}

/** Draws a 2×2 Boots sheet on #FFFFFF. */
function makeBootsSheet(): Uint8Array {
  const img = createImage(200, 200);
  fillRect(img, 0, 0, 200, 200, [255, 255, 255, 255]);
  fillRect(img, 20, 20, 45, 55, [110, 70, 45, 255]); // TL: LF
  fillRect(img, 120, 20, 45, 55, [110, 70, 45, 255]); // TR: RF
  fillRect(img, 20, 120, 45, 55, [95, 60, 40, 255]); // BL: LB
  fillRect(img, 120, 120, 45, 55, [95, 60, 40, 255]); // BR: RB
  return encodePng(img);
}

describe('Puppet 2 — Prompts, 2×2 Auto-Assign & Socket Cuts', () => {
  it('generates consistent Front/Back A-pose Hero and Gear prompts with mandatory style rule', () => {
    const hp = puppet2HeroPrompt({ description: 'Elven ranger', heightFeet: 5, heightInches: 10, bodyType: 'slim' });
    assert.ok(hp.includes("5' 10\""));
    assert.ok(hp.includes("Three-quarter (3/4) A-pose partially turned to face the viewer's right"));
    assert.ok(hp.includes('#808080'));
    assert.ok(hp.includes('SEPARATE NECKS ONLY'));
    assert.ok(hp.includes('100% SOLID, COMPLETELY FILLED-OUT'));
    assert.ok(hp.includes('ZERO text, ZERO labels, ZERO captions'));
    assert.ok(hp.endsWith(PUPPET2_STYLE_RULE));

    const cloak = puppet2GearPrompt({ description: 'Green cloak', slot: 'cloak' });
    assert.ok(cloak.includes('SLOT: CLOAK (strictly sleeveless'));
    assert.ok(cloak.includes("three-quarter (3/4) A-pose partially turned to face the viewer's right"));
    assert.ok(cloak.endsWith(PUPPET2_STYLE_RULE));

    const jacket = puppet2GearPrompt({ description: 'Brown jacket', slot: 'jacket' });
    assert.ok(jacket.includes('SLOT: JACKET (sleeved outer layer'));
    assert.ok(jacket.endsWith(PUPPET2_STYLE_RULE));

    const boots = puppet2GearPrompt({ description: 'Iron boots', slot: 'boots' });
    assert.ok(boots.includes('Top-Left = Left Boot (Front)'));
    assert.ok(boots.includes('Bottom-Right = Right Boot (Back)'));
    assert.ok(boots.endsWith(PUPPET2_STYLE_RULE));
  });

  it('auto-assigns 4-piece 2×2 grids deterministically (LF/RF/LB/RB)', () => {
    const sheet = analyzeSheet(makeBootsSheet(), 0);
    assert.equal(sheet.islands.length, 4);
    const mapped = autoAssign2x2(sheet.islands, 'boots');
    const values = Object.values(mapped).sort();
    assert.deepEqual(values, ['boots_lb', 'boots_lf', 'boots_rb', 'boots_rf']);
  });

  it('applies manual brush and lasso clear/restore strokes in analyzeSheet', () => {
    const bootsBytes = makeBootsSheet();
    // Clear the top-left boot with a lasso stroke -> only 3 islands remain
    const cleared = analyzeSheet(bootsBytes, {
      mode: 'solid',
      tolerance: 28,
      whiteFringe: 0,
      strokes: [
        {
          op: 'clear',
          kind: 'lasso',
          points: [{ x: 10, y: 10 }, { x: 80, y: 10 }, { x: 80, y: 90 }, { x: 10, y: 90 }],
        },
      ],
    });
    assert.equal(cleared.islands.length, 3);
    // Restore part of the cleared region with a brush stroke -> back to 4 islands
    const restored = analyzeSheet(bootsBytes, {
      mode: 'solid',
      tolerance: 28,
      whiteFringe: 0,
      strokes: [
        {
          op: 'clear',
          kind: 'lasso',
          points: [{ x: 10, y: 10 }, { x: 80, y: 10 }, { x: 80, y: 90 }, { x: 10, y: 90 }],
        },
        {
          op: 'restore',
          kind: 'brush',
          points: [{ x: 40, y: 40 }, { x: 45, y: 45 }],
          radius: 14,
        },
      ],
    });
    assert.equal(restored.islands.length, 4);
  });

  it('cuts a Hero body into 5 socket parts (un-cut limbs) and splits gear by sockets', () => {
    const body = createImage(100, 200);
    fillRect(body, 30, 10, 40, 90, [128, 128, 128, 255]); // torso
    fillRect(body, 6, 16, 24, 70, [220, 180, 150, 255]); // arm_l
    fillRect(body, 70, 16, 24, 70, [220, 180, 150, 255]); // arm_r
    fillRect(body, 32, 100, 16, 95, [220, 180, 150, 255]); // leg_l
    fillRect(body, 52, 100, 16, 95, [220, 180, 150, 255]); // leg_r

    const cuts = defaultSocketCuts(100, 200);
    const parts = cutBody5Parts(body, cuts, 4);
    for (const id of ['torso', 'arm_l', 'arm_r', 'leg_l', 'leg_r'] as const) {
      assert.ok(parts[id].sprite.width > 5 && parts[id].sprite.height > 10, id);
    }
    // Center chest pixel must remain intact in torso (no diagonal socket slice across torso)
    const tx = 50 - parts.torso.origin.x;
    const ty = 56 - parts.torso.origin.y;
    assert.ok(tx >= 0 && ty >= 0 && parts.torso.sprite.data[(ty * parts.torso.sprite.width + tx) * 4 + 3]! >= 200, 'torso center chest intact');

    // Cloak stays sleeveless (torso only; back = body so cape draws over the hero's back)
    const cloakBack = cutGearBySockets(body, 'cloak', 'back', cuts);
    assert.equal(cloakBack.length, 1);
    assert.equal(cloakBack[0]!.bone, 'torso');
    assert.equal(cloakBack[0]!.band, 'body');

    // Jacket splits into torso + arm_l + arm_r
    const jacketFront = cutGearBySockets(body, 'jacket', 'front', cuts);
    assert.deepEqual(jacketFront.map((p) => p.bone).sort(), ['arm_l', 'arm_r', 'torso']);

    // Pants split into torso + leg_l + leg_r
    const pantsFront = cutGearBySockets(body, 'pants', 'front', cuts);
    assert.deepEqual(pantsFront.map((p) => p.bone).sort(), ['leg_l', 'leg_r', 'torso']);
  });

  it('uses curved pelvisTrace for both Hero body and Pants gear and renders cut-region preview', () => {
    const body = createImage(200, 320);
    // Torso/pelvis
    fillRect(body, 65, 10, 70, 155, [128, 128, 128, 255]);
    // Arms
    fillRect(body, 15, 25, 50, 95, [235, 190, 165, 255]);
    fillRect(body, 135, 25, 50, 95, [235, 190, 165, 255]);
    // Legs
    fillRect(body, 65, 155, 30, 150, [235, 190, 165, 255]);
    fillRect(body, 105, 155, 30, 150, [235, 190, 165, 255]);

    const cuts = defaultSocketCuts(200, 320);
    // Deep U-shaped pelvis trace curving down to y=168 at center crotch apex
    cuts.pelvisTrace = [
      { x: 60, y: 135 },
      { x: 82, y: 158 },
      { x: 100, y: 168 },
      { x: 118, y: 158 },
      { x: 140, y: 135 },
    ];

    const parts = cutBody5Parts(body, cuts, 4);
    assert.ok(parts.torso.sprite.width > 40);
    assert.ok(parts.leg_l.sprite.height > 100);
    assert.ok(parts.leg_r.sprite.height > 100);
    // Crotch pelvis pixel at (100, 150) stays cleanly on torso!
    const tx = 100 - parts.torso.origin.x;
    const ty = 150 - parts.torso.origin.y;
    assert.ok(parts.torso.sprite.data[(ty * parts.torso.sprite.width + tx) * 4 + 3]! >= 200);

    // Same curved pelvisTrace splits Pants cleanly into torso (waist/crotch) + leg_l + leg_r
    const pants = cutGearBySockets(body, 'pants', 'front', cuts);
    assert.deepEqual(pants.map((p) => p.bone).sort(), ['leg_l', 'leg_r', 'torso']);

    // Cut preview overlay renders tinted pixels for pants
    const preview = renderCutPreviewRgba(body, cuts, 'pants');
    assert.equal(preview.width, 200);
    assert.equal(preview.height, 320);
    assert.ok(preview.data[(220 * 200 + 80) * 4 + 3]! > 0);
  });
});

describe('Puppet 2 — Rig Export & HTTP Server API', () => {
  it('exports a 4-part Hero with torso -> neck -> head, custom pivots, un-cut limb joints, and saves to playground', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'puppet2-test-'));
    fs.cpSync(path.resolve('data'), path.join(root, 'data'), { recursive: true });
    const server = createPuppet2Server(root);
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;

    try {
      // 1. Create Hero session
      const heroPng = makeSyntheticHeroSheet();
      const sRes = await fetch(`${base}/api/sessions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'test_hero.png', dataBase64: Buffer.from(heroPng).toString('base64'), mode: 'hero', whiteFringe: 0 }),
      });
      assert.equal(sRes.status, 200);
      const sess = await sRes.json();
      assert.equal(sess.islands.length, 8, 'front/back body, head, neck, hair');

      // Map islands by centroid position
      const assign: Record<string, string> = {};
      for (const isl of sess.islands as Array<{ id: number; bounds: { x: number; y: number; width: number; height: number } }>) {
        const b = isl.bounds;
        if (b.height > 150) assign[String(isl.id)] = b.x < 130 ? 'body_front' : 'body_back';
        else if (b.y < 80) assign[String(isl.id)] = b.x < 330 ? 'head_front' : 'head_back';
        else if (b.y < 130) assign[String(isl.id)] = b.x < 330 ? 'neck_front' : 'neck_back';
        else assign[String(isl.id)] = b.x < 330 ? 'hair_front' : 'hair_back';
      }

      // 2. Update project with assignments + custom head pivot
      const pRes = await fetch(`${base}/api/sessions/${sess.id}/project`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: 'pg_p2_hero',
          name: 'P2 Hero',
          height: { feet: 5, inches: 9 },
          assignments: assign,
        }),
      });
      assert.equal(pRes.status, 200);
      const updated = await pRes.json();
      updated.project.views.front.parts.head.pivotX = 0.48;
      updated.project.views.front.parts.head.pivotY = 0.15;
      updated.project.views.front.hairStrokes = [
        { band: 'behind', kind: 'brush', points: [{ x: 50, y: 0 }, { x: 50, y: 20 }], radius: 40 },
      ];
      await fetch(`${base}/api/sessions/${sess.id}/project`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ views: updated.project.views }),
      });

      // 2b. Verify live preview-rig + Puppet Maker engine module serving
      const prevRes = await fetch(`${base}/api/sessions/${sess.id}/preview-rig`);
      assert.equal(prevRes.status, 200);
      const prev = await prevRes.json();
      assert.ok(prev.hairGarment.views.front.pieces.some((p: { band: string }) => p.band === 'behind'), 'hair split has behind-body piece');
      const fNodes = new Map<string, { id: string; parent: string; x: number; y: number; order?: number; length?: number; axis?: number; jointOverlap?: number; side?: string }>(
        (prev.puppet.rig.views.front.nodes as Array<{ id: string; parent: string; x: number; y: number; order?: number; length?: number; axis?: number; jointOverlap?: number; side?: string }>).map((n) => [n.id, n])
      );
      assert.equal(fNodes.get('body')?.parent, '', 'body root node present');
      assert.equal(fNodes.get('torso')?.parent, 'body', 'torso parented to body root');
      assert.equal(fNodes.get('leg_l')?.parent, 'body', 'leg_l parented to body root');
      assert.equal(fNodes.get('leg_r')?.parent, 'body', 'leg_r parented to body root');
      assert.ok((fNodes.get('arm_l')?.order ?? 0) > (fNodes.get('torso')?.order ?? 0), 'char right arm (arm_l) renders in front of torso by default');
      assert.ok((fNodes.get('leg_l')?.order ?? 0) > (fNodes.get('torso')?.order ?? 0), 'char right leg (leg_l) renders in front of torso by default');
      assert.ok((fNodes.get('arm_r')?.order ?? 0) < (fNodes.get('torso')?.order ?? 0), 'char left arm (arm_r) renders behind torso by default');
      assert.ok((fNodes.get('leg_r')?.order ?? 0) < (fNodes.get('torso')?.order ?? 0), 'char left leg (leg_r) renders behind torso by default');
      assert.ok((fNodes.get('leg_l')?.length ?? 0) > 20 && fNodes.get('leg_l')?.axis !== undefined, 'leg_l has bone length & axis');
      assert.ok((fNodes.get('arm_l')?.jointOverlap ?? 0) >= 8, 'arm_l has jointOverlap');
      assert.ok(fNodes.get('head')!.y > fNodes.get('neck')!.y, 'head sits above neck in world rig coords');
      assert.ok(fNodes.get('neck')!.y > fNodes.get('arm_l')!.y, 'neck sits above arm_l in world rig coords');
      assert.ok(fNodes.get('arm_l')!.y > fNodes.get('torso')!.y, 'arm_l sits above torso hip pivot in world rig coords');
      assert.ok(fNodes.get('torso')!.y >= fNodes.get('leg_l')!.y, 'torso sits at or above leg_l hip pivot');
      assert.equal((await fetch(`${base}/pm-ui/renderer.js`)).status, 200);
      assert.equal((await fetch(`${base}/pm-ui/playback.js`)).status, 200);
      assert.equal((await fetch(`${base}/src/rig.ts`)).status, 200);
      assert.equal((await fetch(`${base}/src/engine/layers.ts`)).status, 200);

      // 3. Save Hero to playground
      const saveRes = await fetch(`${base}/api/sessions/${sess.id}/save`, { method: 'POST' });
      assert.equal(saveRes.status, 200);
      const saved = await saveRes.json();
      assert.equal(saved.ok, true);
      assert.equal(saved.puppetId, 'pg_p2_hero');
      assert.equal(saved.puppet.category, 'hero');
      assert.equal(saved.puppet.composition, 'layered');

      const frontNodes = saved.puppet.rig.views.front.nodes;
      const neck = frontNodes.find((n: { id: string }) => n.id === 'neck');
      const head = frontNodes.find((n: { id: string }) => n.id === 'head');
      const armL = frontNodes.find((n: { id: string }) => n.id === 'arm_l');
      assert.equal(neck.parent, 'torso');
      assert.equal(head.parent, 'neck');
      assert.equal(head.pivotX, 0.48);
      assert.equal(head.pivotY, 0.15);
      assert.equal(armL.joints.length, 2, 'un-cut arm carries elbow/wrist bend joints');

      // Verify playground campaign validates cleanly
      const bundle = new DataRepository(root).loadScope('merged');
      assert.deepEqual(validateCampaign(bundle).errors.filter((e) => e.code.startsWith('PUPPET_')), []);

      // 4. Create 2×2 Boots Gear session, auto-assign, and save to playground wardrobe
      const bootsPng = makeBootsSheet();
      const bRes = await fetch(`${base}/api/sessions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'iron_boots.png', dataBase64: Buffer.from(bootsPng).toString('base64'), mode: 'gear', gearSlot: 'boots', whiteFringe: 0 }),
      });
      const bSess = await bRes.json();
      const autoRes = await fetch(`${base}/api/sessions/${bSess.id}/auto-2x2`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: 'boots' }),
      });
      assert.equal(autoRes.status, 200);
      const bSave = await (await fetch(`${base}/api/sessions/${bSess.id}/save`, { method: 'POST' })).json();
      assert.equal(bSave.ok, true);
      assert.equal(bSave.garment.slot, 'shoes');
      assert.equal(bSave.garment.stiff, true);
      assert.equal(bSave.garment.views.front.pieces.length, 2);
      assert.equal(bSave.garment.views.back.pieces.length, 2);

      // 5. Character-first API: create, attach source, toggle status, list & reopen
      const cCreate = await (await fetch(`${base}/api/characters`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Lyra Ranger', mode: 'hero', status: 'draft' }),
      })).json();
      assert.equal(cCreate.character.id, 'pg_lyra_ranger');
      assert.equal(cCreate.character.status, 'draft');

      const cSrc = await (await fetch(`${base}/api/characters/pg_lyra_ranger/source`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dataBase64: Buffer.from(heroPng).toString('base64'), name: 'lyra.png' }),
      })).json();
      assert.equal(cSrc.session.islands.length, 8);

      await fetch(`${base}/api/characters/pg_lyra_ranger`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'production' }),
      });

      const list = await (await fetch(`${base}/api/characters`)).json();
      const lyra = list.characters.find((x: { id: string }) => x.id === 'pg_lyra_ranger');
      assert.ok(lyra && lyra.status === 'production' && lyra.hasSource === true);

      const reopen = await (await fetch(`${base}/api/characters/pg_lyra_ranger`)).json();
      assert.equal(reopen.character.status, 'production');
      assert.equal(reopen.session.islands.length, 8);
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
