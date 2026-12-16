import { closeSync, existsSync, mkdtempSync, openSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { writeAtomic } from '../../src/train/atomic-file';

function folder(): string {
  return mkdtempSync(join(tmpdir(), 'atomic-'));
}

function failing(code: string): Error {
  const e = new Error(`${code}: busy`) as NodeJS.ErrnoException;
  e.code = code;
  return e;
}

/** A rename that fails with `code` the first `times` calls, then renames for real. */
function flaky(code: string, times: number): { rename: (from: string, to: string) => void; calls: () => number } {
  let calls = 0;
  return {
    rename: (from: string, to: string) => {
      calls += 1;
      if (calls <= times) {
        throw failing(code);
      }
      renameSync(from, to);
    },
    calls: () => calls,
  };
}

describe('writeAtomic', () => {
  it('writes a new file and leaves no temporary file behind', () => {
    const file = join(folder(), 'a.json');
    writeAtomic(file, 'hello\n');
    expect(readFileSync(file, 'utf8')).toBe('hello\n');
    expect(existsSync(`${file}.tmp`)).toBe(false);
  });

  it('replaces an existing file', () => {
    const file = join(folder(), 'a.json');
    writeFileSync(file, 'old');
    writeAtomic(file, 'new');
    expect(readFileSync(file, 'utf8')).toBe('new');
  });

  for (const code of ['EPERM', 'EBUSY', 'EACCES']) {
    it(`retries a rename that fails with ${code} and then succeeds`, () => {
      const file = join(folder(), 'a.json');
      writeFileSync(file, 'old');
      const r = flaky(code, 2);
      writeAtomic(file, 'new', { rename: r.rename, waitMs: 1 });
      expect(r.calls()).toBe(3);
      expect(readFileSync(file, 'utf8')).toBe('new');
      expect(existsSync(`${file}.tmp`)).toBe(false);
    });
  }

  it('gives up after the last attempt with the last error, keeping the old file', () => {
    const file = join(folder(), 'a.json');
    writeFileSync(file, 'old');
    const r = flaky('EPERM', 1000);
    expect(() => writeAtomic(file, 'new', { rename: r.rename, attempts: 4, waitMs: 1 })).toThrow(/EPERM/);
    expect(r.calls()).toBe(4);
    expect(readFileSync(file, 'utf8')).toBe('old');
  });

  it('succeeds on the very last attempt', () => {
    const file = join(folder(), 'a.json');
    const r = flaky('EPERM', 3);
    writeAtomic(file, 'new', { rename: r.rename, attempts: 4, waitMs: 1 });
    expect(r.calls()).toBe(4);
    expect(readFileSync(file, 'utf8')).toBe('new');
  });

  it('does not retry other errors', () => {
    const file = join(folder(), 'a.json');
    const r = flaky('ENOENT', 1000);
    expect(() => writeAtomic(file, 'new', { rename: r.rename, waitMs: 1 })).toThrow(/ENOENT/);
    expect(r.calls()).toBe(1);
  });

  it('does not retry an error without a code', () => {
    const file = join(folder(), 'a.json');
    let calls = 0;
    const rename = () => {
      calls += 1;
      throw new Error('plain');
    };
    expect(() => writeAtomic(file, 'new', { rename, waitMs: 1 })).toThrow('plain');
    expect(calls).toBe(1);
  });

  it('rejects fewer than one attempt', () => {
    const file = join(folder(), 'a.json');
    expect(() => writeAtomic(file, 'new', { attempts: 0 })).toThrow(/attempts/);
  });

  it.runIf(process.platform === 'win32')('rides out a reader that holds the file open while it is replaced', () => {
    const file = join(folder(), 'a.json');
    writeFileSync(file, 'old');
    const reader = openSync(file, 'r');
    let closed = false;
    const rename = (from: string, to: string) => {
      try {
        renameSync(from, to);
      } finally {
        if (!closed) {
          closeSync(reader);
          closed = true;
        }
      }
    };
    writeAtomic(file, 'new', { rename, waitMs: 1 });
    expect(readFileSync(file, 'utf8')).toBe('new');
  });

  it.runIf(process.platform === 'win32')('a plain rename over a file another handle holds open fails with EPERM (the bug)', () => {
    const dir = folder();
    const file = join(dir, 'a.json');
    writeFileSync(file, 'old');
    writeFileSync(`${file}.tmp`, 'new');
    const reader = openSync(file, 'r');
    try {
      expect(() => renameSync(`${file}.tmp`, file)).toThrow(/EPERM/);
    } finally {
      closeSync(reader);
    }
  });
});
