import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { HOT_RELOAD_CLIENT_SCRIPT, HotReloadHub } from '../../../shared/src/hotReload.ts';
import { createCombatStudioServer } from '../../combat-studio/src/server.ts';
import { createNarrativeSimServer } from '../../narrative-sim/src/server.ts';
import { createPuppetMakerServer } from '../../puppet-maker/src/server.ts';
import { createStageStudioServer } from '../../stage-studio/src/server.ts';

const UI_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'ui');

export interface StudioToolInfo {
  id: 'combat' | 'puppets' | 'scenarios' | 'stage';
  name: string;
  description: string;
  port: number;
  url: string;
  devCommand: string;
  testCommand: string;
}

export interface StudioHubOptions {
  repoRoot?: string;
  hubPort?: number;
  toolPorts?: Partial<Record<StudioToolInfo['id'], number>>;
  watchHotReload?: boolean;
}

export interface StudioHubHandle {
  hubUrl: string;
  hubPort: number;
  tools: StudioToolInfo[];
  close: () => Promise<void>;
}

const TOOL_METADATA: Array<Omit<StudioToolInfo, 'port' | 'url'> & { defaultPort: number }> = [
  {
    id: 'combat',
    name: 'Combat Studio',
    defaultPort: 4101,
    description: 'Interactive Arena, Combat Balancer, and Card Forge.',
    devCommand: 'npm run dev:combat',
    testCommand: 'node --test tests/combat-studio/*.test.ts',
  },
  {
    id: 'puppets',
    name: 'Puppet Maker',
    defaultPort: 4102,
    description: 'Sprite importer, rig slicer, spring physics, and action choreographer.',
    devCommand: 'npm run dev:puppets',
    testCommand: 'node --test tests/puppet-maker/*.test.ts',
  },
  {
    id: 'scenarios',
    name: 'Narrative Sim',
    defaultPort: 4103,
    description: '3-Epoch world simulator, dialogue resolver, and reachability auditor.',
    devCommand: 'npm run dev:scenarios',
    testCommand: 'node --test tests/narrative-sim/*.test.ts',
  },
  {
    id: 'stage',
    name: 'Stage Studio',
    defaultPort: 4104,
    description: '2.5D papercraft foliage workbench, wind/bend springs, and stage set pieces.',
    devCommand: 'npm run dev:stage',
    testCommand: 'node --test tests/stage-studio/*.test.ts',
  },
];

function listenServer(server: http.Server, port: number): Promise<number> {
  return new Promise((resolve, reject) => {
    try {
      server.listen(port, '127.0.0.1', () => {
        const addr = server.address() as { port?: number } | null;
        if (!addr || typeof addr.port !== 'number') {
          reject(new Error('Server bound without an address'));
          return;
        }
        resolve(addr.port);
      });
    } catch (err) {
      reject(err);
    }
  });
}

function closeServer(server: http.Server): Promise<void> {
  return new Promise((resolve) => {
    server.close(() => resolve());
  });
}

function sendJson(res: http.ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(payload));
}

export function renderHubHtml(tools: StudioToolInfo[]): string {
  const raw = fs.readFileSync(path.join(UI_DIR, 'index.html'), 'utf8');
  const configScript = `<script>window.__STUDIO_HUB_CONFIG__ = ${JSON.stringify({ tools })};</script>`;
  const injected = raw.replace('</head>', `${configScript}\n${HOT_RELOAD_CLIENT_SCRIPT}\n</head>`);
  return injected;
}

/**
 * Starts the unified convenience Studio Hub along with all four standalone studio servers.
 * Note: For active development or evaluation in the Alignerr IDE, prefer running each studio individually.
 */
export async function startStudioHub(options: StudioHubOptions = {}): Promise<StudioHubHandle> {
  const repoRoot = options.repoRoot ?? process.cwd();
  const hubPortRequested = options.hubPort ?? Number.parseInt(process.env['PORT'] ?? '4100', 10);
  const watchHotReload = options.watchHotReload ?? true;

  const childServers: Array<{ id: StudioToolInfo['id']; server: http.Server; defaultPort: number }> = [
    { id: 'combat', server: createCombatStudioServer(repoRoot), defaultPort: 4101 },
    { id: 'puppets', server: createPuppetMakerServer(repoRoot), defaultPort: 4102 },
    { id: 'scenarios', server: createNarrativeSimServer(repoRoot), defaultPort: 4103 },
    { id: 'stage', server: createStageStudioServer(repoRoot), defaultPort: 4104 },
  ];

  const tools: StudioToolInfo[] = [];

  try {
    for (const child of childServers) {
      const requestedPort = options.toolPorts?.[child.id] ?? child.defaultPort;
      const boundPort = await listenServer(child.server, requestedPort);
      const meta = TOOL_METADATA.find((entry) => entry.id === child.id)!;
      tools.push({
        id: meta.id,
        name: meta.name,
        description: meta.description,
        port: boundPort,
        url: `http://127.0.0.1:${boundPort}`,
        devCommand: meta.devCommand,
        testCommand: meta.testCommand,
      });
    }

    const hotReload = watchHotReload
      ? new HotReloadHub([path.join(repoRoot, 'packages', 'studio-hub'), path.join(repoRoot, 'shared')])
      : null;

    const hubServer = http.createServer((req, res) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      if (url.pathname === '/__hot_reload' && hotReload) {
        hotReload.handleSse(req, res);
        return;
      }

      if (req.method === 'GET' && url.pathname === '/') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(renderHubHtml(tools));
        return;
      }

      if (req.method === 'GET' && url.pathname === '/ui/styles.css') {
        const cssPath = path.join(UI_DIR, 'styles.css');
        if (!fs.existsSync(cssPath)) {
          res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('styles.css not built; run npm run css:hub');
          return;
        }
        res.writeHead(200, { 'Content-Type': 'text/css; charset=utf-8' });
        res.end(fs.readFileSync(cssPath, 'utf8'));
        return;
      }

      if (req.method === 'GET' && url.pathname === '/api/health') {
        sendJson(res, 200, { ok: true, service: 'studio-hub', tools });
        return;
      }

      if (req.method === 'GET' && url.pathname === '/api/tools') {
        sendJson(res, 200, { tools });
        return;
      }

      sendJson(res, 404, { error: 'Not found' });
    });

    const boundHubPort = await listenServer(hubServer, hubPortRequested);
    const hubUrl = `http://127.0.0.1:${boundHubPort}`;

    return {
      hubUrl,
      hubPort: boundHubPort,
      tools,
      close: async () => {
        hotReload?.close();
        await Promise.all([
          closeServer(hubServer),
          ...childServers.map((child) => closeServer(child.server)),
        ]);
      },
    };
  } catch (err) {
    await Promise.all(childServers.map((child) => closeServer(child.server).catch(() => undefined)));
    throw err;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  startStudioHub()
    .then((handle) => {
      console.log(`EpochDeckbuilder Studio Hub listening on ${handle.hubUrl} (convenience launcher)`);
      for (const tool of handle.tools) {
        console.log(`  - ${tool.name}: ${tool.url} (individual: ${tool.devCommand})`);
      }
    })
    .catch((err) => {
      console.error('Failed to start Studio Hub:', err);
    });
}
