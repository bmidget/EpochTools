import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { HOT_RELOAD_CLIENT_SCRIPT, HotReloadHub } from '../../../shared/src/hotReload.ts';

function sendJson(res: http.ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(payload, null, 2));
}

const UI_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'ui');
const UI_FILES: Record<string, string> = {
  'app.css': 'text/css; charset=utf-8',
  'app.js': 'text/javascript; charset=utf-8',
};

export function renderHtml(): string {
  const html = fs.readFileSync(path.join(UI_DIR, 'index.html'), 'utf8');
  return html.replace('<!--HOT_RELOAD-->', HOT_RELOAD_CLIENT_SCRIPT);
}

export function createPuzzleCreatorServer(repoRoot = process.cwd()): http.Server {
  const hotReload = new HotReloadHub([UI_DIR]);

  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');

    if (req.method === 'GET' && url.pathname === '/api/hot-reload') {
      hotReload.handleSse(req, res);
      return;
    }

    if (req.method === 'GET' && url.pathname === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(renderHtml());
      return;
    }

    if (req.method === 'GET' && url.pathname === '/favicon.ico') {
      res.writeHead(204);
      res.end();
      return;
    }

    if (req.method === 'GET' && url.pathname.startsWith('/ui/')) {
      const name = url.pathname.slice(4);
      const mime = UI_FILES[name];
      if (!mime) {
        sendJson(res, 404, { error: 'Not found' });
        return;
      }
      res.writeHead(200, { 'Content-Type': mime, 'Cache-Control': 'no-cache' });
      res.end(fs.readFileSync(path.join(UI_DIR, name)));
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/health') {
      sendJson(res, 200, { ok: true, service: 'puzzle-creator', repoRoot });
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
  const port = Number.parseInt(process.env['PORT'] ?? '4106', 10);
  const server = createPuzzleCreatorServer();
  server.listen(port, '127.0.0.1', () => {
    console.log(`Puzzle Creator listening on http://127.0.0.1:${port}`);
  });
}
