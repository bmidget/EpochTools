// Minimal ambient declarations for Node 22 built-ins so `tsc` builds with `typescript` as the sole devDependency.

declare var process: {
  cwd(): string;
  argv: string[];
  env: Record<string, string | undefined>;
  exitCode?: number;
};

declare class Buffer extends Uint8Array {
  static alloc(size: number): Buffer;
  static from(value: string | number[] | Uint8Array, encoding?: string): Buffer;
  static concat(list: readonly Uint8Array[]): Buffer;
  toString(encoding?: string): string;
  writeUInt32BE(value: number, offset: number): number;
}

declare var setTimeout: (cb: () => void, ms?: number) => number;
declare var clearTimeout: (id: number) => void;
declare var setInterval: (cb: () => void, ms?: number) => number;
declare var clearInterval: (id: number) => void;

declare module 'node:fs' {
  namespace fs {
    export interface FSWatcher {
      close(): void;
    }
    export function existsSync(path: string): boolean;
    export function readFileSync(path: string, encoding: 'utf8'): string;
    export function readFileSync(path: string): Buffer;
    export function writeFileSync(path: string, data: string, encoding: 'utf8'): void;
    export function writeFileSync(path: string, data: Uint8Array): void;
    export function statSync(path: string): { isDirectory(): boolean; isFile(): boolean; size: number; mtimeMs: number };
    export function mkdirSync(path: string, options?: { recursive?: boolean }): void;
    export function mkdtempSync(prefix: string): string;
    export function rmSync(path: string, options?: { recursive?: boolean; force?: boolean }): void;
    export function readdirSync(path: string): string[];
    export function copyFileSync(source: string, destination: string): void;
    export function cpSync(
      source: string,
      destination: string,
      options?: { recursive?: boolean; filter?: (source: string, destination: string) => boolean }
    ): void;
    export function watch(
      filename: string,
      options: { recursive?: boolean },
      listener: (eventType: string, filename: string | null) => void
    ): FSWatcher;
  }
  export default fs;
}

declare module 'node:crypto' {
  interface Hash {
    update(data: string | Uint8Array): Hash;
    digest(encoding: 'hex' | 'base64'): string;
  }
  const crypto: {
    createHash(algorithm: string): Hash;
  };
  export default crypto;
}

declare module 'node:path' {
  const path: {
    resolve(...paths: string[]): string;
    join(...paths: string[]): string;
    dirname(p: string): string;
    normalize(p: string): string;
    relative(from: string, to: string): string;
    basename(p: string, ext?: string): string;
    extname(p: string): string;
    sep: string;
  };
  export default path;
}

declare module 'node:os' {
  const os: {
    tmpdir(): string;
    homedir(): string;
  };
  export default os;
}

declare module 'node:child_process' {
  export interface ChildProcess {
    stderr?: { on(event: 'data', cb: (chunk: Buffer) => void): void };
    stdout?: { on(event: 'data', cb: (chunk: Buffer) => void): void };
    on(event: 'exit', cb: (code: number | null) => void): void;
    on(event: 'error', cb: (err: Error) => void): void;
    kill(signal?: string): void;
  }
  export function spawn(
    command: string,
    args: readonly string[],
    options?: { stdio?: unknown }
  ): ChildProcess;
}

declare module 'node:url' {
  export function pathToFileURL(path: string): { href: string };
  export function fileURLToPath(url: string | URL): string;
}

declare module 'node:zlib' {
  const zlib: {
    deflateSync(buf: Uint8Array, options?: { level?: number }): Buffer;
    inflateSync(buf: Uint8Array): Buffer;
  };
  export default zlib;
}

declare module 'node:http' {
  namespace http {
    export interface IncomingMessage {
      method?: string;
      url?: string;
      on(event: 'data', cb: (chunk: Buffer) => void): void;
      on(event: 'end', cb: () => void): void;
      on(event: 'error', cb: (err: Error) => void): void;
      on(event: 'close', cb: () => void): void;
    }
    export interface ServerResponse {
      writeHead(status: number, headers?: Record<string, string>): void;
      write(chunk: string): boolean;
      end(body?: string | Uint8Array): void;
    }
    export interface Server {
      listen(port: number, host: string, cb?: () => void): void;
      address(): string | { port: number; address: string } | null;
      close(cb?: (err?: Error) => void): void;
    }
    export function createServer(
      handler: (req: IncomingMessage, res: ServerResponse) => void | Promise<void>
    ): Server;
  }
  export default http;
}

declare module 'node:test' {
  export interface TestContext {
    skip(message?: string): void;
  }
  export function before(fn: () => void | Promise<void>): void;
  export function after(fn: () => void | Promise<void>): void;
  export function describe(name: string, fn: () => void | Promise<void>): void;
  export function it(name: string, fn: (t: TestContext) => void | Promise<void>): void;
  export function it(
    name: string,
    options: { todo?: boolean | string; skip?: boolean | string },
    fn?: (t: TestContext) => void | Promise<void>
  ): void;
}

declare module 'node:assert/strict' {
  const assert: {
    equal<T>(actual: T, expected: T, message?: string): void;
    notEqual<T>(actual: T, expected: T, message?: string): void;
    deepEqual<T>(actual: T, expected: T, message?: string): void;
    notDeepEqual<T>(actual: T, expected: T, message?: string): void;
    ok(value: unknown, message?: string): asserts value;
    match(value: string, regex: RegExp, message?: string): void;
    doesNotMatch(value: string, regex: RegExp, message?: string): void;
    throws(fn: () => unknown, pattern?: unknown): void;
  };
  export default assert;
}

declare module 'node:vm' {
  const vm: {
    createContext<T extends object>(sandbox: T): T;
    runInContext(code: string, context: object): unknown;
  };
  export default vm;
}

declare module 'node:module' {
  /** Node ≥ 22.13: removes erasable TypeScript syntax (used to serve engine modules to browsers). */
  export function stripTypeScriptTypes(code: string, options?: { mode?: 'strip' | 'transform'; sourceMap?: boolean; sourceUrl?: string }): string;
}
