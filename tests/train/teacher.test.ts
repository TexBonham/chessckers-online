import { describe, expect, it } from 'vitest';
import { greedyMove } from '../../src/bot/bot';
import { seeded } from '../../src/bot/random';
import { EASY_SLACK } from '../../src/bot/registry';
import { searchMove } from '../../src/bot/search';
import { newGame } from '../../src/engine/board';
import { fastLegalMoves } from '../../src/engine/fast';
import { applyMove, movesEqual } from '../../src/engine/rules';
import type { GameState } from '../../src/engine/types';
import type { SelfPlayRecord } from '../../src/train/selfplay';
import { easyPlyCount, playTeacherGame, plySeed, resumePoint } from '../../src/train/teacher';
import { position } from '../engine/helpers';

const options = { seed: 1, depth: 2, maxPlies: 40, easyPliesMax: 8 };

function states(r: SelfPlayRecord, start: GameState): GameState[] {
  const out = [start];
  for (const m of r.moves) {
    out.push(applyMove(out[out.length - 1], m));
  }
  return out;
}

function marked(visits: number[]): number {
  return visits.indexOf(1);
}

describe('teacher games', { timeout: 30_000 }, () => {
  it('records a game that replays to its result, one ply per move, the first two plies chess', () => {
    const r = playTeacherGame(options);
    expect(r.plies).toHaveLength(r.moves.length);
    const all = states(r, newGame({ chessColour: 'white' }));
    const end = all[all.length - 1];
    expect(end.result).toEqual(r.result);
    if (r.result === null) {
      expect(r.moves).toHaveLength(options.maxPlies);
      expect(['chess', 'checkers', 'draw']).toContain(r.adjudicated);
    } else {
      expect(r.adjudicated).toBeNull();
    }
    expect(r.plies.slice(0, 2).map((p) => p.side)).toEqual(['chess', 'chess']);
    r.plies.forEach((p, i) => {
      expect(p.side).toBe(all[i].sideToMove);
    });
    expect(r).toMatchObject({ version: 1, model: 'search-depth-2', start: 'opening', seed: 1 });
  });

  it('marks the teacher move with one visit and plays Easy for the opening plies', () => {
    const r = playTeacherGame(options);
    const all = states(r, newGame({ chessColour: 'white' }));
    const easy = easyPlyCount(options.seed, options.easyPliesMax);
    expect(easy).toBeGreaterThan(0);
    r.plies.forEach((p, i) => {
      const s = all[i];
      const legal = fastLegalMoves(s);
      expect(p.visits).toHaveLength(legal.length);
      expect(p.visits.reduce((a, b) => a + b, 0)).toBe(1);
      expect(p.visits.every((v) => v === 0 || v === 1)).toBe(true);
      const teacher = searchMove(s, { timeMs: Number.MAX_SAFE_INTEGER, seed: plySeed(options.seed, i), maxDepth: options.depth }).move;
      expect(movesEqual(legal[marked(p.visits)], teacher)).toBe(true);
      expect(movesEqual(legal[p.chosen], r.moves[i])).toBe(true);
      if (i < easy) {
        const played = greedyMove(s, seeded(plySeed(options.seed, i)), EASY_SLACK);
        expect(movesEqual(r.moves[i], played)).toBe(true);
      } else {
        expect(p.chosen).toBe(marked(p.visits));
      }
    });
  });

  it('draws the Easy ply count from the seed, between 0 and the maximum', () => {
    const counts = new Set<number>();
    for (let seed = 0; seed < 200; seed++) {
      const n = easyPlyCount(seed, 8);
      expect(n).toBeGreaterThanOrEqual(0);
      expect(n).toBeLessThanOrEqual(8);
      expect(Number.isInteger(n)).toBe(true);
      expect(easyPlyCount(seed, 8)).toBe(n);
      counts.add(n);
    }
    expect(counts.size).toBe(9);
    expect(easyPlyCount(5, 0)).toBe(0);
  });

  it('plays only teacher moves when the Easy maximum is 0', () => {
    const r = playTeacherGame({ ...options, easyPliesMax: 0, maxPlies: 12 });
    r.plies.forEach((p) => {
      expect(p.chosen).toBe(marked(p.visits));
    });
  });

  it('plays the same game for the same seed and a different one for another', () => {
    const a = playTeacherGame({ ...options, maxPlies: 16 });
    const b = playTeacherGame({ ...options, maxPlies: 16 });
    const c = playTeacherGame({ ...options, maxPlies: 16, seed: 2 });
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    expect(a.moves.every((m, i) => movesEqual(m, c.moves[i]))).toBe(false);
  });

  it('stops after one ply from a mate-in-one start', () => {
    const start = position({ b7: 'K', h2: 'p' }, {
      sideToMove: 'chess', chessMovesLeft: 1, corners: { a1: true, h1: true, a8: false, h8: true },
    });
    const r = playTeacherGame({ ...options, easyPliesMax: 0, start });
    expect(r.moves).toHaveLength(1);
    expect(r.result).toEqual({ winner: 'chess', reason: 'four-corners' });
    expect(r.start).toBe('custom');
    expect(r.adjudicated).toBeNull();
  });

  it('adjudicates a game stopped at the ply cap', () => {
    const r = playTeacherGame({ ...options, maxPlies: 6 });
    expect(r.moves).toHaveLength(6);
    expect(r.result).toBeNull();
    expect(['chess', 'checkers', 'draw']).toContain(r.adjudicated);
  });
});

describe('resumePoint', () => {
  it('finds no records in an empty file', () => {
    expect(resumePoint('')).toEqual({ complete: 0, keep: '' });
  });

  it('counts whole lines and keeps the text unchanged', () => {
    const text = '{"a":1}\n{"a":2}\n{"a":3}\n';
    expect(resumePoint(text)).toEqual({ complete: 3, keep: text });
  });

  it('drops a partial last line', () => {
    expect(resumePoint('{"a":1}\n{"a":2}\n{"a":3}\n{"a":')).toEqual({ complete: 3, keep: '{"a":1}\n{"a":2}\n{"a":3}\n' });
  });

  it('treats a last line without its newline as partial, even if it parses', () => {
    expect(resumePoint('{"a":1}\n{"a":2}')).toEqual({ complete: 1, keep: '{"a":1}\n' });
  });

  it('ignores blank lines', () => {
    expect(resumePoint('{"a":1}\n\n{"a":2}\n\n')).toEqual({ complete: 2, keep: '{"a":1}\n\n{"a":2}\n\n' });
  });
});
