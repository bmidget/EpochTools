import fs from 'node:fs';
import http from 'node:http';
import { stripTypeScriptTypes } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadPuppetAssets, savePlaygroundGarment } from '../../../shared/src/puppetAssets.ts';
import { DataRepository } from '../../../shared/src/repository.ts';
import { sendHubGeminiKey } from '../../../shared/src/hubKey.ts';
import { decodePng, encodePng } from '../../puppet-maker/src/spriteImport/raster.ts';
import { type AnalyzedSheet, analyzeSheet, extractIsland, renderCutPreviewRgba } from './cut.ts';
import { buildGearExport, buildHeroExport } from './exportRig.ts';
import {
  type GearSlot,
  type ProjectMode,
  type Puppet2Project,
  autoAssign2x2,
  createDefaultProject,
  defaultViewState,
} from './model.ts';
import {
  type PeelPassId,
  createDefaultPeelPipeline,
  mapBuildToBodyType,
  totalHeightInches,
} from './peel.ts';
import {
  applyGearTransformToDraft,
  buildDraftGarmentFromIsolated,
  compositeHairOntoHeroSheet,
  measureAndAnchorAlign,
  scaleSpritesToRig,
} from './peelImage.ts';
import type { HairZoneStroke, PartTransform, Point2, ViewName } from './model.ts';
import type { GarmentDefinition } from '../../../shared/src/schemas.ts';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const UI_DIR = path.resolve(DIR, '..', 'ui');
const PM_DIR = path.resolve(DIR, '..', '..', 'puppet-maker');
const PM_UI_DIR = path.join(PM_DIR, 'ui');
const PM_SRC_DIR = path.join(PM_DIR, 'src');
const PM_ENGINE_DIR = path.join(PM_SRC_DIR, 'engine');

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.ts': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
};

interface SessionRecord {
  id: string;
  sourceBytes: Uint8Array;
  sourceName: string;
  sheet: AnalyzedSheet;
  project: Puppet2Project;
  draftOwnerCharId?: string;
  previewRev?: number;
  previewSprites?: Map<number, Map<string, Uint8Array>>;
}

function sendJson(res: http.ServerResponse, code: number, data: unknown): void {
  const body = JSON.stringify(data);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}

function sendPng(res: http.ServerResponse, bytes: Uint8Array): void {
  res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-store' });
  res.end(bytes);
}

function readBody(req: http.IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer | string) => chunks.push(typeof c === 'string' ? Buffer.from(c) : c));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function serveTsAsJs(res: http.ServerResponse, filePath: string): void {
  if (!fs.existsSync(filePath)) {
    res.writeHead(404);
    res.end('Not found');
    return;
  }
  const raw = fs.readFileSync(filePath, 'utf8');
  const js = stripTypeScriptTypes(raw, { mode: 'strip' });
  res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(js);
}

export function createPuppet2Server(rootDir = process.cwd()): http.Server {
  const repo = new DataRepository(rootDir);
  const sessions = new Map<string, SessionRecord>();
  const charsRoot = path.join(repo.playgroundDir, 'sprites', 'Puppet2');

  const charDir = (id: string) => path.join(charsRoot, id);
  const persistChar = (project: Puppet2Project, sourceBytes?: Uint8Array) => {
    const dir = charDir(project.id);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'project.json'), JSON.stringify({ ...project, updatedAt: new Date().toISOString() }, null, 2) + '\n', 'utf8');
    if (sourceBytes) fs.writeFileSync(path.join(dir, 'source.png'), sourceBytes);
  };
  const listChars = () => {
    if (!fs.existsSync(charsRoot)) return [];
    const out: Array<{ id: string; name: string; status: string; mode: string; hasSource: boolean; updatedAt: string | null }> = [];
    for (const entry of fs.readdirSync(charsRoot)) {
      const pf = path.join(charsRoot, entry, 'project.json');
      if (!fs.existsSync(pf)) continue;
      try {
        const d = JSON.parse(fs.readFileSync(pf, 'utf8')) as Puppet2Project & { updatedAt?: string };
        out.push({
          id: d.id || entry,
          name: d.name || entry,
          status: d.status || 'draft',
          mode: d.mode || 'hero',
          hasSource: fs.existsSync(path.join(charsRoot, entry, 'source.png')),
          updatedAt: d.updatedAt ?? null,
        });
      } catch { /* skip corrupt */ }
    }
    return out.sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
  };

  return http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      const p = url.pathname;

      // UI static files
      if (req.method === 'GET' && (p === '/' || p === '/index.html')) {
        const html = fs.readFileSync(path.join(UI_DIR, 'index.html'), 'utf8');
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(html);
        return;
      }
      if (req.method === 'GET' && p.startsWith('/ui/')) {
        const rel = path.normalize(p.slice(4)).replace(/^(\.\.[/\\])+/, '');
        const fp = path.join(UI_DIR, rel);
        if (!fp.startsWith(UI_DIR) || !fs.existsSync(fp)) {
          res.writeHead(404);
          res.end('Not found');
          return;
        }
        res.writeHead(200, { 'Content-Type': MIME[path.extname(fp)] ?? 'application/octet-stream', 'Cache-Control': 'no-store' });
        res.end(fs.readFileSync(fp));
        return;
      }
      if (req.method === 'GET' && p === '/src/model.ts') {
        serveTsAsJs(res, path.join(DIR, 'model.ts'));
        return;
      }
      if (req.method === 'GET' && p === '/src/peel.ts') {
        serveTsAsJs(res, path.join(DIR, 'peel.ts'));
        return;
      }
      if (req.method === 'GET' && p.startsWith('/pm-ui/')) {
        const rel = path.normalize(p.slice(7)).replace(/^(\.\.[/\\])+/, '');
        const fp = path.join(PM_UI_DIR, rel);
        if (!fp.startsWith(PM_UI_DIR) || !fs.existsSync(fp)) {
          res.writeHead(404);
          res.end('Not found');
          return;
        }
        res.writeHead(200, { 'Content-Type': MIME[path.extname(fp)] ?? 'application/javascript; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(fs.readFileSync(fp));
        return;
      }
      if (req.method === 'GET' && p === '/src/rig.ts') {
        serveTsAsJs(res, path.join(PM_SRC_DIR, 'rig.ts'));
        return;
      }
      if (req.method === 'GET' && (p.startsWith('/src/engine/') || p.startsWith('/pm-engine/'))) {
        const name = path.basename(p);
        serveTsAsJs(res, path.join(PM_ENGINE_DIR, name));
        return;
      }

      // Hub Gemini key probe
      if (req.method === 'GET' && p === '/api/hub-gemini-key') {
        sendHubGeminiKey(res, rootDir);
        return;
      }

      // Shared assets (wardrobe, face sets, clips) + sprite serving
      if (req.method === 'GET' && p === '/api/assets') {
        const assets = loadPuppetAssets(repo, 'merged');
        const puppets = repo.loadScope('merged').puppets.puppets;
        const forCharId = (url.searchParams.get('charId') ?? '').replace(/[^a-z0-9_]/g, '');
        const draftGarments: GarmentDefinition[] = [];
        if (forCharId) {
          const dgRoot = path.join(charDir(forCharId), 'draft_gear');
          if (fs.existsSync(dgRoot)) {
            for (const entry of fs.readdirSync(dgRoot)) {
              const gf = path.join(dgRoot, entry, 'garment.json');
              if (!fs.existsSync(gf)) continue;
              try {
                draftGarments.push(JSON.parse(fs.readFileSync(gf, 'utf8')) as GarmentDefinition);
              } catch { /* skip corrupt */ }
            }
          }
        }
        const mergedWardrobe = [...assets.wardrobe];
        for (const dg of draftGarments) {
          const idx = mergedWardrobe.findIndex((g) => g.id === dg.id);
          if (idx >= 0) mergedWardrobe[idx] = dg;
          else mergedWardrobe.push(dg);
        }
        sendJson(res, 200, {
          wardrobe: mergedWardrobe,
          faceSets: assets.faceSets,
          clips: assets.clips,
          heroes: puppets.filter((x) => x.category === 'hero' || x.composition === 'layered').map((x) => ({
            id: x.id,
            name: x.name ?? x.id,
            bodyType: x.bodyType ?? 'standard',
            height: x.height ?? null,
          })),
        });
        return;
      }

      if (req.method === 'GET' && p === '/api/sprite') {
        const rel = url.searchParams.get('path') ?? '';
        // Live unsaved Puppet 2 preview sprites (revisioned to bust browser/renderer cache)
        const pmRevMatch = rel.match(/^__p2_preview__\/([a-z0-9_]+)\/(\d+)\/(rig|hair)\/([^/]+)\.png$/);
        if (pmRevMatch) {
          const rec = sessions.get(pmRevMatch[1]!);
          const rev = Number(pmRevMatch[2]);
          const png = rec?.previewSprites?.get(rev)?.get(`${pmRevMatch[3]}/${pmRevMatch[4]}`);
          if (png) {
            sendPng(res, png);
            return;
          }
          res.writeHead(404);
          res.end('Not found');
          return;
        }
        const pmMatch = rel.match(/^__p2_preview__\/([a-z0-9_]+)\/(rig|hair)\/([^/]+)\.png$/);
        if (pmMatch) {
          const rec = sessions.get(pmMatch[1]!);
          const latest = rec?.previewRev != null ? rec.previewSprites?.get(rec.previewRev) : undefined;
          const png = latest?.get(`${pmMatch[2]}/${pmMatch[3]}`);
          if (png) {
            sendPng(res, png);
            return;
          }
          res.writeHead(404);
          res.end('Not found');
          return;
        }
        // Staged draft gear sprites belonging to a character's Layered Peel session
        const draftMatch = rel.match(/^__p2_draft__\/([a-z0-9_]+)\/([a-z0-9_]+)\/([^/]+)\.png$/);
        if (draftMatch) {
          const fp = path.join(charDir(draftMatch[1]!), 'draft_gear', draftMatch[2]!, 'sprites', `${draftMatch[3]}.png`);
          if (fs.existsSync(fp)) {
            sendPng(res, new Uint8Array(fs.readFileSync(fp)));
            return;
          }
          res.writeHead(404);
          res.end('Not found');
          return;
        }
        const clean = path.normalize(rel).replace(/^(\.\.[/\\])+/, '');
        const candidates = [
          path.join(repo.playgroundDir, 'sprites', clean),
          path.join(rootDir, 'data', 'master', 'Sprites', clean),
        ];
        const hit = candidates.find((c) => fs.existsSync(c) && fs.statSync(c).isFile());
        if (!hit) {
          res.writeHead(404);
          res.end('Not found');
          return;
        }
        res.writeHead(200, { 'Content-Type': MIME[path.extname(hit)] ?? 'image/png', 'Cache-Control': 'no-store' });
        res.end(fs.readFileSync(hit));
        return;
      }

      // Character-first persistence API
      if (req.method === 'GET' && p === '/api/characters') {
        sendJson(res, 200, { characters: listChars() });
        return;
      }

      if (req.method === 'POST' && p === '/api/characters') {
        const body = JSON.parse(await readBody(req)) as { name?: string; id?: string; mode?: ProjectMode; status?: 'draft' | 'production' };
        const name = (body.name || '').trim() || 'New Hero';
        const slug = (body.id || name).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'hero';
        const id = slug.startsWith('pg_') ? slug : `pg_${slug}`;
        const project = createDefaultProject(id, name, body.mode === 'gear' ? 'gear' : 'hero');
        if (body.status === 'production' || body.status === 'draft') project.status = body.status;
        persistChar(project);
        sendJson(res, 200, { character: project, session: null });
        return;
      }

      const cm = p.match(/^\/api\/characters\/([a-z0-9_]+)(\/.*)?$/);
      if (cm) {
        const cid = cm[1]!;
        const csub = cm[2] ?? '';
        const pf = path.join(charDir(cid), 'project.json');
        if (!fs.existsSync(pf)) {
          sendJson(res, 404, { error: `Character "${cid}" not found` });
          return;
        }
        const project = JSON.parse(fs.readFileSync(pf, 'utf8')) as Puppet2Project;

        if (req.method === 'GET' && csub === '') {
          const sf = path.join(charDir(cid), 'source.png');
          if (fs.existsSync(sf)) {
            const bytes = new Uint8Array(fs.readFileSync(sf));
            const sheet = analyzeSheet(bytes, project.bg ?? project.whiteFringe ?? 2);
            const rec: SessionRecord = { id: cid, sourceBytes: bytes, sourceName: `${cid}.png`, sheet, project };
            sessions.set(cid, rec);
            sendJson(res, 200, {
              character: project,
              session: { id: cid, sourceName: rec.sourceName, width: sheet.width, height: sheet.height, islands: sheet.islands, project },
            });
          } else {
            sendJson(res, 200, { character: project, session: null });
          }
          return;
        }

        if (req.method === 'DELETE' && csub === '') {
          fs.rmSync(charDir(cid), { recursive: true, force: true });
          sessions.delete(cid);
          sendJson(res, 200, { ok: true, deleted: cid });
          return;
        }

        if (req.method === 'PUT' && csub === '') {
          const patch = JSON.parse(await readBody(req)) as Partial<Puppet2Project>;
          const next: Puppet2Project = { ...project, ...patch, id: cid };
          persistChar(next);
          const existing = sessions.get(cid);
          if (existing) existing.project = next;
          sendJson(res, 200, { character: next });
          return;
        }

        if (req.method === 'PUT' && csub === '/source') {
          const body = JSON.parse(await readBody(req)) as { dataBase64: string; name?: string };
          if (!body.dataBase64) { sendJson(res, 400, { error: 'dataBase64 is required' }); return; }
          const bytes = new Uint8Array(Buffer.from(body.dataBase64, 'base64'));
          const sheet = analyzeSheet(bytes, project.bg ?? project.whiteFringe ?? 2);
          persistChar(project, bytes);
          const rec: SessionRecord = { id: cid, sourceBytes: bytes, sourceName: body.name || `${cid}.png`, sheet, project };
          sessions.set(cid, rec);
          sendJson(res, 200, {
            character: project,
            session: { id: cid, sourceName: rec.sourceName, width: sheet.width, height: sheet.height, islands: sheet.islands, project },
          });
          return;
        }

        // Layered Peel Studio endpoints for this character
        const passesDir = path.join(charDir(cid), 'passes');
        const draftGearDir = (gid: string) => path.join(charDir(cid), 'draft_gear', gid);
        const ensurePeel = () => {
          if (!project.peel) {
            project.peel = createDefaultPeelPipeline(cid, {
              heightFeet: project.height?.feet ?? 5,
              heightInches: project.height?.inches ?? 8,
            });
          }
          return project.peel;
        };

        if (req.method === 'PUT' && csub === '/peel/master') {
          const body = JSON.parse(await readBody(req)) as { dataBase64: string };
          if (!body.dataBase64) { sendJson(res, 400, { error: 'dataBase64 is required' }); return; }
          const bytes = new Uint8Array(Buffer.from(body.dataBase64, 'base64'));
          fs.mkdirSync(passesDir, { recursive: true });
          fs.writeFileSync(path.join(passesDir, 'master.png'), bytes);
          const peel = ensurePeel();
          peel.hasMaster = true;
          persistChar(project);
          sendJson(res, 200, { character: project });
          return;
        }

        const pImgMatch = csub.match(/^\/peel\/image\/([a-z0-9_]+)\.png$/);
        if (req.method === 'GET' && pImgMatch) {
          const fp = path.join(passesDir, `${pImgMatch[1]}.png`);
          if (!fs.existsSync(fp)) { res.writeHead(404); res.end('Not found'); return; }
          sendPng(res, new Uint8Array(fs.readFileSync(fp)));
          return;
        }

        const pBodyMatch = csub.match(/^\/peel\/pass\/([a-z0-9_]+)\/body$/);
        if (req.method === 'POST' && pBodyMatch) {
          const passId = pBodyMatch[1] as PeelPassId;
          const body = JSON.parse(await readBody(req)) as { dataBase64: string; forceAccept?: boolean };
          if (!body.dataBase64) { sendJson(res, 400, { error: 'dataBase64 is required' }); return; }
          const rawBytes = new Uint8Array(Buffer.from(body.dataBase64, 'base64'));
          fs.mkdirSync(passesDir, { recursive: true });

          const masterPath = path.join(passesDir, 'master.png');
          let outBytes: Uint8Array = rawBytes;
          let driftPct = 0;
          let aligned = false;
          let exceededThreshold = false;

          if (passId !== 'hero_parts' && fs.existsSync(masterPath)) {
            const masterBytes = new Uint8Array(fs.readFileSync(masterPath));
            const resAlign = measureAndAnchorAlign(rawBytes, masterBytes, 0.12);
            driftPct = resAlign.driftPct;
            aligned = resAlign.aligned;
            exceededThreshold = resAlign.exceededThreshold && !body.forceAccept;
            outBytes = resAlign.png;
          }

          fs.writeFileSync(path.join(passesDir, `${passId}_body.png`), outBytes);
          const peel = ensurePeel();
          const pass = peel.passes.find((x) => x.id === passId);
          if (pass) {
            pass.hasStrippedImage = true;
            pass.driftPct = driftPct;
            pass.aligned = aligned;
            pass.status = exceededThreshold ? 'paused_drift' : 'done';
            pass.error = exceededThreshold
              ? `Bounding-box drift ${(driftPct * 100).toFixed(1)}% exceeded 12% anchor threshold — re-roll or accept.`
              : undefined;
          }
          persistChar(project);
          sendJson(res, 200, {
            character: project,
            driftPct,
            aligned,
            exceededThreshold,
            imageBase64: Buffer.from(outBytes).toString('base64'),
          });
          return;
        }

        const pGearMatch = csub.match(/^\/peel\/pass\/([a-z0-9_]+)\/gear$/);
        if (req.method === 'POST' && pGearMatch) {
          const passId = pGearMatch[1] as PeelPassId;
          const body = JSON.parse(await readBody(req)) as {
            dataBase64: string;
            chromaHex?: string;
            gearId?: string;
            gearName?: string;
            slot?: GearSlot | 'hair';
          };
          if (!body.dataBase64) { sendJson(res, 400, { error: 'dataBase64 is required' }); return; }
          const rawBytes = new Uint8Array(Buffer.from(body.dataBase64, 'base64'));
          const peel = ensurePeel();
          const pass = peel.passes.find((x) => x.id === passId);
          const slot = (body.slot ?? pass?.gearSlot ?? 'cloak') as GearSlot | 'hair';
          const gearId = (body.gearId || pass?.gearId || `${cid}_${passId}`).toLowerCase().replace(/[^a-z0-9_]/g, '');
          const gearName = (body.gearName || pass?.gearName || passId).trim();
          const chromaHex = body.chromaHex || pass?.chromaHex || '#FF00FF';
          const bodyType = mapBuildToBodyType(peel.build || project.bodyType);
          const srcInches = totalHeightInches(peel.heightFeet ?? project.height.feet, peel.heightInches ?? project.height.inches);

          const built = buildDraftGarmentFromIsolated(rawBytes, {
            gearId,
            gearName,
            slot,
            chromaHex,
            bodyType,
            sourceHeightInches: srcInches,
            spriteRootPrefix: `__p2_draft__/${cid}`,
          });

          fs.mkdirSync(passesDir, { recursive: true });
          fs.writeFileSync(path.join(passesDir, `${passId}_gear.png`), built.cleanPng);

          const dgDir = draftGearDir(gearId);
          const spDir = path.join(dgDir, 'sprites');
          const baseSpDir = path.join(dgDir, 'base_sprites');
          fs.rmSync(dgDir, { recursive: true, force: true });
          fs.mkdirSync(spDir, { recursive: true });
          fs.mkdirSync(baseSpDir, { recursive: true });
          fs.writeFileSync(path.join(dgDir, 'source.png'), built.cleanPng);
          const defJson = JSON.stringify(built.def, null, 2) + '\n';
          fs.writeFileSync(path.join(dgDir, 'garment.json'), defJson, 'utf8');
          fs.writeFileSync(path.join(dgDir, 'base_garment.json'), defJson, 'utf8');
          fs.writeFileSync(path.join(dgDir, 'project.json'), JSON.stringify(built.gearProject, null, 2) + '\n', 'utf8');
          for (const sp of built.sprites) {
            const buf = encodePng(sp.image);
            fs.writeFileSync(path.join(spDir, `${sp.name}.png`), buf);
            fs.writeFileSync(path.join(baseSpDir, `${sp.name}.png`), buf);
          }

          // Pre-equip staged draft garment on the hero so Step 5 animates immediately
          const outfitSlot = slot === 'boots' ? 'shoes' : slot === 'cloak' ? 'jacket' : slot;
          if (!project.outfit) project.outfit = {};
          if (slot !== 'cloak' || !project.outfit.jacket) {
            (project.outfit as Record<string, string | undefined>)[outfitSlot] = gearId;
          }

          peel.draftGarments[gearId] = {
            gearId,
            gearName,
            slot,
            passId,
            bodyType,
            sourceHeightInches: srcInches,
            savedToLibrary: false,
            spriteCount: built.sprites.length,
            updatedAt: new Date().toISOString(),
          };
          if (pass) {
            pass.hasGearImage = true;
            pass.gearId = gearId;
            pass.gearName = gearName;
            pass.savedToLibrary = false;
          }
          persistChar(project);
          const existing = sessions.get(cid);
          if (existing) existing.project = project;

          sendJson(res, 200, {
            character: project,
            draftGarment: peel.draftGarments[gearId],
            def: built.def,
            spriteCount: built.sprites.length,
          });
          return;
        }

        const promoteOne = (gearId: string): GarmentDefinition | null => {
          const dgDir = draftGearDir(gearId);
          const gf = path.join(dgDir, 'garment.json');
          const spDir = path.join(dgDir, 'sprites');
          if (!fs.existsSync(gf)) return null;
          const def = JSON.parse(fs.readFileSync(gf, 'utf8')) as GarmentDefinition;
          const libDef: GarmentDefinition = {
            ...def,
            origin: 'playground',
            spriteRoot: `Wardrobe/${gearId}`,
          };
          const outDir = path.join(repo.playgroundDir, 'sprites', 'Wardrobe', gearId);
          fs.rmSync(outDir, { recursive: true, force: true });
          fs.mkdirSync(outDir, { recursive: true });
          if (fs.existsSync(spDir)) {
            for (const f of fs.readdirSync(spDir)) {
              if (f.endsWith('.png')) fs.writeFileSync(path.join(outDir, f), fs.readFileSync(path.join(spDir, f)));
            }
          }
          savePlaygroundGarment(repo, libDef);
          const peel = ensurePeel();
          if (peel.draftGarments[gearId]) peel.draftGarments[gearId]!.savedToLibrary = true;
          for (const p of peel.passes) {
            if (p.gearId === gearId) p.savedToLibrary = true;
          }
          return libDef;
        };

        if (req.method === 'POST' && csub === '/peel/draft-gear/save-all') {
          const peel = ensurePeel();
          const saved: string[] = [];
          for (const gid of Object.keys(peel.draftGarments)) {
            if (promoteOne(gid)) saved.push(gid);
          }
          persistChar(project);
          sendJson(res, 200, { ok: true, saved, character: project });
          return;
        }

        const saveOneMatch = csub.match(/^\/peel\/draft-gear\/([a-z0-9_]+)\/save$/);
        if (req.method === 'POST' && saveOneMatch) {
          const gid = saveOneMatch[1]!;
          const def = promoteOne(gid);
          if (!def) { sendJson(res, 404, { error: `Draft gear "${gid}" not found` }); return; }
          persistChar(project);
          sendJson(res, 200, { ok: true, garment: def, character: project });
          return;
        }

        const transformGearMatch = csub.match(/^\/peel\/draft-gear\/([a-z0-9_]+)\/transform$/);
        if (req.method === 'PUT' && transformGearMatch) {
          const gid = transformGearMatch[1]!;
          const dgDir = draftGearDir(gid);
          const spDir = path.join(dgDir, 'sprites');
          const baseSpDir = path.join(dgDir, 'base_sprites');
          const baseGf = path.join(dgDir, 'base_garment.json');
          const gf = path.join(dgDir, 'garment.json');
          if (!fs.existsSync(gf)) {
            sendJson(res, 404, { error: `Draft gear "${gid}" not found` });
            return;
          }
          // Bootstrap base_garment.json + base_sprites/ for older drafts on first tweak
          if (!fs.existsSync(baseGf)) fs.writeFileSync(baseGf, fs.readFileSync(gf));
          if (!fs.existsSync(baseSpDir)) {
            fs.mkdirSync(baseSpDir, { recursive: true });
            if (fs.existsSync(spDir)) {
              for (const f of fs.readdirSync(spDir)) {
                if (f.endsWith('.png')) fs.writeFileSync(path.join(baseSpDir, f), fs.readFileSync(path.join(spDir, f)));
              }
            }
          }
          const body = JSON.parse(await readBody(req)) as {
            view: ViewName;
            transform: PartTransform;
            rigScale?: number;
            strokes?: HairZoneStroke[];
            anchorBodyPos?: Point2;
          };
          const view: ViewName = body.view === 'back' ? 'back' : 'front';
          if (!project.views[view].gearOffsets) project.views[view].gearOffsets = {};
          project.views[view].gearOffsets[gid] = {
            x: Number(body.transform?.x) || 0,
            y: Number(body.transform?.y) || 0,
            scale: Math.max(0.2, Math.min(3.0, Number(body.transform?.scale) || 1)),
            rot: Number(body.transform?.rot) || 0,
            pivotX: Number.isFinite(body.transform?.pivotX) ? body.transform.pivotX : 0.5,
            pivotY: Number.isFinite(body.transform?.pivotY) ? body.transform.pivotY : 0.5,
            ...(body.transform?.band ? { band: body.transform.band } : {}),
          };
          if (Array.isArray(body.strokes)) {
            if (!project.views[view].gearStrokes) project.views[view].gearStrokes = {};
            project.views[view].gearStrokes![gid] = body.strokes;
          }

          const baseDef = JSON.parse(fs.readFileSync(baseGf, 'utf8')) as GarmentDefinition;
          const baseSprites = fs.readdirSync(baseSpDir)
            .filter((f) => f.endsWith('.png'))
            .map((f) => ({ name: f.replace(/\.png$/, ''), image: decodePng(new Uint8Array(fs.readFileSync(path.join(baseSpDir, f)))) }));

          const updated = applyGearTransformToDraft(
            baseDef,
            baseSprites,
            {
              front: project.views.front.gearOffsets?.[gid],
              back: project.views.back.gearOffsets?.[gid],
            },
            Number(body.rigScale) || 1,
            {
              front: project.views.front.gearStrokes?.[gid],
              back: project.views.back.gearStrokes?.[gid],
            },
            body.anchorBodyPos ? { [view]: body.anchorBodyPos } : undefined
          );
          fs.writeFileSync(gf, JSON.stringify(updated.def, null, 2) + '\n', 'utf8');
          for (const sp of updated.sprites) {
            fs.writeFileSync(path.join(spDir, `${sp.name}.png`), encodePng(sp.image));
          }
          persistChar(project);
          const existing = sessions.get(cid);
          if (existing) existing.project = project;
          sendJson(res, 200, { ok: true, garment: updated.def, character: project });
          return;
        }

        const openGearMatch = csub.match(/^\/peel\/draft-gear\/([a-z0-9_]+)\/open$/);
        if (req.method === 'POST' && openGearMatch) {
          const gid = openGearMatch[1]!;
          const dgDir = draftGearDir(gid);
          const sf = path.join(dgDir, 'source.png');
          const pfGear = path.join(dgDir, 'project.json');
          if (!fs.existsSync(sf) || !fs.existsSync(pfGear)) {
            sendJson(res, 404, { error: `Draft gear "${gid}" not found` });
            return;
          }
          const bytes = new Uint8Array(fs.readFileSync(sf));
          const gearProj = JSON.parse(fs.readFileSync(pfGear, 'utf8')) as Puppet2Project;
          const sheet = analyzeSheet(bytes, gearProj.bg ?? 0);
          const sid = `p2_dg_${gid}_${Date.now().toString(36)}`;
          sessions.set(sid, { id: sid, sourceBytes: bytes, sourceName: `${gid}.png`, sheet, project: gearProj, draftOwnerCharId: cid });
          sendJson(res, 200, {
            id: sid,
            sourceName: `${gid}.png`,
            width: sheet.width,
            height: sheet.height,
            islands: sheet.islands,
            project: gearProj,
          });
          return;
        }

        if (req.method === 'POST' && csub === '/peel/apply-hero') {
          const heroPath = path.join(passesDir, 'hero_parts_body.png');
          const fallbackPath = path.join(passesDir, 'pants_body.png');
          const pick = fs.existsSync(heroPath) ? heroPath : fs.existsSync(fallbackPath) ? fallbackPath : null;
          if (!pick) { sendJson(res, 400, { error: 'Run the Hero 4-Part Split pass first.' }); return; }
          let bytes: Uint8Array = new Uint8Array(fs.readFileSync(pick));
          const peel = ensurePeel();
          project.bodyType = mapBuildToBodyType(peel.build || project.bodyType);
          project.height = { feet: peel.heightFeet ?? 5, inches: peel.heightInches ?? 8 };

          // Re-attach early-peeled hair_front + hair_back onto the Hero sheet so Steps 3–5 can position & mask it
          const hairGearPath = path.join(passesDir, 'hair_gear.png');
          let hairFrontBounds = null;
          let hairBackBounds = null;
          if (fs.existsSync(hairGearPath)) {
            const comp = compositeHairOntoHeroSheet(bytes, new Uint8Array(fs.readFileSync(hairGearPath)));
            bytes = comp.png;
            hairFrontBounds = comp.hairFrontBounds;
            hairBackBounds = comp.hairBackBounds;
            if (project.outfit) delete project.outfit.hair;
          }

          const sheet = analyzeSheet(bytes, project.bg ?? project.whiteFringe ?? 2);
          // Auto-assign the composited hair_front and hair_back islands by centroid match
          const matchByBox = (box: { x: number; y: number; width: number; height: number } | null) => {
            if (!box) return null;
            const cx = box.x + box.width / 2;
            const cy = box.y + box.height / 2;
            let bestId: number | null = null;
            let bestDist = Infinity;
            for (const isl of sheet.islands) {
              const d = Math.hypot(isl.centroid.x - cx, isl.centroid.y - cy);
              if (d < bestDist && d < Math.max(box.width, box.height)) {
                bestDist = d;
                bestId = isl.id;
              }
            }
            return bestId;
          };
          const hfId = matchByBox(hairFrontBounds);
          const hbId = matchByBox(hairBackBounds);
          if (hfId != null) project.assignments[String(hfId)] = 'hair_front';
          if (hbId != null && hbId !== hfId) project.assignments[String(hbId)] = 'hair_back';

          persistChar(project, bytes);
          const rec: SessionRecord = { id: cid, sourceBytes: bytes, sourceName: `${cid}_hero.png`, sheet, project };
          sessions.set(cid, rec);
          sendJson(res, 200, {
            character: project,
            session: { id: cid, sourceName: rec.sourceName, width: sheet.width, height: sheet.height, islands: sheet.islands, project },
          });
          return;
        }
      }

      // Sessions API
      if (req.method === 'POST' && p === '/api/sessions') {
        const body = JSON.parse(await readBody(req)) as {
          name?: string;
          dataBase64: string;
          mode?: ProjectMode;
          gearSlot?: GearSlot;
          whiteFringe?: number;
        };
        if (!body.dataBase64) {
          sendJson(res, 400, { error: 'dataBase64 is required' });
          return;
        }
        const bytes = new Uint8Array(Buffer.from(body.dataBase64, 'base64'));
        const whiteFringe = typeof body.whiteFringe === 'number' ? body.whiteFringe : 2;
        const sheet = analyzeSheet(bytes, whiteFringe);
        const sid = `p2_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
        const mode: ProjectMode = body.mode === 'gear' ? 'gear' : 'hero';
        const baseName = (body.name || (mode === 'hero' ? 'New Hero' : 'New Gear')).replace(/\.[^.]+$/, '');
        const slug = baseName.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'hero_1';
        const project = createDefaultProject(`pg_${slug}`, baseName, mode);
        project.whiteFringe = whiteFringe;
        if (mode === 'gear' && body.gearSlot) project.gearSlot = body.gearSlot;

        const rec: SessionRecord = { id: sid, sourceBytes: bytes, sourceName: body.name || 'sheet.png', sheet, project };
        sessions.set(sid, rec);
        sendJson(res, 200, {
          id: sid,
          sourceName: rec.sourceName,
          width: sheet.width,
          height: sheet.height,
          islands: sheet.islands,
          project,
        });
        return;
      }

      const sm = p.match(/^\/api\/sessions\/([a-z0-9_]+)(\/.*)?$/);
      if (sm) {
        const sid = sm[1]!;
        const sub = sm[2] ?? '';
        const rec = sessions.get(sid);
        if (!rec) {
          sendJson(res, 404, { error: `Session "${sid}" not found` });
          return;
        }

        if (req.method === 'GET' && sub === '') {
          sendJson(res, 200, {
            id: rec.id,
            sourceName: rec.sourceName,
            width: rec.sheet.width,
            height: rec.sheet.height,
            islands: rec.sheet.islands,
            project: rec.project,
          });
          return;
        }

        if (req.method === 'GET' && sub === '/source.png') {
          res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-store' });
          res.end(rec.sourceBytes);
          return;
        }

        if (req.method === 'GET' && sub === '/cutout.png') {
          sendPng(res, encodePng(rec.sheet.cutout));
          return;
        }

        if (req.method === 'GET' && sub === '/cut-preview.png') {
          const view: ViewName = url.searchParams.get('view') === 'back' ? 'back' : 'front';
          const slotKey = rec.project.mode === 'hero' ? `body_${view}` : `${rec.project.gearSlot ?? 'pants'}_${view}`;
          const islIdStr = Object.entries(rec.project.assignments).find(([, s]) => s === slotKey)?.[0];
          const ext = islIdStr != null ? extractIsland(rec.sheet, Number(islIdStr)) : null;
          if (!ext) {
            res.writeHead(404);
            res.end('Not found');
            return;
          }
          const previewImg = renderCutPreviewRgba(
            ext.image,
            rec.project.views[view].cuts,
            rec.project.mode === 'gear' ? rec.project.gearSlot : undefined
          );
          sendPng(res, encodePng(previewImg));
          return;
        }

        const im = sub.match(/^\/island\/(\d+)\.png$/);
        if (req.method === 'GET' && im) {
          const ext = extractIsland(rec.sheet, Number(im[1]));
          if (!ext) {
            res.writeHead(404);
            res.end('Not found');
            return;
          }
          sendPng(res, encodePng(ext.image));
          return;
        }

        if (req.method === 'PUT' && sub === '/project') {
          const patch = JSON.parse(await readBody(req)) as Partial<Puppet2Project>;
          const prevBg = JSON.stringify(rec.project.bg);
          const prevFringe = rec.project.whiteFringe;
          const prevAsg = { ...rec.project.assignments };
          const nextBg = {
            ...rec.project.bg,
            ...(patch.bg ?? {}),
            ...(typeof patch.whiteFringe === 'number' ? { whiteFringe: patch.whiteFringe } : {}),
          };
          rec.project = {
            ...rec.project,
            ...patch,
            whiteFringe: nextBg.whiteFringe,
            bg: nextBg,
            views: patch.views
              ? {
                  front: { ...rec.project.views.front, ...patch.views.front },
                  back: { ...rec.project.views.back, ...patch.views.back },
                }
              : rec.project.views,
          };
          if (JSON.stringify(rec.project.bg) !== prevBg || rec.project.whiteFringe !== prevFringe) {
            rec.sheet = analyzeSheet(rec.sourceBytes, rec.project.bg);
          }
          // When body_front/back or neck_front/back is newly assigned, initialize view cuts/bends & auto-scale neck proportionally
          for (const view of ['front', 'back'] as const) {
            const slot = `body_${view}`;
            const oldId = Object.entries(prevAsg).find(([, s]) => s === slot)?.[0];
            const newId = Object.entries(rec.project.assignments).find(([, s]) => s === slot)?.[0];
            if (newId && newId !== oldId) {
              const isl = rec.sheet.islands.find((i) => String(i.id) === newId);
              if (isl) rec.project.views[view] = defaultViewState(isl.bounds.width, isl.bounds.height, view);
            }
            const neckSlot = `neck_${view}`;
            const oldNeck = Object.entries(prevAsg).find(([, s]) => s === neckSlot)?.[0];
            const newNeck = Object.entries(rec.project.assignments).find(([, s]) => s === neckSlot)?.[0];
            if (newNeck && newNeck !== oldNeck) {
              const bodyId = Object.entries(rec.project.assignments).find(([, s]) => s === slot)?.[0];
              const bodyIsl = bodyId ? rec.sheet.islands.find((i) => String(i.id) === bodyId) : null;
              const neckIsl = rec.sheet.islands.find((i) => String(i.id) === newNeck);
              if (bodyIsl && neckIsl && neckIsl.bounds.width > 0) {
                const targetW = bodyIsl.bounds.width * 0.17;
                const autoScale = Math.round(Math.max(0.35, Math.min(1.8, targetW / neckIsl.bounds.width)) * 100) / 100;
                rec.project.views[view].parts.neck.scale = autoScale;
              }
            }
          }
          // Persist project changes if this session belongs to a saved character
          if (fs.existsSync(path.join(charDir(rec.project.id), 'project.json'))) {
            persistChar(rec.project);
          }
          // If this session is editing a character's draft gear (e.g. Pants pelvisTrace / cuts), rebuild & sync draft_gear immediately!
          if (rec.draftOwnerCharId && rec.project.mode === 'gear') {
            const dgDir = path.join(charDir(rec.draftOwnerCharId), 'draft_gear', rec.project.id);
            if (fs.existsSync(dgDir)) {
              const bundle = buildGearExport(rec.project, rec.sheet);
              const scaled = scaleSpritesToRig(bundle.sprites, rec.project.gearSlot ?? 'pants');
              const def: GarmentDefinition = {
                ...bundle.def,
                bodyType: rec.project.bodyType,
                spriteRoot: `__p2_draft__/${rec.draftOwnerCharId}/${rec.project.id}`,
              };
              const spDir = path.join(dgDir, 'sprites');
              const baseSpDir = path.join(dgDir, 'base_sprites');
              fs.mkdirSync(spDir, { recursive: true });
              fs.mkdirSync(baseSpDir, { recursive: true });
              const defJson = JSON.stringify(def, null, 2) + '\n';
              fs.writeFileSync(path.join(dgDir, 'garment.json'), defJson, 'utf8');
              fs.writeFileSync(path.join(dgDir, 'base_garment.json'), defJson, 'utf8');
              fs.writeFileSync(path.join(dgDir, 'project.json'), JSON.stringify(rec.project, null, 2) + '\n', 'utf8');
              for (const sp of scaled.sprites) {
                const buf = encodePng(sp.image);
                fs.writeFileSync(path.join(spDir, `${sp.name}.png`), buf);
                fs.writeFileSync(path.join(baseSpDir, `${sp.name}.png`), buf);
              }
            }
          }
          sendJson(res, 200, {
            id: rec.id,
            width: rec.sheet.width,
            height: rec.sheet.height,
            islands: rec.sheet.islands,
            project: rec.project,
          });
          return;
        }

        if (req.method === 'POST' && sub === '/auto-2x2') {
          const body = JSON.parse(await readBody(req)) as { kind?: 'boots' | 'gloves' };
          const kind = body.kind === 'gloves' ? 'gloves' : 'boots';
          const mapped = autoAssign2x2(rec.sheet.islands, kind);
          rec.project.assignments = { ...rec.project.assignments, ...mapped };
          sendJson(res, 200, { project: rec.project, assigned: mapped });
          return;
        }

        if (req.method === 'GET' && sub === '/preview-rig') {
          const bundle = buildHeroExport(rec.project, rec.sheet);
          const rev = (rec.previewRev ?? 0) + 1;
          rec.previewRev = rev;
          const map = new Map<string, Uint8Array>();
          for (const sp of bundle.sprites) map.set(`rig/${sp.name}`, encodePng(sp.image));
          if (bundle.hairGarment) {
            for (const sp of bundle.hairGarment.sprites) map.set(`hair/${sp.name}`, encodePng(sp.image));
          }
          if (!rec.previewSprites) rec.previewSprites = new Map();
          rec.previewSprites.set(rev, map);
          // Prune older revisions, keeping only the latest 2 in memory
          for (const oldRev of rec.previewSprites.keys()) {
            if (oldRev < rev - 1) rec.previewSprites.delete(oldRev);
          }
          const previewPuppet = {
            ...bundle.puppet,
            spriteRoot: `__p2_preview__/${rec.id}/${rev}/rig`,
            rig: bundle.puppet.rig ? { ...bundle.puppet.rig, spriteRoot: `__p2_preview__/${rec.id}/${rev}/rig` } : undefined,
          };
          const previewHair = bundle.hairGarment
            ? { ...bundle.hairGarment.def, spriteRoot: `__p2_preview__/${rec.id}/${rev}/hair` }
            : null;
          sendJson(res, 200, { puppet: previewPuppet, hairGarment: previewHair, rev });
          return;
        }

        if (req.method === 'POST' && sub === '/save') {
          const cleanId = rec.project.id.toLowerCase().replace(/[^a-z0-9_]/g, '');
          if (!/^[a-z][a-z0-9_]*$/.test(cleanId)) {
            sendJson(res, 400, { error: `Invalid id "${rec.project.id}" — use lowercase letters, digits, underscores.` });
            return;
          }
          const master = repo.loadScope('master');
          if (rec.project.mode === 'hero' && master.puppets.puppets.some((pp) => pp.id === cleanId)) {
            sendJson(res, 409, { error: `"${cleanId}" is a master puppet id — pick a playground id (e.g. pg_${cleanId}).` });
            return;
          }
          rec.project.id = cleanId;

          if (rec.project.mode === 'hero') {
            const bundle = buildHeroExport(rec.project, rec.sheet);
            const rigDir = path.join(repo.playgroundDir, 'sprites', 'Imported', cleanId, 'rig');
            fs.rmSync(rigDir, { recursive: true, force: true });
            fs.mkdirSync(rigDir, { recursive: true });
            for (const sp of bundle.sprites) {
              fs.writeFileSync(path.join(rigDir, `${sp.name}.png`), encodePng(sp.image));
            }
            fs.writeFileSync(
              path.join(repo.playgroundDir, 'sprites', 'Imported', cleanId, 'source.png'),
              rec.sourceBytes
            );
            const savedGarments: string[] = [];
            if (bundle.hairGarment) {
              const gDir = path.join(repo.playgroundDir, 'sprites', 'Wardrobe', bundle.hairGarment.def.id);
              fs.rmSync(gDir, { recursive: true, force: true });
              fs.mkdirSync(gDir, { recursive: true });
              for (const sp of bundle.hairGarment.sprites) {
                fs.writeFileSync(path.join(gDir, `${sp.name}.png`), encodePng(sp.image));
              }
              savePlaygroundGarment(repo, bundle.hairGarment.def);
              savedGarments.push(bundle.hairGarment.def.id);
            }
            repo.savePlaygroundPuppet(bundle.puppet);
            sendJson(res, 200, {
              ok: true,
              mode: 'hero',
              puppetId: bundle.puppet.id,
              sprites: bundle.sprites.map((s) => s.name),
              garments: savedGarments,
              puppet: bundle.puppet,
            });
            return;
          } else {
            const bundle = buildGearExport(rec.project, rec.sheet);
            const gDir = path.join(repo.playgroundDir, 'sprites', 'Wardrobe', bundle.def.id);
            fs.rmSync(gDir, { recursive: true, force: true });
            fs.mkdirSync(gDir, { recursive: true });
            for (const sp of bundle.sprites) {
              fs.writeFileSync(path.join(gDir, `${sp.name}.png`), encodePng(sp.image));
            }
            savePlaygroundGarment(repo, bundle.def);
            sendJson(res, 200, {
              ok: true,
              mode: 'gear',
              garmentId: bundle.def.id,
              sprites: bundle.sprites.map((s) => s.name),
              garment: bundle.def,
            });
            return;
          }
        }
      }

      sendJson(res, 404, { error: 'Not found' });
    } catch (err) {
      sendJson(res, 500, { error: (err as Error).message });
    }
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env['PORT'] || 4108);
  const server = createPuppet2Server(process.cwd());
  server.listen(port, '127.0.0.1', () => {
    console.log(`Puppet 2 (Hero Studio) listening on http://127.0.0.1:${port}`);
  });
}
