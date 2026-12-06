import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Painter, ellipsePath, hex, polyPath } from '../../packages/puppet-maker/src/art/vector.ts';
import {
  FACE_SHEET_ORDER,
  backViewPrompt,
  buildImageRequest,
  buildListModelsRequest,
  faceSetPrompt,
  garmentPrompt,
  imageModelsFrom,
  keyStatus,
  layersPrompt,
  looksLikeKey,
  modelUrl,
  parseImageResponse,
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
    const p = layersPrompt('give him a scar');
    for (const needle of ['BASE BODY', 'Column 1', 'Column 4', 'HAIR', 'SHIRT', 'CLOAK', 'PANTS', 'SHOES', 'GLOVES', 'blank face', 'white background', 'give him a scar']) {
      assert.ok(p.includes(needle), needle);
    }
    assert.match(backViewPrompt(), /BACK view/);
    assert.match(garmentPrompt('a red cloak', 'jacket'), /new jacket .*a red cloak/);
    const f = faceSetPrompt('eyes', 'cute');
    assert.ok(f.includes(FACE_SHEET_ORDER.join(', ')) && /LEFT eye/.test(f) && /3 × 3/.test(f));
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
});
