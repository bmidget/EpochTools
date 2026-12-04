import fs from 'node:fs';
import type http from 'node:http';
import path from 'node:path';

/**
 * Lightweight zero-dependency SSE hot-reload controller.
 * Watches `data/` (and optionally source directories) and notifies connected
 * browser tabs to reload immediately on file changes or server restarts.
 */
export class HotReloadHub {
  private readonly clients = new Set<http.ServerResponse>();
  private readonly watchers: fs.FSWatcher[] = [];
  private debounceTimer: number | null = null;
  private readonly bootId = String(Date.now());

  constructor(watchDirs: string[] = []) {
    for (const dir of watchDirs) {
      const resolved = path.resolve(dir);
      if (!fs.existsSync(resolved)) continue;
      try {
        const watcher = fs.watch(resolved, { recursive: true }, (_ev, filename) => {
          if (!filename) return;
          this.scheduleBroadcast(filename);
        });
        this.watchers.push(watcher);
      } catch {
        // Ignore platforms where recursive fs.watch is unavailable
      }
    }
  }

  private scheduleBroadcast(reason: string): void {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
    }
    this.debounceTimer = setTimeout(() => {
      for (const res of this.clients) {
        try {
          res.write(`event: reload\ndata: ${JSON.stringify({ reason })}\n\n`);
        } catch {
          this.clients.delete(res);
        }
      }
    }, 120);
  }

  public handleSse(req: http.IncomingMessage, res: http.ServerResponse): void {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
    });
    res.write(`event: connected\ndata: ${JSON.stringify({ bootId: this.bootId })}\n\n`);
    this.clients.add(res);

    const heartbeat = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch {
        clearInterval(heartbeat);
        this.clients.delete(res);
      }
    }, 15000);

    req.on('close', () => {
      clearInterval(heartbeat);
      this.clients.delete(res);
    });
  }

  public close(): void {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
    }
    for (const w of this.watchers) {
      w.close();
    }
    this.watchers.length = 0;
    for (const res of this.clients) {
      try {
        res.end();
      } catch {
        // Ignore already-closed responses
      }
    }
    this.clients.clear();
  }
}

export const HOT_RELOAD_CLIENT_SCRIPT = `
<script>
(function() {
  let bootId = null;
  function connect() {
    const es = new EventSource('/api/hot-reload');
    es.addEventListener('connected', (ev) => {
      const data = JSON.parse(ev.data);
      if (bootId && bootId !== data.bootId) {
        location.reload();
      }
      bootId = data.bootId;
    });
    es.addEventListener('reload', () => {
      location.reload();
    });
    es.onerror = () => {
      es.close();
      setTimeout(connect, 500);
    };
  }
  connect();
})();
</script>`;
