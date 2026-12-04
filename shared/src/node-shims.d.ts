// Minimal ambient declarations for Node 22 built-ins so `tsc` builds with `typescript` as the sole devDependency.

declare var process: {
  cwd(): string;
  argv: string[];
  env: Record<string, string | undefined>;
};

declare class Buffer extends Uint8Array {
  static alloc(size: number): Buffer;
  static from(value: string | number[] | Uint8Array, encoding?: string): Buffer;
  static concat(list: readonly Uint8Array[]): Buffer;
  toString(encoding?: string): string;
  writeUInt32BE(value: number, offset: number): number;
}

declare module 'node:fs' {
  const fs: {
    existsSync(path: string): boolean;
    readFileSync(path: string, encoding: 'utf8'): string;
    writeFileSync(path: string, data: string, encoding: 'utf8'): void;
    mkdirSync(path: string, options?: { recursive?: boolean }): void;
    mkdtempSync(prefix: string): string;
    rmSync(path: string, options?: { recursive?: boolean; force?: boolean }): void;
  };
  export default fs;
}

declare module 'node:path' {
  const path: {
    resolve(...paths: string[]): string;
    join(...paths: string[]): string;
    dirname(p: string): string;
  };
  export default path;
}

declare module 'node:os' {
  const os: {
    tmpdir(): string;
  };
  export default os;
}

declare module 'node:url' {
  export function pathToFileURL(path: string): { href: string };
}

declare module 'node:zlib' {
  const zlib: {
    deflateSync(buf: Uint8Array): Buffer;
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
    }
    export interface ServerResponse {
      writeHead(status: number, headers?: Record<string, string>): void;
      end(body?: string): void;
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
  export function describe(name: string, fn: () => void | Promise<void>): void;
  export function it(name: string, fn: () => void | Promise<void>): void;
}

declare module 'node:assert/strict' {
  const assert: {
    equal<T>(actual: T, expected: T, message?: string): void;
    notEqual<T>(actual: T, expected: T, message?: string): void;
    deepEqual<T>(actual: T, expected: T, message?: string): void;
    notDeepEqual<T>(actual: T, expected: T, message?: string): void;
    ok(value: unknown, message?: string): asserts value;
    match(value: string, regex: RegExp, message?: string): void;
    throws(fn: () => unknown, pattern?: unknown): void;
  };
  export default assert;
}
