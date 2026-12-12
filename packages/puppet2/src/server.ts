import fs from 'node:fs';
import http from 'node:http';
import { stripTypeScriptTypes } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadPuppetAssets, savePlaygroundGarment } from '../../../shared/src/puppetAssets.ts';
import { DataRepository } from '../../../shared/src/repository.ts';
import { sendHubGeminiKey } from '../../../shared/src/hubKey.ts';
import { encodePng } from '../../puppet-maker/src/spriteImport/raster.ts';
import { type AnalyzedSheet, analyzeSheet, extractIsland } from './cut.ts';
import { buildGearExport, buildHeroExport } from './exportRig.ts';
import {
  type GearSlot,
  type ProjectMode,
  type Puppet2Project,
  autoAssign2x2,
  createDefaultProject,
  defaultViewState,
} from './model.ts';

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
  previewSprites?: Map<string, Uint8Array>;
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
        sendJson(res, 200, {
          wardrobe: assets.wardrobe,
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
        // Live unsaved Puppet 2 preview sprites
        const pmMatch = rel.match(/^__p2_preview__\/([a-z0-9_]+)\/(rig|hair)\/([^/]+)\.png$/);
        if (pmMatch) {
          const rec = sessions.get(pmMatch[1]!);
          const png = rec?.previewSprites?.get(`${pmMatch[2]}/${pmMatch[3]}`);
          if (png) {
            sendPng(res, png);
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
          // When body_front or body_back is newly assigned, initialize view cuts/bends to that body's size
          for (const view of ['front', 'back'] as const) {
            const slot = `body_${view}`;
            const oldId = Object.entries(prevAsg).find(([, s]) => s === slot)?.[0];
            const newId = Object.entries(rec.project.assignments).find(([, s]) => s === slot)?.[0];
            if (newId && newId !== oldId) {
              const isl = rec.sheet.islands.find((i) => String(i.id) === newId);
              if (isl) rec.project.views[view] = defaultViewState(isl.bounds.width, isl.bounds.height);
            }
          }
          // Persist project changes if this session belongs to a saved character
          if (fs.existsSync(path.join(charDir(rec.project.id), 'project.json'))) {
            persistChar(rec.project);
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
          const map = new Map<string, Uint8Array>();
          for (const sp of bundle.sprites) map.set(`rig/${sp.name}`, encodePng(sp.image));
          if (bundle.hairGarment) {
            for (const sp of bundle.hairGarment.sprites) map.set(`hair/${sp.name}`, encodePng(sp.image));
          }
          rec.previewSprites = map;
          const previewPuppet = {
            ...bundle.puppet,
            spriteRoot: `__p2_preview__/${rec.id}/rig`,
            rig: bundle.puppet.rig ? { ...bundle.puppet.rig, spriteRoot: `__p2_preview__/${rec.id}/rig` } : undefined,
          };
          const previewHair = bundle.hairGarment
            ? { ...bundle.hairGarment.def, spriteRoot: `__p2_preview__/${rec.id}/hair` }
            : null;
          sendJson(res, 200, { puppet: previewPuppet, hairGarment: previewHair });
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
