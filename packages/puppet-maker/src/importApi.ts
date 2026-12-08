import fs from 'node:fs';
import type http from 'node:http';
import path from 'node:path';
import type { DataRepository } from '../../../shared/src/repository.ts';
import { savePlaygroundGarment } from '../../../shared/src/puppetAssets.ts';
import { metaErrors } from './studioApi.ts';
import { renderBackgroundVariants } from './spriteImport/background.ts';
import { REPLACING_SLOTS, ZONE_COLORS, boneMap, defaultBands, detectLayeredSheet, garmentKeyOf, islandImage } from './spriteImport/garments.ts';
import { type ImportSettings, garmentDefaultBands } from './spriteImport/pipeline.ts';
import { checkRig } from './engine/rigCheck.ts';
import { encodePng, resizeImage } from './spriteImport/raster.ts';
import { type ImportSession, type ImportSessionStore, decodeImageBytes, isValidPuppetId } from './spriteImport/session.ts';

/**
 * HTTP API for the "Sprite from Image" wizard.
 *
 *   GET  /api/import/library                      existing sheets to start from
 *   POST /api/import/sessions                     { libraryPath } | { name, dataBase64 }
 *   GET  /api/import/sessions/:id                 session info + settings
 *   PUT  /api/import/sessions/:id/settings        settings patch → settings
 *   GET  /api/import/sessions/:id/source.png
 *   GET  /api/import/sessions/:id/background      stats & analysis
 *   GET  /api/import/sessions/:id/cutout.png      background-removed sheet
 *   GET  /api/import/sessions/:id/variants        contact sheet of alternatives
 *   GET  /api/import/sessions/:id/layout          islands + assignments
 *   GET  /api/import/sessions/:id/layout-map.png  island id per pixel (R + G·256)
 *   GET  /api/import/sessions/:id/cut/:view       seams, landmarks, warnings, cut checks, automatic seams
 *   GET  /api/import/sessions/:id/cut/:view.png   part index per pixel (R = role+1)
 *   GET  /api/import/sessions/:id/build           draft puppet (preview rig) + part geometry
 *   GET  /api/import/sessions/:id/sprites/:name.png
 *   GET  /api/import/sessions/:id/layers          layered sheet: tags, fits, bands, garment pieces, coverage checks
 *   POST /api/import/sessions/:id/layers/snap     fits that snap garment drawings to the body ({ islands? } → { fit })
 *   POST /api/import/sessions/:id/layers/copy-fit fits copying a garment's size to the other view ({ garment, from, to } → { fit })
 *   GET  /api/import/sessions/:id/island/:n.png   one island's pixels (garment fitting)
 *   GET  /api/import/sessions/:id/zones/:key/:view garment zone map (zone tint + part boundaries)
 *   POST /api/import/sessions/:id/save            write to data/playground (puppet, sprites, garments)
 */

export interface ImportApiContext {
  repo: DataRepository;
  store: ImportSessionStore;
  readBody: (req: http.IncomingMessage) => Promise<string>;
  sendJson: (res: http.ServerResponse, status: number, payload: unknown) => void;
}

function sendPng(res: http.ServerResponse, bytes: Uint8Array): void {
  res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-store' });
  res.end(bytes);
}

function listLibrary(spritesDir: string): Array<{ path: string; name: string; bytes: number }> {
  const out: Array<{ path: string; name: string; bytes: number }> = [];
  const walk = (dir: string, depth: number) => {
    if (depth > 5 || !fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir)) {
      const full = path.join(dir, entry);
      const st = fs.statSync(full);
      if (st.isDirectory()) walk(full, depth + 1);
      else if (/\.(jpe?g)$/i.test(entry) || /_sheet\.png$/i.test(entry)) {
        out.push({ path: path.relative(spritesDir, full).split(path.sep).join('/'), name: entry, bytes: st.size });
      }
    }
  };
  walk(spritesDir, 0);
  return out.sort((a, b) => a.path.localeCompare(b.path));
}

/** Only allow simple relative paths inside the sprites root. */
function safeRelative(root: string, rel: string): string | null {
  if (!rel || rel.includes('\0')) return null;
  const full = path.resolve(root, rel);
  const back = path.relative(root, full);
  if (back.startsWith('..') || path.resolve(root, back) !== full) return null;
  return full;
}

function roundPoints<T>(value: T): T {
  return JSON.parse(JSON.stringify(value, (_k, v) => (typeof v === 'number' ? Math.round(v * 100) / 100 : v)));
}

/** Zone settings that usually look wrong in motion (layers-and-outfits.md#zones). */
export function zoneWarnings(bands: Record<string, { mode?: string } | undefined>): Array<{ key: string; text: string }> {
  const out: Array<{ key: string; text: string }> = [];
  for (const [key, b] of Object.entries(bands)) {
    if (b?.mode === 'front' && !key.startsWith('hair:back')) {
      out.push({ key, text: `${key.replace(':', ' (')}) is "In front of all": it is drawn over arms crossing the body and over the hair. Use "None" (over its own part) unless it really must cover everything.` });
    }
  }
  return out;
}

export function sessionSummary(s: ImportSession): unknown {
  return { ...s.info, analysis: s.pipeline.analysis };
}

/** Garment definitions with sprite roots pointing at the session's draft sprites. */
function draftGarments(s: ImportSession) {
  return s.pipeline.rig(s.settings).garments.map((g) => ({ ...g.def, spriteRoot: `__import/${s.info.id}/g/${g.def.id}` }));
}

/** Builds the draft puppet whose sprites are served from the session (for live preview). */
function previewBuild(s: ImportSession) {
  const result = s.pipeline.rig(s.settings);
  const previewRig = { ...result.rig, spriteRoot: `__import/${s.info.id}` };
  const puppet = { ...result.puppet, rig: previewRig, spriteRoot: `__import/${s.info.id}` };
  const views = s.pipeline.views(s.settings).views.map((v) => ({
    view: v.view,
    mirroredFrom: v.mirroredFrom ?? null,
    groundY: v.groundY,
    originX: v.originX,
    topY: v.topY,
    hands: v.hands,
    handParents: v.handParents,
    grips: v.grips ?? {},
    fingers: v.fingers ?? {},
    parts: v.parts.map((p) => ({
      role: p.role,
      origin: p.origin,
      width: p.sprite.width,
      height: p.sprite.height,
      pivot: p.pivot,
      joints: p.joints,
      sole: p.sole,
      spec: p.spec,
      tip: p.tip,
      order: p.order,
      cut: p.cut,
      offset: p.offset,
      fillStats: p.fillStats,
    })),
  }));
  return {
    puppet,
    garments: draftGarments(s),
    layered: s.pipeline.isLayered(s.settings),
    scale: result.scale,
    warnings: result.warnings,
    notes: result.notes,
    rigChecks: checkRig(result.rig),
    sprites: result.sprites.map((sp) => ({ name: sp.name, width: sp.image.width, height: sp.image.height })),
    views: roundPoints(views),
  };
}

export async function handleImportRequest(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  url: URL,
  ctx: ImportApiContext
): Promise<boolean> {
  const { repo, store, sendJson } = ctx;
  const p = url.pathname;
  if (!p.startsWith('/api/import/')) return false;

  if (req.method === 'GET' && p === '/api/import/library') {
    sendJson(res, 200, { items: listLibrary(repo.masterSpritesDir) });
    return true;
  }

  if (req.method === 'POST' && p === '/api/import/sessions') {
    let body: { libraryPath?: string; name?: string; dataBase64?: string; exampleBase64?: string; exampleName?: string };
    try {
      body = JSON.parse(await ctx.readBody(req));
    } catch {
      sendJson(res, 400, { error: 'Invalid JSON body' });
      return true;
    }
    try {
      let bytes: Uint8Array;
      let name: string;
      let sourcePath: string | null = null;
      if (body.libraryPath) {
        const full = safeRelative(repo.masterSpritesDir, body.libraryPath);
        if (!full || !fs.existsSync(full)) {
          sendJson(res, 404, { error: 'Library image not found' });
          return true;
        }
        bytes = fs.readFileSync(full);
        name = path.basename(full);
        sourcePath = body.libraryPath;
      } else if (body.dataBase64) {
        bytes = new Uint8Array(Buffer.from(body.dataBase64.replace(/^data:[^,]*,/, ''), 'base64'));
        name = body.name || 'upload.png';
      } else {
        sendJson(res, 400, { error: 'Provide libraryPath or dataBase64' });
        return true;
      }
      const image = decodeImageBytes(bytes);
      let example: { image: ReturnType<typeof decodeImageBytes>; name?: string | null } | null = null;
      if (body.exampleBase64) {
        const exBytes = new Uint8Array(Buffer.from(body.exampleBase64.replace(/^data:[^,]*,/, ''), 'base64'));
        example = { image: decodeImageBytes(exBytes), name: body.exampleName || 'example.png' };
      }
      const session = store.create(image, name, sourcePath, example);
      sendJson(res, 200, sessionSummary(session));
    } catch (err) {
      sendJson(res, 400, { error: (err as Error).message });
    }
    return true;
  }

  const m = p.match(/^\/api\/import\/sessions\/([a-z0-9]+)(\/.*)?$/);
  if (!m) {
    sendJson(res, 404, { error: 'Not found' });
    return true;
  }
  const session = store.get(m[1]!);
  if (!session) {
    sendJson(res, 404, { error: 'Import session not found (it may have been cleared).' });
    return true;
  }
  const sub = m[2] ?? '';
  const settings = session.settings;

  try {
    if (req.method === 'GET' && sub === '') {
      sendJson(res, 200, sessionSummary(session));
      return true;
    }
    if (req.method === 'DELETE' && sub === '') {
      const deleted = store.delete(session.info.id);
      sendJson(res, 200, { ok: deleted, deleted: session.info.id });
      return true;
    }
    if (req.method === 'PUT' && sub === '/settings') {
      const patch = JSON.parse(await ctx.readBody(req)) as Partial<ImportSettings>;
      const replace = url.searchParams.get('replace') === '1';
      sendJson(res, 200, { settings: replace ? session.replaceSettings(patch) : session.updateSettings(patch) });
      return true;
    }
    if (req.method === 'GET' && sub === '/source.png') {
      const png = store.sourcePng(session.info.id);
      if (png) sendPng(res, png);
      else sendJson(res, 404, { error: 'Source missing' });
      return true;
    }
    if (req.method === 'GET' && sub === '/example.png') {
      const png = store.examplePng(session.info.id) ?? (url.searchParams.get('fallback') === '1' ? store.sourcePng(session.info.id) : null);
      if (png) sendPng(res, png);
      else sendJson(res, 404, { error: 'Example image not set' });
      return true;
    }
    if (req.method === 'PUT' && sub === '/example') {
      const body = JSON.parse(await ctx.readBody(req)) as { dataBase64?: string; name?: string };
      if (!body.dataBase64) {
        sendJson(res, 400, { error: 'Provide dataBase64' });
        return true;
      }
      const bytes = new Uint8Array(Buffer.from(body.dataBase64.replace(/^data:[^,]*,/, ''), 'base64'));
      const updated = store.setExample(session.info.id, decodeImageBytes(bytes), body.name);
      sendJson(res, 200, updated ? sessionSummary(store.get(session.info.id)!) : { ok: false });
      return true;
    }
    if (req.method === 'DELETE' && sub === '/example') {
      store.clearExample(session.info.id);
      sendJson(res, 200, sessionSummary(store.get(session.info.id)!));
      return true;
    }
    if (req.method === 'GET' && sub === '/background') {
      const bg = session.pipeline.background(settings);
      sendJson(res, 200, { stats: bg.stats, analysis: bg.analysis, settings: bg.settings });
      return true;
    }
    if (req.method === 'GET' && sub === '/cutout.png') {
      sendPng(res, encodePng(session.pipeline.background(settings).cutout, true));
      return true;
    }
    if (req.method === 'GET' && sub === '/variants') {
      const variants = renderBackgroundVariants(session.pipeline.source, settings.background, 320);
      sendJson(res, 200, {
        variants: variants.map((v) => ({
          id: v.id,
          label: v.label,
          description: v.description,
          settings: v.settings,
          stats: v.stats,
          png: 'data:image/png;base64,' + Buffer.from(encodePng(v.cutout, true)).toString('base64'),
        })),
      });
      return true;
    }
    if (req.method === 'GET' && sub === '/layout') {
      const layout = session.pipeline.layout(settings);
      sendJson(res, 200, {
        islands: layout.islands.filter((i) => i.attachTo == null),
        assignments: session.pipeline.assignments(settings),
        autoAssignments: layout.assignments,
        notes: layout.notes,
      });
      return true;
    }
    if (req.method === 'GET' && sub === '/layout-map.png') {
      const layout = session.pipeline.layout(settings);
      const img = { width: layout.width, height: layout.height, data: new Uint8Array(layout.width * layout.height * 4) };
      for (let i = 0; i < layout.labels.length; i++) {
        const l = layout.labels[i]!;
        if (!l) continue;
        img.data[i * 4] = l & 255;
        img.data[i * 4 + 1] = (l >> 8) & 255;
        img.data[i * 4 + 3] = 255;
      }
      sendPng(res, encodePng(img, true));
      return true;
    }
    const jointMatch = sub.match(/^\/cut\/(front|back)\/joint\/([a-z_]+)$/);
    if (req.method === 'GET' && jointMatch) {
      const seam = session.pipeline.proposeJoint(settings, jointMatch[1] as 'front' | 'back', jointMatch[2]!);
      if (!seam) sendJson(res, 404, { error: 'Could not place that joint — is the limb cut out?' });
      else sendJson(res, 200, { seam: roundPoints(seam) });
      return true;
    }
    const cutMatch = sub.match(/^\/cut\/(front|back)(\.png)?$/);
    if (req.method === 'GET' && cutMatch) {
      const view = cutMatch[1] as 'front' | 'back';
      const state = session.pipeline.cut(settings, view);
      if (cutMatch[2]) {
        const w = session.pipeline.source.width;
        const h = session.pipeline.source.height;
        const img = { width: w, height: h, data: new Uint8Array(w * h * 4) };
        if (state?.cut) {
          // R = index into `roles` (see GET /cut/:view) + 1
          for (let i = 0; i < w * h; i++) {
            const r = state.cut.regionOf[i]!;
            if (r < 0) continue;
            img.data[i * 4] = r + 1;
            img.data[i * 4 + 3] = 255;
          }
        }
        sendPng(res, encodePng(img, true));
        return true;
      }
      if (!state) {
        sendJson(res, 200, { view, figure: null, seams: [], roles: [], parts: session.pipeline.parts(settings, view), warnings: [`No ${view} view is assigned.`] });
        return true;
      }
      sendJson(
        res,
        200,
        roundPoints({
          view,
          figure: state.figure,
          seams: state.seams,
          chords: state.cut?.chords.map((c) => ({ id: c.id, path: c.path, parent: c.parent, child: c.child })) ?? [],
          roles: state.cut?.roles ?? [],
          frames: state.cut?.frames ?? {},
          parts: state.parts,
          landmarks: state.proposal?.landmarks ?? null,
          proposedSeams: state.proposal?.seams ?? [],
          areas: state.cut?.areas ?? {},
          warnings: state.warnings,
          checks: state.checks ?? [],
          autoSeams: state.autoSeams ?? null,
          customSeams: !!settings.cut[view]?.seams,
          paint: settings.cut[view]?.paint ?? [],
        })
      );
      return true;
    }
    if (req.method === 'GET' && sub === '/build') {
      sendJson(res, 200, previewBuild(session));
      return true;
    }
    if (req.method === 'GET' && sub === '/layers') {
      const pl = session.pipeline;
      const layout = pl.layout(settings);
      const layered = pl.isLayered(settings);
      const tags = pl.layerTags(settings);
      const fits = layered ? pl.garmentFits(settings) : {};
      const built = layered ? pl.garments(settings) : { garments: [], notes: [] };
      const bands: Record<string, unknown> = {};
      const anchors: Record<string, unknown> = {};
      if (layered) {
        for (const v of pl.views(settings).views) {
          if (v.mirroredFrom) continue;
          const map = boneMap(v, pl.source.width, pl.source.height);
          anchors[v.view] = { head: map.bbox.get('head') ?? null, torso: map.bbox.get('torso') ?? null };
          for (const g of built.garments) {
            const k = `${g.key}:${v.view}`;
            bands[k] = settings.layers?.bands?.[k] ?? garmentDefaultBands(pl, settings, g.key, v.view) ?? defaultBands(g.slot, g.style, v.view, map);
          }
        }
      }
      sendJson(res, 200, roundPoints({
        layered,
        composition: settings.layers?.composition ?? null,
        detected: detectLayeredSheet(layout),
        tags,
        autoTags: !settings.layers?.tags,
        fits,
        bands,
        anchors,
        notes: built.notes,
        garments: built.garments.map((g) => ({
          key: g.key,
          slot: g.slot,
          style: g.style ?? null,
          name: g.name,
          stiff: g.stiff,
          replace: settings.layers?.replace?.[g.key] ?? true,
          replacing: REPLACING_SLOTS.includes(g.slot),
          views: Object.fromEntries(Object.entries(g.views).map(([v, gv]) => [v, {
            islands: gv!.islands,
            mirroredFrom: gv!.mirroredFrom ?? null,
            splitLine: gv!.splitLine ?? null,
            cover: gv!.cover ?? [],
            pieces: gv!.pieces.map((pc) => ({ bone: pc.bone, band: pc.band, origin: pc.origin, width: pc.sprite.width, height: pc.sprite.height, ...(pc.replaces ? { replaces: true } : {}) })),
          }])),
        })),
        keys: [...new Set(tags.filter((t) => t.view !== 'ignore').map(garmentKeyOf))],
        coverage: layered ? pl.coverage(settings) : [],
        zoneWarnings: layered ? zoneWarnings(settings.layers?.bands ?? {}) : [],
      }));
      return true;
    }
    if (req.method === 'POST' && (sub === '/layers/snap' || sub === '/layers/copy-fit')) {
      const body = JSON.parse((await ctx.readBody(req)) || '{}') as { islands?: number[]; garment?: string; from?: 'front' | 'back'; to?: 'front' | 'back' };
      const pl = session.pipeline;
      let fit: Record<string, unknown>;
      if (sub === '/layers/snap') {
        const ids = body.islands?.length ? body.islands : pl.layerTags(settings).filter((t) => t.view !== 'ignore').map((t) => t.islandId);
        fit = pl.snapFits(settings, ids);
      } else {
        if (!body.garment || !body.from || !body.to || body.from === body.to) {
          sendJson(res, 400, { error: 'Provide garment, from and to (front / back).' });
          return true;
        }
        fit = pl.copyFits(settings, body.garment, body.from, body.to);
      }
      // a proposal: the studio applies it as a normal settings patch (so it can be undone)
      sendJson(res, 200, { fit });
      return true;
    }
    const zoneMatch = sub.match(/^\/zones\/([a-z0-9_]+)\/(front|back)$/);
    if (req.method === 'GET' && zoneMatch) {
      const z = session.pipeline.garmentZones(settings, zoneMatch[1]!, zoneMatch[2] as 'front' | 'back');
      if (!z) {
        sendJson(res, 404, { error: 'No drawing of that garment in that view.' });
        return true;
      }
      sendJson(res, 200, {
        origin: z.origin,
        width: z.image.width,
        height: z.image.height,
        bones: z.bones,
        colors: ZONE_COLORS,
        png: 'data:image/png;base64,' + Buffer.from(encodePng(z.image, true)).toString('base64'),
      });
      return true;
    }
    const islandMatch = sub.match(/^\/island\/(\d+)\.png$/);
    if (req.method === 'GET' && islandMatch) {
      const layout = session.pipeline.layout(settings);
      const isl = layout.islands.find((i) => i.id === Number(islandMatch[1]));
      if (!isl) {
        sendJson(res, 404, { error: 'No such island' });
        return true;
      }
      sendPng(res, encodePng(islandImage(layout, session.pipeline.background(settings).cutout, isl).image, true));
      return true;
    }
    const spriteMatch = sub.match(/^\/sprites\/([a-z0-9_]+)\.png$/);
    if (req.method === 'GET' && spriteMatch) {
      const result = session.pipeline.rig(settings);
      const sprite = result.sprites.find((s) => s.name === spriteMatch[1]);
      if (!sprite) {
        sendJson(res, 404, { error: 'Sprite not found' });
        return true;
      }
      const max = Number(url.searchParams.get('max') ?? 0);
      let img = sprite.image;
      if (max > 0 && Math.max(img.width, img.height) > max) {
        const k = max / Math.max(img.width, img.height);
        img = resizeImage(img, Math.round(img.width * k), Math.round(img.height * k));
      }
      sendPng(res, encodePng(img, true));
      return true;
    }
    if (req.method === 'POST' && sub === '/save') {
      const out = settings.output;
      if (!isValidPuppetId(out.id)) {
        sendJson(res, 400, { error: 'Puppet id must start with a letter and use only a-z, 0-9 and _ (2–48 chars).' });
        return true;
      }
      const master = repo.loadScope('master');
      if (master.puppets.puppets.some((pp) => pp.id === out.id)) {
        sendJson(res, 409, { error: `"${out.id}" is a master puppet id — pick a different id (use "Replaces" to stand in for ${out.id}).` });
        return true;
      }
      const metaProblems = settings.meta ? metaErrors(repo, out.id, settings.meta) : [];
      if (metaProblems.length) {
        sendJson(res, 400, { error: metaProblems.join(' '), errors: metaProblems });
        return true;
      }
      const result = session.pipeline.rig(settings);
      const baseDir = path.join(repo.playgroundDir, 'sprites', 'Imported', out.id);
      const rigDir = path.join(baseDir, 'rig');
      fs.rmSync(rigDir, { recursive: true, force: true });
      fs.mkdirSync(rigDir, { recursive: true });
      for (const sp of result.sprites) fs.writeFileSync(path.join(rigDir, `${sp.name}.png`), encodePng(sp.image));
      const src = store.sourcePng(session.info.id);
      if (src) fs.writeFileSync(path.join(baseDir, 'source.png'), src);
      const ex = store.examplePng(session.info.id);
      const exOutPath = path.join(baseDir, 'example.png');
      if (ex) fs.writeFileSync(exOutPath, ex);
      else if (fs.existsSync(exOutPath)) fs.rmSync(exOutPath, { force: true });
      fs.writeFileSync(
        path.join(baseDir, 'import.json'),
        JSON.stringify(
          {
            tool: 'puppet-maker/sprite-import',
            savedAt: new Date().toISOString(),
            sourceName: session.info.sourceName,
            sourcePath: session.info.sourcePath,
            exampleName: session.info.exampleName ?? null,
            sessionId: session.info.id,
            settings,
          },
          null,
          2
        ),
        'utf8'
      );
      // Garments go to the shared wardrobe so any layered puppet can wear them
      const garmentIds: string[] = [];
      for (const g of result.garments) {
        const gDir = path.join(repo.playgroundDir, 'sprites', 'Wardrobe', g.def.id);
        fs.rmSync(gDir, { recursive: true, force: true });
        fs.mkdirSync(gDir, { recursive: true });
        for (const sp of g.sprites) fs.writeFileSync(path.join(gDir, `${sp.name}.png`), encodePng(sp.image));
        savePlaygroundGarment(repo, { ...g.def, spriteRoot: `Wardrobe/${g.def.id}` });
        garmentIds.push(g.def.id);
      }
      repo.savePlaygroundPuppet(result.puppet);
      session.info.savedAs = out.id;
      session.persist();
      sendJson(res, 200, {
        ok: true,
        puppetId: out.id,
        sprites: result.sprites.map((s) => `Imported/${out.id}/rig/${s.name}.png`),
        garments: garmentIds,
        composition: result.puppet.composition,
        warnings: result.warnings,
      });
      return true;
    }
  } catch (err) {
    sendJson(res, 500, { error: (err as Error).message });
    return true;
  }

  sendJson(res, 404, { error: 'Not found' });
  return true;
}
