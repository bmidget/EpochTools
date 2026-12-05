import http from 'node:http';
import { pathToFileURL } from 'node:url';
import { HotReloadHub } from '../../../shared/src/hotReload.ts';
import { DataRepository } from '../../../shared/src/repository.ts';
import type { CampaignBundle, DataScope, InteractableDefinition, MonumentScenario } from '../../../shared/src/schemas.ts';
import { DialogueResolver } from './dialogueResolver.ts';
import { applyEdit, EDIT_KINDS, EditRequestError, type EditKind, parseEdit, previewEdit } from './editing.ts';
import { validateCampaign } from '../../../shared/src/validator.ts';
import { loadPhosphorIcons } from './icons.ts';
import { evaluateSituation, parseSituationRequest, SituationRequestError } from './situation.ts';
import { buildInteractionGraph } from './interactionGraph.ts';
import {
  forecastNextEpoch,
  PlaythroughRequestError,
  parsePlaythroughRequest,
  runPlaythrough,
} from './playthrough.ts';
import { renderNarrativeSimHtml } from './ui.ts';

function readBody(req: http.IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function sendJson(res: http.ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(payload, null, 2));
}

/** Parses a JSON request body; replies 400 and returns undefined if it is not valid JSON. */
async function readJsonBody(req: http.IncomingMessage, res: http.ServerResponse): Promise<unknown> {
  const raw = await readBody(req);
  try {
    return raw.trim() === '' ? {} : (JSON.parse(raw) as unknown);
  } catch {
    sendJson(res, 400, { error: 'Request body is not valid JSON.' });
    return undefined;
  }
}

/**
 * Campaign definitions the visual editor needs to explain a world/audit result
 * (names, alternatives, odds, transformation chains) plus the interaction graph.
 */
/** Validator errors present after an edit that were not present before it. */
function newValidationErrors(before: CampaignBundle, after: CampaignBundle): string[] {
  const known = new Set(validateCampaign(before).errors.map((e) => e.message));
  return validateCampaign(after).errors.map((e) => e.message).filter((m) => !known.has(m));
}

export function narrativePayload(scope: DataScope, bundle: CampaignBundle, repo: DataRepository) {
  const master = repo.loadMaster();
  const traits = new Set<string>(['curious', 'cautious', 'observant', 'stoic', 'chronal', 'wind_attuned']);
  for (const t of bundle.towns.towns) {
    for (const npc of t.npcs) {
      for (const x of npc.traitTags) traits.add(x);
      for (const e of npc.dialogue.tier2Trait) for (const x of e.requiredTraits) traits.add(x);
    }
  }
  return {
    scope,
    epochs: bundle.epochs.epochs,
    biomes: bundle.epochs.biomes,
    landmarkTransformations: bundle.epochs.landmarkTransformations,
    towns: bundle.towns.towns,
    interactables: bundle.interactables.interactables,
    quests: bundle.quests.quests,
    keyItems: bundle.items.items
      .filter((i) => i.overworldKeyTag)
      .map((i) => ({ id: i.id, name: i.name, overworldKeyTag: i.overworldKeyTag, description: i.description, origin: i.origin })),
    knownTraits: [...traits].sort(),
    /** Ids that exist in Master, per editable kind (a Playground copy of one is a revertable override). */
    masterIds: {
      town: master.towns.towns.map((t) => t.id),
      interactable: master.interactables.interactables.map((i) => i.id),
      quest: master.quests.quests.map((q) => q.id),
      transform: master.epochs.landmarkTransformations.map((x) => x.id),
    },
    /** Scenarios that come from playground/scenarios/scenarios.json (edited via the Scenario Builder). */
    playgroundScenarioIds: scope === 'merged' ? repo.playgroundScenarioIds() : [],
    cards: bundle.cards.cards.map((c) => ({ id: c.id, name: c.name })),
    /** All items (for quest rewards such as ItemUnlock / ItemDurability). */
    items: bundle.items.items.map((i) => ({ id: i.id, name: i.name })),
    maxCorruption: bundle.manifest.startingSeedRules.maxCorruption,
    graph: buildInteractionGraph(bundle),
  };
}

export function createNarrativeSimServer(repoRoot = process.cwd()): http.Server {
  const repo = new DataRepository(repoRoot);
  const icons = loadPhosphorIcons(repoRoot);
  const hotReload = new HotReloadHub([repo.dataRoot]);

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (req.method === 'GET' && url.pathname === '/api/hot-reload') {
      hotReload.handleSse(req, res);
      return;
    }
    const scope: DataScope = url.searchParams.get('scope') === 'master' ? 'master' : 'merged';
    const bundle = repo.loadScope(scope);

    if (req.method === 'GET' && url.pathname === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(renderNarrativeSimHtml(icons));
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/narrative') {
      sendJson(res, 200, narrativePayload(scope, bundle, repo));
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/world') {
      // Body: { seed, chosenCharacterId, ownedItemTags?, actions? } -- see playthrough.ts.
      // Without actions this is epoch 1 on arrival, exactly as before.
      const body = await readJsonBody(req, res);
      if (body === undefined) return;
      let request;
      try {
        request = parsePlaythroughRequest(body);
      } catch (err) {
        if (err instanceof PlaythroughRequestError) {
          sendJson(res, 400, { error: err.message });
          return;
        }
        throw err;
      }
      const result = runPlaythrough(bundle, request);
      sendJson(res, 200, {
        scope,
        ...result,
        forecast: forecastNextEpoch(bundle, request, result),
        ownedItemTags: request.ownedItemTags,
        actions: request.actions,
      });
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/situation') {
      // Body: { epochId?, loopCount?, flags?, itemTags?, traits?, landmarkStates? } -- see situation.ts.
      const body = await readJsonBody(req, res);
      if (body === undefined) return;
      try {
        sendJson(res, 200, evaluateSituation(bundle, parseSituationRequest(body, bundle)));
      } catch (err) {
        if (err instanceof SituationRequestError) { sendJson(res, 400, { error: err.message }); return; }
        throw err;
      }
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/audit') {
      const resolver = new DialogueResolver(bundle);
      const seeds = Array.from({ length: 100 }, (_, i) => `AUDIT_SEED_${i + 1}`);
      sendJson(res, 200, resolver.auditReachability(seeds));
      return;
    }

    // ----- Editing: always against the merged (Master + Playground) data, saved to Playground only.
    if (req.method === 'POST' && url.pathname.startsWith('/api/edits/')) {
      const body = await readJsonBody(req, res);
      if (body === undefined) return;
      try {
        const merged = scope === 'merged' ? bundle : repo.loadScope('merged');
        if (url.pathname === '/api/edits/preview') {
          const { kind, record } = parseEdit(body);
          const worldRaw = (body as { world?: unknown }).world;
          const world = worldRaw ? parsePlaythroughRequest(worldRaw) : null;
          sendJson(res, 200, previewEdit(merged, kind, record, world));
          return;
        }
        if (url.pathname === '/api/edits/save' || url.pathname === '/api/edits/town') {
          const { kind, record } = parseEdit(body);
          // Never let an interactive save break data integrity: refuse edits that introduce new
          // validator errors (warnings are allowed). The preview shows the same issues first.
          const introduced = newValidationErrors(merged, applyEdit(merged, kind, record));
          if (introduced.length) {
            sendJson(res, 422, { error: 'This edit would make the campaign data invalid: ' + introduced.join(' '), issues: introduced });
            return;
          }
          let toSave = record;
          if (kind === 'interactable') {
            // Scenarios from playground/scenarios/scenarios.json are merged in at load time; never copy them.
            const fromScenarioFile = new Set(repo.playgroundScenarioIds());
            const rec = record as InteractableDefinition;
            toSave = { ...rec, scenarios: rec.scenarios.filter((sc) => !fromScenarioFile.has(sc.id)) };
          }
          const savedPath = repo.savePlaygroundRecord(kind, toSave);
          sendJson(res, 200, { ok: true, kind, id: record.id, savedPath, layer: 'playground' });
          return;
        }
        if (url.pathname === '/api/edits/revert' || url.pathname === '/api/edits/town/revert') {
          const b = body as { id?: unknown; kind?: unknown };
          const kind = (b.kind ?? 'town') as EditKind;
          if (!EDIT_KINDS.includes(kind)) throw new EditRequestError(`kind must be one of ${EDIT_KINDS.join(', ')}.`);
          if (typeof b.id !== 'string' || !b.id) throw new EditRequestError('Body must be { "kind": "...", "id": "..." }.');
          const removed = repo.removePlaygroundRecord(kind, b.id);
          sendJson(res, 200, { ok: true, kind, id: b.id, removed });
          return;
        }
      } catch (err) {
        if (err instanceof EditRequestError || err instanceof PlaythroughRequestError) {
          sendJson(res, 400, { error: err.message });
          return;
        }
        throw err;
      }
    }

    if (req.method === 'POST' && url.pathname === '/api/scenarios') {
      const scenario = (await readJsonBody(req, res)) as MonumentScenario | undefined;
      if (scenario === undefined) return;
      const savedPath = repo.savePlaygroundScenario(scenario);
      sendJson(res, 200, { ok: true, scope: 'playground', id: scenario.id, savedPath });
      return;
    }

    sendJson(res, 404, { error: 'Not found' });
  });

  const origClose = server.close.bind(server);
  server.close = ((cb?: (err?: Error) => void) => {
    hotReload.close();
    return origClose(cb);
  }) as typeof server.close;
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number.parseInt(process.env['PORT'] ?? '4103', 10);
  const server = createNarrativeSimServer();
  server.listen(port, '127.0.0.1', () => {
    console.log(`Narrative Sim listening on http://127.0.0.1:${port}`);
  });
}
