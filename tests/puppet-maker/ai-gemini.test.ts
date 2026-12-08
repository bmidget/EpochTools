import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Painter, ellipsePath, hex, polyPath } from '../../packages/puppet-maker/src/art/vector.ts';
import {
  FACE_SHEET_ORDER,
  STYLE_INSPIRATION_RULE,
  backViewPrompt,
  buildImageRequest,
  buildListModelsRequest,
  buildVisionJsonRequest,
  faceSetPrompt,
  garmentPrompt,
  gearPrompt,
  heroPrompt,
  imageModelsFrom,
  keyStatus,
  layersPrompt,
  looksLikeKey,
  modelUrl,
  parseImageResponse,
  parseJsonResponse,
  parseSheetQaResponse,
  rigDefPrompt,
  rigDefToSettingsPatch,
  sheetQaPrompt,
  textModelsFrom,
} from '../../packages/puppet-maker/src/engine/gemini.ts';
import { faceSetFromCells, sliceFaceSheet } from '../../packages/puppet-maker/src/faceSheet.ts';

/** Bring-your-own-key Gemini helpers (pure) and turning AI face sheets into face sets. */

describe('AI assist — Gemini helpers', () => {
  it('builds generateContent requests with the key in a header (never in the URL)', () => {
    const req = buildImageRequest('AIzaTESTKEY', 'gemini-2.5-flash-image', 'draw it', [{ mimeType: 'image/png', data: 'AAAA' }]);
    assert.equal(req.url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-image:generateContent');
    assert.ok(!req.url.includes('AIza'));
    assert.equal(req.init.headers['x-goog-api-key'], 'AIzaTESTKEY');
    const body = JSON.parse(req.init.body);
    assert.equal(body.contents[0].parts[0].text, 'draw it');
    assert.deepEqual(body.contents[0].parts[1], { inline_data: { mime_type: 'image/png', data: 'AAAA' } });
    assert.deepEqual(body.generationConfig.responseModalities, ['TEXT', 'IMAGE']);
    assert.throws(() => buildImageRequest('', 'm', 'x'), /No Gemini API key/);
    assert.throws(() => modelUrl('../../evil'), /Invalid model/);
    assert.equal(modelUrl('models/gemini-x').endsWith('/models/gemini-x:generateContent'), true);
    const list = buildListModelsRequest('K');
    assert.equal(list.init.headers['x-goog-api-key'], 'K');
  });

  it('parses images, text, blocks, usage and errors', () => {
    const ok = parseImageResponse({
      candidates: [{ content: { parts: [{ text: 'Here you go' }, { inlineData: { mimeType: 'image/png', data: 'QQ==' } }] }, finishReason: 'STOP' }],
      usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 1290, totalTokenCount: 1300 },
    });
    assert.deepEqual(ok.images, [{ mimeType: 'image/png', data: 'QQ==' }]);
    assert.equal(ok.text, 'Here you go');
    assert.equal(ok.blocked, null);
    assert.equal(ok.usage?.totalTokens, 1300);
    const snake = parseImageResponse({ candidates: [{ content: { parts: [{ inline_data: { mime_type: 'image/jpeg', data: 'x' } }] } }] });
    assert.equal(snake.images[0]!.mimeType, 'image/jpeg');
    const blocked = parseImageResponse({ candidates: [{ content: { parts: [{ text: 'I cannot' }] }, finishReason: 'SAFETY' }] });
    assert.equal(blocked.images.length, 0);
    assert.equal(blocked.blocked, 'SAFETY');
    assert.equal(parseImageResponse({ promptFeedback: { blockReason: 'OTHER' } }).blocked, 'OTHER');
    assert.throws(() => parseImageResponse({ error: { message: 'API key not valid' } }), /API key not valid/);
  });

  it('knows whether a key exists and finds the image models of a verified key', () => {
    assert.deepEqual(keyStatus('', null), { hasKey: false, state: 'none', masked: '' });
    assert.equal(keyStatus('AIzaSyABCDEFGH12345678', null).state, 'saved');
    assert.equal(keyStatus('AIzaSyABCDEFGH12345678', true).state, 'verified');
    assert.equal(keyStatus('AIzaSyABCDEFGH12345678', false).state, 'invalid');
    assert.equal(keyStatus('AIzaSyABCDEFGH12345678', true).masked, 'AIza…5678');
    assert.equal(looksLikeKey('AIza' + 'x'.repeat(35)), true);
    assert.equal(looksLikeKey('sk-123'), false);
    const models = imageModelsFrom({
      models: [
        { name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent'] },
        { name: 'models/gemini-2.5-flash-image', supportedGenerationMethods: ['generateContent'] },
        { name: 'models/imagen-3.0-generate-002', supportedGenerationMethods: ['predict'] },
      ],
    });
    assert.deepEqual(models, ['gemini-2.5-flash-image']);
  });

  it('asks for exactly the layered sheet layout the importer recognises', () => {
    const p = layersPrompt('give him a scar', true);
    for (const needle of [
      'BASE BODY',
      'body suit',
      'TWO full arms',
      'COMPLETE FULL LEGS all the way down to bare feet',
      'HEAD (DETACHED, NO HAIR)',
      '100% UNIFORM BLANK FACE',
      'Do NOT re-include a fully dressed sprite',
      'CANNOT be connected to a head',
      'EMPTY WHITE HOLE',
      'standalone sprite, NOT worn on or attached to any body',
      'Pure flat solid WHITE (#FFFFFF) background ONLY',
      'NEVER draw a grey-and-white checkerboard',
      'SPATIAL LAYOUT TEMPLATE',
      'enclosable by its own axis-aligned bounding rectangle',
      'HAIR',
      'SHIRT',
      'CLOAK',
      'PANTS',
      'SHOES',
      'GLOVES',
      'give him a scar',
    ]) {
      assert.ok(p.includes(needle), needle);
    }
    const qaP = sheetQaPrompt();
    assert.ok(qaP.includes('checkerboard') && qaP.includes('bare feet'));
    const qaOut = parseSheetQaResponse({
      candidates: [{ content: { parts: [{ text: JSON.stringify({ ok: false, issues: ['Hair touches shirt'], fixNotes: 'Add more space between hair and shirt.' }) }] } }],
    });
    assert.equal(qaOut.qa?.ok, false);
    assert.deepEqual(qaOut.qa?.issues, ['Hair touches shirt']);
    assert.equal(qaOut.qa?.fixNotes, 'Add more space between hair and shirt.');
    assert.match(backViewPrompt(), /BACK view/);
    assert.match(garmentPrompt('a red cloak', 'jacket'), /new jacket .*a red cloak/);
    const f = faceSetPrompt('eyes', 'cute');
    assert.ok(f.includes(FACE_SHEET_ORDER.join(', ')) && /LEFT eye/.test(f) && /3 × 3/.test(f));
  });

  it('builds vision JSON requests, parses rig/joint/area/mask JSON, and converts to a safe settings patch', () => {
    const tModels = textModelsFrom({
      models: [
        { name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent'] },
        { name: 'models/gemini-2.5-flash-image', supportedGenerationMethods: ['generateContent'] },
        { name: 'models/text-embedding-004', supportedGenerationMethods: ['embedContent'] },
      ],
    });
    assert.deepEqual(tModels, ['gemini-2.5-flash']);

    const promptLayered = rigDefPrompt({
      width: 800,
      height: 600,
      sheetKind: 'layered',
      islands: [{ id: 1, bounds: { x: 10, y: 20, width: 100, height: 200 } }],
      notes: 'cloak behind torso',
    });
    assert.ok(promptLayered.includes('LAYERED SPRITE SHEET'));
    assert.ok(promptLayered.includes('island 1'));
    assert.ok(promptLayered.includes('cloak behind torso'));
    const promptSingle = rigDefPrompt({ width: 512, height: 512, sheetKind: 'single_image', hasIdealImage: true });
    assert.ok(promptSingle.includes('SINGLE-IMAGE CHARACTER SHEET'));
    assert.ok(promptSingle.includes('FULL EXAMPLE (IDEAL) CHARACTER IMAGE'));

    const req = buildVisionJsonRequest('AIzaKEY', 'gemini-2.5-flash', promptLayered, [{ mimeType: 'image/png', data: 'AAAA' }]);
    const body = JSON.parse(req.init.body);
    assert.equal(body.generationConfig.responseMimeType, 'application/json');
    assert.equal(req.init.headers['x-goog-api-key'], 'AIzaKEY');

    const rawResp = {
      candidates: [
        {
          content: {
            parts: [
              {
                text: '```json\n' + JSON.stringify({
                  assignments: [{ islandId: 1, view: 'front', role: 'figure' }, { islandId: 999, view: 'front', role: 'head' }],
                  tags: [
                    { islandId: 2, slot: 'hair', view: 'front' },
                    { islandId: 1, slot: 'shoes', view: 'front', side: 'l' },
                  ],
                  cut: {
                    front: {
                      seams: [{ id: 'shoulder_l', points: [[40, 80], [60, 110]] }],
                      paint: [{ role: 'head', polygon: [[10, 10], [50, 10], [50, 50]] }],
                    },
                  },
                  rig: { front: { pivots: { head: [100, 90], torso: [9999, -5] } } },
                  bands: {
                    'hair:front': {
                      mode: 'face',
                      line: 75,
                      above: 'front',
                      below: 'behind',
                      strokes: [{ band: 'behind', bone: 'head', polygon: [[20, 40], [60, 40], [60, 90]] }],
                    },
                  },
                }) + '\n```',
              },
            ],
          },
        },
      ],
    };
    const parsed = parseJsonResponse(rawResp);
    assert.ok(parsed.data);
    const { patch, summary } = rigDefToSettingsPatch(parsed.data, { width: 800, height: 600, islandIds: [1, 2] });
    assert.deepEqual(summary, { assignments: 1, tags: 2, seams: 1, masks: 1, pivots: 2, bands: 1 });
    assert.deepEqual((patch['layers'] as Record<string, unknown>)['tags'], [
      { islandId: 2, slot: 'hair', view: 'front' },
      { islandId: 1, slot: 'shoes', view: 'front', side: 'l' },
    ]);
    const rigFront = (patch['rig'] as Record<string, Record<string, Record<string, { x: number; y: number }>>>)['front']!;
    assert.deepEqual(rigFront['pivots']!['torso'], { x: 800, y: 0 }, 'coordinates clamped to image bounds');
  });
});

describe('AI assist — face sheets', () => {
  /** A 3×3 sheet of "eyes" on white: some cells have a separate brow island. */
  function sheet() {
    const p = new Painter(600, 600);
    p.fill(polyPath([[0, 0], [600, 0], [600, 600], [0, 600]]), hex('#ffffff'));
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 3; c++) {
        const cx = 100 + c * 200;
        const cy = 100 + r * 200;
        p.fill(ellipsePath(cx, cy + 10, 30 + c * 4, 40), hex('#2b1d16'));
        if ((r * 3 + c) % 2 === 0) p.fill(polyPath([[cx - 35, cy - 55], [cx + 35, cy - 45], [cx + 35, cy - 38], [cx - 35, cy - 48]]), hex('#2b1d16'));
      }
    }
    return p.img;
  }

  it('slices the grid into one padded cell per expression (eye + brow stay together)', () => {
    const s = sliceFaceSheet(sheet());
    assert.equal(s.cells.length, 9);
    assert.deepEqual(s.notes, []);
    const w = s.cells[0]!.width;
    assert.ok(s.cells.every((c) => c.width === w && c.height === s.cells[0]!.height), 'all cells share a canvas');
    // the cells with a brow are taller in content than the ones without (brow merged into the cell)
    const opaqueRows = (c: { width: number; height: number; data: Uint8Array }) => {
      let n = 0;
      for (let y = 0; y < c.height; y++) {
        for (let x = 0; x < c.width; x++) if (c.data[(y * c.width + x) * 4 + 3]! > 128) { n++; break; }
      }
      return n;
    };
    assert.ok(opaqueRows(s.cells[0]!) > opaqueRows(s.cells[1]!) + 10);
    const built = faceSetFromCells('eyes_ai', 'AI eyes', 'eyes', s.cells, FACE_SHEET_ORDER, 96);
    assert.equal(built.def.mirror, true);
    assert.deepEqual(Object.keys(built.def.variants), FACE_SHEET_ORDER);
    assert.ok(built.sprites.every((sp) => sp.image.width === 96));
    assert.equal(built.def.spriteRoot, 'FaceParts/eyes_ai');
  });

  it('builds Hero and Gear prompts with height/pose standards and mandatory style-inspiration suffix', () => {
    const h = heroPrompt({ description: 'An elven ranger', heightFeet: 6, heightInches: 1, bodyType: 'slim' });
    assert.ok(h.includes('An elven ranger'));
    assert.ok(h.includes("6' 1\""));
    assert.ok(h.includes('Body build: slim'));
    assert.ok(h.includes('20-30 degrees'));
    assert.ok(h.includes("Three-quarter (3/4) A-pose slightly facing to the viewer's right"));
    assert.ok(h.includes('#808080'));
    assert.ok(h.includes('VERY SHORT SLEEVES'));
    assert.ok(h.includes('VERY SHORT LEG COVERS'));
    assert.ok(h.includes('SEPARATE NECKS ONLY'));
    assert.ok(h.includes('SEPARATE HEADS ONLY'));
    assert.ok(h.includes('ZERO neck and ZERO neck stump attached'));
    assert.ok(h.includes('SEPARATE HAIR ONLY'));
    assert.ok(h.includes('100% SOLID, COMPLETELY FILLED-OUT'));
    assert.ok(h.includes('NEVER carve a notch'));
    assert.ok(h.endsWith(STYLE_INSPIRATION_RULE));

    const cloak = gearPrompt({ description: 'Generate a green cloak', slot: 'cloak', bodyType: 'standard' });
    assert.ok(cloak.includes('Generate a green cloak'));
    assert.ok(cloak.includes('SLOT: CLOAK (strictly sleeveless'));
    assert.ok(cloak.includes("three-quarter (3/4) A-pose slightly facing to the viewer's right"));
    assert.ok(cloak.includes('NO SKIN / HOLLOW OPENINGS'));
    assert.ok(cloak.endsWith(STYLE_INSPIRATION_RULE));

    const jacket = gearPrompt({ description: 'Leather jacket', slot: 'jacket', bodyType: 'curvy' });
    assert.ok(jacket.includes('SLOT: JACKET (sleeved outer layer'));
    assert.ok(jacket.includes('Target body build: curvy'));
    assert.ok(jacket.endsWith(STYLE_INSPIRATION_RULE));

    const boots = gearPrompt({ description: 'Iron boots', slot: 'boots' });
    assert.ok(boots.includes('2x2 grid'));
    assert.ok(boots.includes('Top-Left = Left Boot (Front view)'));
    assert.ok(boots.includes('Top-Right = Right Boot (Front view)'));
    assert.ok(boots.includes('Bottom-Left = Left Boot (Back view)'));
    assert.ok(boots.includes('Bottom-Right = Right Boot (Back view)'));
    assert.ok(boots.endsWith(STYLE_INSPIRATION_RULE));

    const gloves = gearPrompt({ description: 'Silk gloves', slot: 'gloves' });
    assert.ok(gloves.includes('2x2 grid'));
    assert.ok(gloves.includes('Top-Left = Left Glove (Front view)'));
    assert.ok(gloves.includes('Bottom-Right = Right Glove (Back view)'));
    assert.ok(gloves.endsWith(STYLE_INSPIRATION_RULE));
  });
});
