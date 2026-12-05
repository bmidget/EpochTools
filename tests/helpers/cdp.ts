import { type ChildProcess, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * A tiny, dependency-free Chrome DevTools Protocol driver for UI tests.
 *
 * Uses Node's built-in WebSocket to drive a locally installed Chrome / Chromium in headless mode.
 * `findChrome()` looks at $CHROME_PATH, Playwright's browser caches, and standard install paths;
 * when nothing is found, UI tests skip instead of failing.
 */

export function findChrome(): string | null {
  const env = process.env['CHROME_PATH'];
  if (env && fs.existsSync(env)) return env;
  const caches = [process.env['PLAYWRIGHT_BROWSERS_PATH'], path.join(os.homedir(), '.cache', 'ms-playwright'),
    path.join(os.homedir(), 'Library', 'Caches', 'ms-playwright')].filter((d): d is string => !!d && fs.existsSync(d));
  for (const dir of caches) {
    for (const name of fs.readdirSync(dir).filter((n) => n.startsWith('chromium-')).sort().reverse()) {
      for (const rel of ['chrome-linux/chrome', 'chrome-mac/Chromium.app/Contents/MacOS/Chromium', 'chrome-win/chrome.exe']) {
        const p = path.join(dir, name, rel);
        if (fs.existsSync(p)) return p;
      }
    }
  }
  for (const p of ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium']) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

type Listener = (params: Record<string, unknown>, sessionId?: string) => void;

export class Page {
  /** Uncaught exceptions and console.error calls seen so far. */
  public readonly errors: string[] = [];
  private readonly browser: Browser;
  private readonly sessionId: string;

  constructor(browser: Browser, sessionId: string) {
    this.browser = browser;
    this.sessionId = sessionId;
  }

  send(method: string, params: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
    return this.browser.send(method, params, this.sessionId);
  }

  async goto(url: string): Promise<void> {
    const loaded = this.browser.once('Page.loadEventFired', this.sessionId, 15000);
    await this.send('Page.navigate', { url });
    await loaded;
  }

  /** Evaluates an expression in the page (awaiting promises) and returns its JSON value. */
  async eval<T = unknown>(expression: string): Promise<T> {
    const res = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    const details = res['exceptionDetails'] as { exception?: { description?: string }; text?: string } | undefined;
    if (details) throw new Error('Page error: ' + (details.exception?.description || details.text));
    return (res['result'] as { value?: T }).value as T;
  }

  /** Polls until the expression is truthy (errors while the page reloads are retried). */
  async waitFor<T = unknown>(expression: string, what = expression, timeoutMs = 15000): Promise<T> {
    const end = Date.now() + timeoutMs;
    let last: unknown = null;
    while (Date.now() < end) {
      try {
        const v = await this.eval<T>(expression);
        if (v) return v;
      } catch (err) { last = err; }
      await new Promise((r) => setTimeout(r, 60));
    }
    throw new Error(`Timed out waiting for: ${what}${last ? ` (last error: ${String(last)})` : ''}`);
  }

  /** Dispatches a real click event on the first element matching `selector` (optionally containing `text`). */
  async click(selector: string, opts: { text?: string; shift?: boolean } = {}): Promise<void> {
    await this.waitFor(`!!${findExpr(selector, opts.text)}`, `${selector}${opts.text ? ` "${opts.text}"` : ''}`);
    await this.eval(`(() => { const el = ${findExpr(selector, opts.text)};
      el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, shiftKey: ${!!opts.shift} })); })()`);
  }

  /** Sets an input's value and fires `input` (and optionally presses Enter). */
  async type(selector: string, value: string, opts: { enter?: boolean; change?: boolean } = {}): Promise<void> {
    await this.waitFor(`!!document.querySelector(${JSON.stringify(selector)})`, selector);
    await this.eval(`(() => { const el = document.querySelector(${JSON.stringify(selector)});
      el.focus(); el.value = ${JSON.stringify(value)};
      el.dispatchEvent(new Event('input', { bubbles: true }));
      ${opts.change ? "el.dispatchEvent(new Event('change', { bubbles: true }));" : ''}
      ${opts.enter ? "el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));" : ''} })()`);
  }

  async key(key: string): Promise<void> {
    await this.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(key)}, bubbles: true }))`);
  }

  text(selector: string, text?: string): Promise<string> {
    return this.eval<string>(`(() => { const el = ${findExpr(selector, text)}; return el ? el.textContent : ''; })()`);
  }

  count(selector: string): Promise<number> {
    return this.eval<number>(`document.querySelectorAll(${JSON.stringify(selector)}).length`);
  }
}

function findExpr(selector: string, text?: string): string {
  return text === undefined
    ? `document.querySelector(${JSON.stringify(selector)})`
    : `[...document.querySelectorAll(${JSON.stringify(selector)})].find((e) => e.textContent.includes(${JSON.stringify(text)}))`;
}

export class Browser {
  private nextId = 1;
  private readonly pending = new Map<number, { resolve: (v: Record<string, unknown>) => void; reject: (e: Error) => void }>();
  private readonly listeners = new Set<{ method: string; fn: Listener }>();
  private readonly ws: WebSocket;
  private readonly proc: ChildProcess;
  private readonly userDir: string;

  private constructor(ws: WebSocket, proc: ChildProcess, userDir: string) {
    this.ws = ws;
    this.proc = proc;
    this.userDir = userDir;
    ws.addEventListener('message', (ev: MessageEvent) => {
      const msg = JSON.parse(String(ev.data)) as { id?: number; result?: Record<string, unknown>; error?: { message: string }; method?: string; params?: Record<string, unknown>; sessionId?: string };
      if (msg.id !== undefined) {
        const p = this.pending.get(msg.id);
        if (!p) return;
        this.pending.delete(msg.id);
        if (msg.error) p.reject(new Error(msg.error.message));
        else p.resolve(msg.result ?? {});
        return;
      }
      for (const l of [...this.listeners]) if (l.method === msg.method) l.fn(msg.params ?? {}, msg.sessionId);
    });
  }

  static async launch(executable: string, size = { width: 1500, height: 1000 }): Promise<Browser> {
    const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cdp-profile-'));
    const proc = spawn(executable, [
      '--headless=new', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage', '--no-first-run', '--no-default-browser-check',
      '--remote-debugging-port=0', `--user-data-dir=${userDir}`, `--window-size=${size.width},${size.height}`, 'about:blank',
    ], { stdio: ['ignore', 'ignore', 'pipe'] });
    const wsUrl = await new Promise<string>((resolve, reject) => {
      let buf = '';
      const timer = setTimeout(() => reject(new Error('Chrome did not start: ' + buf.slice(-500))), 20000);
      proc.stderr?.on('data', (chunk: Buffer) => {
        buf += chunk.toString();
        const m = /DevTools listening on (ws:\/\/\S+)/.exec(buf);
        if (m) { clearTimeout(timer); resolve(m[1]!); }
      });
      proc.on('exit', (code) => { clearTimeout(timer); reject(new Error(`Chrome exited (${code}): ${buf.slice(-500)}`)); });
    });
    const ws = new WebSocket(wsUrl);
    await new Promise<void>((resolve, reject) => {
      ws.addEventListener('open', () => resolve());
      ws.addEventListener('error', () => reject(new Error('Could not connect to Chrome')));
    });
    return new Browser(ws, proc, userDir);
  }

  send(method: string, params: Record<string, unknown> = {}, sessionId?: string): Promise<Record<string, unknown>> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  }

  on(method: string, fn: Listener): () => void {
    const entry = { method, fn };
    this.listeners.add(entry);
    return () => this.listeners.delete(entry);
  }

  once(method: string, sessionId: string, timeoutMs: number): Promise<Record<string, unknown>> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { off(); reject(new Error(`Timed out waiting for ${method}`)); }, timeoutMs);
      const off = this.on(method, (params, sid) => { if (sid === sessionId) { clearTimeout(timer); off(); resolve(params); } });
    });
  }

  async newPage(size = { width: 1500, height: 1000 }): Promise<Page> {
    const { targetId } = (await this.send('Target.createTarget', { url: 'about:blank' })) as { targetId: string };
    const { sessionId } = (await this.send('Target.attachToTarget', { targetId, flatten: true })) as { sessionId: string };
    const page = new Page(this, sessionId);
    this.on('Runtime.exceptionThrown', (p, sid) => {
      if (sid !== sessionId) return;
      const d = p['exceptionDetails'] as { exception?: { description?: string }; text?: string };
      page.errors.push(d.exception?.description || d.text || 'exception');
    });
    this.on('Runtime.consoleAPICalled', (p, sid) => {
      if (sid !== sessionId || p['type'] !== 'error') return;
      page.errors.push((p['args'] as Array<{ value?: unknown; description?: string }>).map((a) => String(a.value ?? a.description)).join(' '));
    });
    // Auto-accept confirm() dialogs (revert / delete ask for confirmation).
    this.on('Page.javascriptDialogOpening', (_p, sid) => { if (sid === sessionId) void this.send('Page.handleJavaScriptDialog', { accept: true }, sessionId); });
    await page.send('Page.enable');
    await page.send('Runtime.enable');
    await page.send('Emulation.setDeviceMetricsOverride', { width: size.width, height: size.height, deviceScaleFactor: 1, mobile: false });
    return page;
  }

  async close(): Promise<void> {
    try { this.ws.close(); } catch { /* ignore */ }
    this.proc.kill('SIGKILL');
    await new Promise((r) => setTimeout(r, 150));
    fs.rmSync(this.userDir, { recursive: true, force: true });
  }
}
