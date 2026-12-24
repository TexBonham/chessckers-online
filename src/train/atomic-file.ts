import { renameSync, writeFileSync } from 'node:fs';

export interface AtomicOptions {
  rename?: (from: string, to: string) => void;
  attempts?: number;
  waitMs?: number;
}

// Windows refuses to rename over a file another process has open (a status reader, an indexer, antivirus) with
// EPERM, EBUSY or EACCES. The reader lets go within milliseconds, so those are waited out instead of crashing a run.
const BUSY = new Set(['EPERM', 'EBUSY', 'EACCES']);

function sleep(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/** Writes `text` to `file` through `<file>.tmp` and a rename, so readers never see a half-written file. */
export function writeAtomic(file: string, text: string, options: AtomicOptions = {}): void {
  const rename = options.rename ?? renameSync;
  const attempts = options.attempts ?? 40;
  const waitMs = options.waitMs ?? 50;
  if (!(attempts >= 1)) {
    throw new Error(`writeAtomic: attempts must be at least 1, got ${attempts}`);
  }
  writeFileSync(`${file}.tmp`, text);
  for (let attempt = 1; ; attempt++) {
    try {
      rename(`${file}.tmp`, file);
      return;
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (attempt >= attempts || code === undefined || !BUSY.has(code)) {
        throw e;
      }
      sleep(waitMs);
    }
  }
}
