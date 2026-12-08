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
  /** Absolute file path -> epoch ms until which change events for it are ignored. */
  private readonly muted = new Map<string, number>();
  private readonly mutedTrees = new Map<string, number>();

  constructor(watchDirs: string[] = []) {
    for (const dir of watchDirs) {
      const resolved = path.resolve(dir);
      if (!fs.existsSync(resolved)) continue;
      try {
        const watcher = fs.watch(resolved, { recursive: true }, (_ev, filename) => {
          if (!filename) return;
          if (this.isMuted(path.resolve(resolved, filename.toString()))) return;
          this.scheduleBroadcast(filename.toString());
        });
        this.watchers.push(watcher);
      } catch {
        // Ignore platforms where recursive fs.watch is unavailable
      }
    }
  }

  /**
   * Suppresses reload broadcasts for a file the server itself is about to write (e.g. a Save
   * from the page), so the editor that triggered the write is not reloaded out from under the user.
   */
  public muteFile(filePath: string, durationMs = 1500): void {
    this.muted.set(path.resolve(filePath), Date.now() + durationMs);
  }

  /** Suppresses reload broadcasts for everything under a directory (multi-file saves: item + sprites). */
  public muteTree(dirPath: string, durationMs = 2000): void {
    this.mutedTrees.set(path.resolve(dirPath), Date.now() + durationMs);
  }

  /** A muted file also mutes events for its parent directories (e.g. the folder a first save creates). */
  private isMuted(changedPath: string): boolean {
    const now = Date.now();
    for (const [dir, until] of this.mutedTrees) {
      if (now > until) {
        this.mutedTrees.delete(dir);
        continue;
      }
      if (changedPath === dir || changedPath.startsWith(dir + path.sep) || dir.startsWith(changedPath + path.sep)) return true;
    }
    for (const [file, until] of this.muted) {
      if (now > until) {
        this.muted.delete(file);
        continue;
      }
      if (file === changedPath || file.startsWith(changedPath + path.sep)) return true;
    }
    return false;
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
