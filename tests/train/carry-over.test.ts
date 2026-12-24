import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ENGINE_VERSION } from '../../src/net/game-logic';
import { carryOver, carryOverFolder } from '../../src/train/carry-over';
import { blob, decodeMoveBlob, type SelfPlayRecord } from '../../src/train/selfplay';
import { playTeacherGame } from '../../src/train/teacher';

const FIXTURES = join(__dirname, 'fixtures');

function fixture(name: string): SelfPlayRecord[] {
  return readFileSync(join(FIXTURES, name), 'utf8').split('\n').filter((l) => l.trim() !== '').map((l) => JSON.parse(l));
}

/** A fixture record as an older engine wrote it: the same game, stamped with engine version 1. */
function old(name = 'selfplay-sample.jsonl', index = 0): SelfPlayRecord {
  return { ...structuredClone(fixture(name)[index]), engineVersion: 1 };
}

let finishedGame: SelfPlayRecord | null = null;
/** A teacher game that ends on the board (not at the ply cap), found by trying seeds in order. */
function finished(): SelfPlayRecord {
  if (finishedGame === null) {
    for (let seed = 1; finishedGame === null; seed++) {
      const r = playTeacherGame({ seed, depth: 1, maxPlies: 400, easyPliesMax: 0 });
      if (r.result !== null) {
        finishedGame = r;
      }
    }
  }
  return { ...structuredClone(finishedGame), engineVersion: 1 };
}

/** The refusal as one line: its reason, and the ply where the difference is when there is one. */
function rejected(r: SelfPlayRecord): string {
  const v = carryOver(r);
  if (v.ok) {
    throw new Error('expected the record to be refused');
  }
  if (v.ply === undefined) {
    return v.reason;
  }
  return `${v.reason} at ply ${v.ply}`;
}

describe('carryOver', () => {
  it('restamps a self-play game whose every ply is the same under this engine, changing nothing else', () => {
    const r = old();
    const v = carryOver(r);
    expect(v.ok).toBe(true);
    if (v.ok) {
      expect(v.record.engineVersion).toBe(ENGINE_VERSION);
      expect({ ...v.record, engineVersion: 1 }).toEqual(r);
    }
  });

  it('restamps teacher games, including one adjudicated as a draw', () => {
    for (let i = 0; i < 3; i++) {
      const v = carryOver(old('teacher-sample.jsonl', i));
      expect(v.ok).toBe(true);
    }
  });

  it('restamps a game that ends on the board when it still ends the same way', () => {
    const r = finished();
    const v = carryOver(r);
    expect(v.ok).toBe(true);
    if (v.ok) {
      expect(v.record.result).toEqual(r.result);
    }
  }, 60_000);

  it('leaves a record already at this engine version as it is', () => {
    const r = fixture('selfplay-sample.jsonl')[0];
    const v = carryOver(r);
    expect(v.ok).toBe(true);
    if (v.ok) {
      expect(v.record).toEqual(r);
    }
  });

  it('does not change the record it was given', () => {
    const r = old();
    const before = JSON.stringify(r);
    carryOver(r);
    expect(JSON.stringify(r)).toBe(before);
  });

  it('refuses a game from a custom start, which it cannot replay', () => {
    expect(rejected({ ...old(), start: 'custom' })).toBe('the game is from a custom start');
  });

  it('refuses a record whose plies and moves differ in number', () => {
    const r = old();
    r.plies.pop();
    expect(rejected(r)).toBe('the plies and moves differ in number');
  });

  it('refuses a ply whose legal moves now number differently', () => {
    const r = old();
    r.plies[4].visits = r.plies[4].visits.slice(1);
    expect(rejected(r)).toBe('the legal moves differ at ply 5');
  });

  it('refuses a ply whose legal moves now differ in order, though they number the same', () => {
    const r = old();
    const ply = r.plies[4];
    const before = ply.moves;
    const m = decodeMoveBlob(ply.moves, ply.visits.length);
    const swap = (a: Int32Array | Float32Array, width: number) => {
      const first = a.slice(0, width);
      a.copyWithin(0, width, 2 * width);
      a.set(first, width);
    };
    swap(m.from, 1);
    swap(m.to, 1);
    swap(m.captured, 100);
    swap(m.kind, m.kind.length / m.count);
    swap(m.scalars, m.scalars.length / m.count);
    ply.moves = blob([m.from, m.to, m.captured, m.kind, m.scalars]);
    expect(ply.moves).not.toBe(before);
    expect(rejected(r)).toBe('the legal moves differ at ply 5');
  });

  it('refuses a ply whose position differs', () => {
    const r = old();
    r.plies[6].planes = r.plies[8].planes;
    expect(rejected(r)).toBe('the position differs at ply 7');
  });

  it('refuses a ply that names the wrong side to move', () => {
    const r = old();
    if (r.plies[2].side === 'chess') {
      r.plies[2].side = 'checkers';
    } else {
      r.plies[2].side = 'chess';
    }
    expect(rejected(r)).toBe('the side to move differs at ply 3');
  });

  it('refuses a ply whose chosen index is not the move played', () => {
    const r = old();
    const ply = r.plies[3];
    ply.chosen = (ply.chosen + 1) % ply.visits.length;
    expect(rejected(r)).toBe('the move played differs at ply 4');
  });

  it('refuses a ply whose chosen index is outside the legal list', () => {
    const r = old();
    r.plies[3].chosen = r.plies[3].visits.length;
    expect(rejected(r)).toBe('the move played differs at ply 4');
  });

  it('refuses a game whose recorded move is not the one chosen, even an illegal one', () => {
    const r = old();
    r.moves[3] = { ...r.moves[0] };
    expect(rejected(r)).toBe('the move played differs at ply 4');
  });

  it('refuses a capped game that claims an ending', () => {
    const r = old();
    r.result = { winner: 'chess', reason: 'checkmate' };
    expect(rejected(r)).toBe('the game ends differently');
  });

  it('refuses a finished game that now claims no ending or a different one', () => {
    const none = finished();
    none.result = null;
    expect(rejected(none)).toBe('the game ends differently');
    const other = finished();
    let flipped: SelfPlayRecord['result'] = { winner: 'chess', reason: 'checkmate' };
    if (other.result?.winner === 'chess') {
      flipped = { winner: 'checkers', reason: 'no-checkers-moves' };
    }
    other.result = flipped;
    expect(rejected(other)).toBe('the game ends differently');
  }, 60_000);

  it('refuses a game that goes on after it has ended', () => {
    const r = finished();
    r.plies.push(structuredClone(r.plies[r.plies.length - 1]));
    r.moves.push(structuredClone(r.moves[r.moves.length - 1]));
    expect(rejected(r)).toBe(`the game had already ended at ply ${r.plies.length}`);
  }, 60_000);
});

describe('carryOverFolder', () => {
  function folders(): { from: string; to: string } {
    const root = mkdtempSync(join(tmpdir(), 'carry-over-'));
    const from = join(root, 'from');
    mkdirSync(from);
    return { from, to: join(root, 'to') };
  }

  function lines(r: SelfPlayRecord[]): string {
    return r.map((x) => JSON.stringify(x)).join('\n') + '\n';
  }

  it('writes each file under its own name with only the games it carries over, and tallies the rest by reason', () => {
    const { from, to } = folders();
    const broken = old();
    broken.plies.pop();
    writeFileSync(join(from, 'shard-00.jsonl'), lines([old(), broken, old('teacher-sample.jsonl', 1)]));
    writeFileSync(join(from, 'shard-01.jsonl'), `\n${lines([old('teacher-sample.jsonl', 2)])}\n`);
    const summary = carryOverFolder(from, to);
    const kept0 = readFileSync(join(to, 'shard-00.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    expect(kept0).toHaveLength(2);
    expect(kept0.every((r: SelfPlayRecord) => r.engineVersion === ENGINE_VERSION)).toBe(true);
    expect(kept0[1].seed).toBe(old('teacher-sample.jsonl', 1).seed);
    expect(readFileSync(join(to, 'shard-01.jsonl'), 'utf8').trim().split('\n')).toHaveLength(1);
    expect(summary.games).toBe(4);
    expect(summary.kept).toBe(3);
    expect(summary.refused).toEqual({ 'the plies and moves differ in number': 1 });
    expect(summary.files).toEqual(['shard-00.jsonl', 'shard-01.jsonl']);
    expect(JSON.parse(readFileSync(join(to, 'carry-over.json'), 'utf8'))).toEqual(summary);
  });

  it('writes an empty file when no game in it carries over', () => {
    const { from, to } = folders();
    writeFileSync(join(from, 'shard-00.jsonl'), lines([{ ...old(), start: 'custom' }]));
    const summary = carryOverFolder(from, to);
    expect(readFileSync(join(to, 'shard-00.jsonl'), 'utf8')).toBe('');
    expect(summary.kept).toBe(0);
  });

  it('ignores files that are not .jsonl, such as progress and done markers', () => {
    const { from, to } = folders();
    writeFileSync(join(from, 'shard-00.jsonl'), lines([old()]));
    writeFileSync(join(from, 'shard-00.jsonl.done'), 'x');
    writeFileSync(join(from, 'plan.json'), '{}');
    const summary = carryOverFolder(from, to);
    expect(summary.files).toEqual(['shard-00.jsonl']);
    expect(existsSync(join(to, 'plan.json'))).toBe(false);
  });

  it('converts only the files named in `only`, and writes their summary under their names', () => {
    const { from, to } = folders();
    writeFileSync(join(from, 'shard-00.jsonl'), lines([old()]));
    writeFileSync(join(from, 'shard-01.jsonl'), lines([old()]));
    const summary = carryOverFolder(from, to, ['shard-01.jsonl']);
    expect(summary.files).toEqual(['shard-01.jsonl']);
    expect(existsSync(join(to, 'shard-00.jsonl'))).toBe(false);
    expect(existsSync(join(to, 'carry-over-shard-01.jsonl.json'))).toBe(true);
  });

  it('refuses a name in `only` that is not in the folder', () => {
    const { from, to } = folders();
    writeFileSync(join(from, 'shard-00.jsonl'), lines([old()]));
    expect(() => carryOverFolder(from, to, ['shard-09.jsonl'])).toThrow(/shard-09\.jsonl is not a \.jsonl file in/);
  });

  it('refuses to overwrite a file already in the target folder, writing nothing', () => {
    const { from, to } = folders();
    writeFileSync(join(from, 'shard-00.jsonl'), lines([old()]));
    writeFileSync(join(from, 'shard-01.jsonl'), lines([old()]));
    mkdirSync(to);
    writeFileSync(join(to, 'shard-01.jsonl'), 'keep me');
    expect(() => carryOverFolder(from, to)).toThrow(/shard-01\.jsonl already exists/);
    expect(existsSync(join(to, 'shard-00.jsonl'))).toBe(false);
    expect(readFileSync(join(to, 'shard-01.jsonl'), 'utf8')).toBe('keep me');
  });

  it('refuses a folder with no .jsonl files', () => {
    const { from, to } = folders();
    expect(() => carryOverFolder(from, to)).toThrow(/no \.jsonl files in/);
  });
});
