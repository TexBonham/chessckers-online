import { describe, expect, it } from 'vitest';
import { checkersMoves, checkersCaptureTargets, hasStandardCapture, traceJump, traceOrtho } from '../../src/engine/checkers';
import type { DiagDir, JumpMove, OrthoDir, OrthoMove } from '../../src/engine/types';
import { at, names, position } from './helpers';

const state = (pieces: Record<string, string>) => position(pieces, { sideToMove: 'checkers', chessMovesLeft: 1 });
const all = (pieces: Record<string, string>) => checkersMoves(state(pieces));
const jumps = (pieces: Record<string, string>, from: string) =>
  all(pieces).filter((m): m is JumpMove => m.kind === 'jump' && m.from === at(from));
const hasJump = (list: JumpMove[], dist: number, dirs: DiagDir[]) =>
  list.some((m) => m.dist === dist && m.dirs.join() === dirs.join());
const orthos = (pieces: Record<string, string>, from: string) =>
  all(pieces).filter((m): m is OrthoMove => m.kind === 'ortho' && m.from === at(from));
const hasOrtho = (list: OrthoMove[], count: number, dir: OrthoDir, dist: number) =>
  list.some((m) => m.count === count && m.dir === dir && m.dist === dist);
const jump = (from: string, dist: number, dirs: DiagDir[]): JumpMove => ({ side: 'checkers', kind: 'jump', from: at(from), dist, dirs });
const ortho = (from: string, count: number, dir: OrthoDir, dist: number, flips: number[]): OrthoMove =>
  ({ side: 'checkers', kind: 'ortho', from: at(from), count, dir, dist, flips });

// DIAG: 0 = up-right, 1 = up-left, 2 = down-left, 3 = down-right ("down" = toward rank 1)
// ORTHO: 0 = up, 1 = left, 2 = down, 3 = right

describe('standard captures and forcing', () => {
  it('a pawn jumps an adjacent enemy onto the empty square beyond', () => {
    const t = traceJump(state({ d5: 'p', c4: 'P' }).board, jump('d5', 1, [2]));
    expect(t.end).toBe('landed');
    expect(names([t.finalSq!])).toEqual(['b3']);
    expect(names(t.captured)).toEqual(['c4']);
  });

  it('Q9: when a standard capture exists, only captures are legal', () => {
    const list = all({ d5: 'p', c4: 'P' });
    expect(list.every((m) => m.kind === 'jump' || m.kind === 'ortho')).toBe(true);
    expect(list.length).toBeGreaterThan(0);
  });

  it('Q8: the forcing test uses the top piece alone', () => {
    expect(hasStandardCapture(state({ d4: 'kp', e5: 'P' }).board)).toBe(false);
    expect(hasStandardCapture(state({ d4: 'pk', e5: 'P' }).board)).toBe(true);
  });

  it('Q8: a forcing capture needs an empty on-board square beyond', () => {
    expect(hasStandardCapture(state({ d5: 'p', c4: 'P', b3: 'P' }).board)).toBe(false);
    expect(hasStandardCapture(state({ b3: 'p', a2: 'P' }).board)).toBe(false);
  });

  it('Q8: once forced, a stack may jump any distance', () => {
    const list = jumps({ d5: 'kkk', c4: 'P' }, 'd5');
    expect(hasJump(list, 1, [2])).toBe(true);
    expect(hasJump(list, 2, [2])).toBe(true);
    expect(hasJump(list, 3, [2])).toBe(true);
  });

  it('Q9: a forced capture may be answered by any capture elsewhere, including a suicide', () => {
    const list = all({ d5: 'p', c4: 'P', g5: 'p', f4: 'P', e3: 'N' });
    expect(list.some((m) => m.kind === 'jump' && m.from === at('g5'))).toBe(true);
    expect(list.some((m) => m.kind === 'step')).toBe(false);
  });

  it('Q10: pawns and pawn-topped stacks capture forward only', () => {
    expect(jumps({ d4: 'kp', e5: 'P' }, 'd4')).toEqual([]);
    expect(jumps({ d4: 'p', e5: 'P' }, 'd4')).toEqual([]);
    expect(hasJump(jumps({ d4: 'pk', e5: 'P' }, 'd4'), 1, [0])).toBe(true);
  });

  it('captures move the whole stack: no partial lift may capture', () => {
    expect(all({ d5: 'pp', c4: 'P' }).every((m) => m.kind !== 'step')).toBe(true);
  });
});

describe('suicide captures', () => {
  it('Q16/Q17: only the jumped piece and the jumping stack die; the piece on the landing square survives', () => {
    const t = traceJump(state({ d5: 'pk', c4: 'P', b3: 'R' }).board, jump('d5', 1, [2]));
    expect(t.end).toBe('suicide');
    expect(names(t.captured)).toEqual(['c4']);
    expect(t.finalSq).toBeNull();
  });

  it('suicide captures are legal but not forcing', () => {
    const list = all({ d5: 'p', c4: 'P', b3: 'R' });
    expect(hasJump(list.filter((m): m is JumpMove => m.kind === 'jump'), 1, [2])).toBe(true);
    expect(list.some((m) => m.kind === 'step')).toBe(true);
  });

  it('Q17: a friendly piece on the landing square blocks the capture (the knight is safe)', () => {
    expect(jumps({ d5: 'p', c4: 'N', b3: 'p' }, 'd5').filter((m) => m.dirs[0] === 2)).toEqual([]);
  });

  it('Q17: the piece on the landing square may be the chess king, which survives', () => {
    const t = traceJump(state({ d5: 'p', c4: 'P', b3: 'K' }).board, jump('d5', 1, [2]));
    expect(t.end).toBe('suicide');
    expect(names(t.captured)).toEqual(['c4']);
  });

  it('a 2-stack may jump one square or suicide-jump two', () => {
    const list = jumps({ d5: 'pp', c4: 'P', a2: 'B' }, 'd5');
    expect(hasJump(list, 1, [2])).toBe(true);
    expect(hasJump(list, 2, [2])).toBe(true);
    expect(traceJump(state({ d5: 'pp', c4: 'P', a2: 'B' }).board, jump('d5', 2, [2])).end).toBe('suicide');
  });
});

describe('off-board captures and transient squares', () => {
  it('Q15: a single checker may capture off the board and is pushed back to the last on-board square', () => {
    const t = traceJump(state({ b3: 'p', a2: 'P' }).board, jump('b3', 1, [2]));
    expect(t.end).toBe('returned');
    expect(names([t.finalSq!])).toEqual(['a2']);
  });

  it('clarification B: passing a back-rank square promotes, even when pushed back', () => {
    const t = traceJump(state({ b2: 'p', a1: 'R' }).board, jump('b2', 1, [2]));
    expect(t.promoted).toBe(true);
    expect(t.end).toBe('returned');
    expect(names([t.finalSq!])).toEqual(['a1']);
    expect(t.stack.every((p) => p.king)).toBe(true);
  });

  it('Q13: continuing from a transient square is optional', () => {
    const list = jumps({ b4: 'k', a3: 'P', a1: 'N' }, 'b4');
    expect(hasJump(list, 1, [2])).toBe(true);
    expect(hasJump(list, 1, [2, 3])).toBe(true);
  });

  it('Q14: landing beyond the transient ring returns at once; with nothing to take from there, the move ends', () => {
    const list = jumps({ b3: 'kk', a2: 'P', c1: 'P' }, 'b3');
    expect(hasJump(list, 2, [2])).toBe(true);
    expect(list.some((m) => m.dist === 2 && m.dirs.length > 1)).toBe(false);
    const t = traceJump(state({ b3: 'kk', a2: 'P' }).board, jump('b3', 2, [2]));
    expect(t.end).toBe('returned');
    expect(names([t.finalSq!])).toEqual(['a2']);
    expect(t.returns).toEqual([at('a2')]);
  });

  it('Q14 (revised 2026-12-15): the chain goes on from the return square like from any landing', () => {
    // b6 jumps a5 at distance 2, past the ring and back to a5. From a5, b4 is empty and the rook on c3 sits right
    // before the empty landing d2: a normal checkers capture at that distance, so the chain must go on (G).
    const pieces = { b6: 'pp', a5: 'B', c3: 'R' };
    const list = jumps(pieces, 'b6');
    expect(hasJump(list, 2, [2, 3])).toBe(true);
    expect(hasJump(list, 2, [2])).toBe(false);
    const t = traceJump(state(pieces).board, jump('b6', 2, [2, 3]));
    expect(t.end).toBe('landed');
    expect(names([t.finalSq!])).toEqual(['d2']);
    expect(names(t.captured)).toEqual(['a5', 'c3']);
    expect(t.landings).toEqual([{ f: -1, r: 3 }, { f: 4, r: 2 }]);
    expect(t.returns).toEqual([at('a5'), null]);
  });

  it('the reported position: back on a5, the 5-stack must take the rook on d2 at distance 3', () => {
    const pieces = {
      a8: 'p', b7: 'kp', d7: 'k', a6: 'p', e6: 'p', d5: 'p', b6: 'pppkp', h8: 'p', g7: 'k', h6: 'p',
      a5: 'B', c7: 'R', d2: 'R', a2: 'P', b3: 'P', f2: 'P', g2: 'P', h2: 'P', g4: 'Q', h1: 'K',
    };
    const list = jumps(pieces, 'b6');
    expect(hasJump(list, 3, [2])).toBe(false);
    expect(hasJump(list, 3, [2, 3])).toBe(true);
    // At distance 2 the same return has no capture of that shape from a5, so stopping there stays legal.
    expect(hasJump(list, 2, [2])).toBe(true);
  });

  it('Q15: the return square is the last on-board square passed on the final jump', () => {
    const t = traceJump(state({ c4: 'ppp', b3: 'P' }).board, jump('c4', 3, [2]));
    expect(t.end).toBe('returned');
    expect(names([t.finalSq!])).toEqual(['a2']);
  });
});

describe('long jumps and chains', () => {
  it('Q18: a long jump needs at least one enemy and may pass empty squares', () => {
    expect(hasJump(jumps({ f6: 'pp', e5: 'P' }, 'f6'), 2, [2])).toBe(true);
    expect(jumps({ f6: 'pp' }, 'f6')).toEqual([]);
  });

  it('Q18: a long jump captures every enemy it passes and never passes a friendly piece', () => {
    const t = traceJump(state({ f6: 'ppp', e5: 'P', d4: 'N' }).board, jump('f6', 2, [2]));
    expect(names(t.captured)).toEqual(['d4', 'e5']);
    expect(jumps({ f6: 'pp', e5: 'P', d4: 'p' }, 'f6').some((m) => m.dist === 2 && m.dirs[0] === 2)).toBe(false);
  });

  it('Q12: pieces are removed as they are jumped, so a chain may cross a square again (and its own start)', () => {
    const list = jumps({ c3: 'k', d4: 'P', f4: 'P', f2: 'P', d2: 'P' }, 'c3');
    expect(hasJump(list, 1, [0, 3, 2, 1])).toBe(true);
    const t = traceJump(state({ c3: 'k', d4: 'P', f4: 'P', f2: 'P', d2: 'P' }).board, jump('c3', 1, [0, 3, 2, 1]));
    expect(names(t.captured)).toEqual(['d2', 'd4', 'f2', 'f4']);
    expect(names([t.finalSq!])).toEqual(['c3']);
  });

  it('a chain must continue while a standard capture is available (forced continuation)', () => {
    const list = jumps({ c3: 'k', d4: 'P', f4: 'P', f2: 'P', d2: 'P' }, 'c3');
    expect(hasJump(list, 1, [0])).toBe(false);
    expect(hasJump(list, 1, [0, 3])).toBe(false);
  });

  it('Q12: a chain never reverses 180 degrees', () => {
    const list = jumps({ d4: 'kk', e5: 'P', c3: 'P', f6: 'P', b2: 'P' }, 'd4');
    for (const m of list) {
      for (let i = 1; i < m.dirs.length; i++) {
        expect((m.dirs[i - 1] + 2) % 4).not.toBe(m.dirs[i]);
      }
    }
  });

  it('clarification G (2026-12-15): at distance 2 the chain is forced when the enemy sits right before an empty landing', () => {
    // g7 jumps f6 and lands d4. From d4, c3 is empty and the pawn on b2 sits right before the empty a1.
    const list = jumps({ g7: 'pp', f6: 'P', b2: 'P' }, 'g7');
    expect(hasJump(list, 2, [2, 2])).toBe(true);
    expect(hasJump(list, 2, [2])).toBe(false);
  });

  it('Q21: once forced, the chain may go on in any direction the top piece allows at that distance', () => {
    // b2 forces the chain on from d4; the jump over e3 to g1 is not of that shape but is still a legal way on.
    const list = jumps({ g7: 'pp', f6: 'P', b2: 'P', e3: 'P' }, 'g7');
    expect(hasJump(list, 2, [2, 3])).toBe(true);
    expect(hasJump(list, 2, [2])).toBe(false);
  });

  it('clarification G (2026-12-15): an enemy one square further from the landing does not force the chain', () => {
    // From d4 at distance 2, c3 is adjacent but the landing a1 holds a rook: the way on is a suicide, not forced.
    const pieces = { g7: 'pp', f6: 'P', c3: 'P', a1: 'R' };
    const list = jumps(pieces, 'g7');
    expect(hasJump(list, 2, [2])).toBe(true);
    expect(hasJump(list, 2, [2, 2])).toBe(true);
    const t = traceJump(state(pieces).board, jump('g7', 2, [2, 2]));
    expect(t.end).toBe('suicide');
    expect(names(t.captured)).toEqual(['c3', 'f6']);
  });

  it('clarification G (2026-12-15): one square further from the landing after a return, and the chain may stop', () => {
    // Back on a5 at distance 2, the rook on b4 is two squares short of the landing d2.
    const list = jumps({ b6: 'pp', a5: 'B', b4: 'R' }, 'b6');
    expect(hasJump(list, 2, [2])).toBe(true);
    expect(hasJump(list, 2, [2, 3])).toBe(true);
  });

  it('clarification G (2026-12-15): a capture of that shape needs the squares before the enemy empty', () => {
    // From d4 at distance 2, c3 and b2 are both enemies: a legal double capture, but not a normal checkers one.
    const list = jumps({ g7: 'pp', f6: 'P', c3: 'P', b2: 'P' }, 'g7');
    expect(hasJump(list, 2, [2])).toBe(true);
    expect(hasJump(list, 2, [2, 2])).toBe(true);
  });

  it('Q29: a chain that reaches the king only from a return square still gives check', () => {
    expect(names(checkersCaptureTargets(state({ b6: 'pp', a5: 'B', c3: 'K' }).board))).toContain('c3');
  });

  it('Q21: continuations keep the first jump distance', () => {
    const list = jumps({ h8: 'kk', g7: 'P', d4: 'P' }, 'h8');
    expect(hasJump(list, 2, [2, 2])).toBe(true);
    expect(list.every((m) => m.dist === 1 || m.dist === 2)).toBe(true);
  });

  it('Q26: a pawn promoted mid-chain captures backwards for the rest of the chain', () => {
    const list = jumps({ e3: 'p', d2: 'P', b2: 'P' }, 'e3');
    expect(hasJump(list, 1, [2, 1])).toBe(true);
    expect(hasJump(list, 1, [2])).toBe(false);
    const t = traceJump(state({ e3: 'p', d2: 'P', b2: 'P' }).board, jump('e3', 1, [2, 1]));
    expect(t.promoted).toBe(true);
    expect(names([t.finalSq!])).toEqual(['a3']);
  });

  it('a stack whose top is promoted mid-chain promotes every pawn in it (clarification A)', () => {
    const t = traceJump(state({ e3: 'kpp', d2: 'P' }).board, jump('e3', 1, [2]));
    expect(t.stack.every((p) => p.king)).toBe(true);
  });

  it('Review focus: a stack near the edge may continue from a transient square or stop and be returned', () => {
    const pieces = { b4: 'kk', a3: 'P', a1: 'N' };
    const list = jumps(pieces, 'b4');
    expect(hasJump(list, 1, [2])).toBe(true);
    expect(hasJump(list, 1, [2, 3])).toBe(true);
    expect(hasJump(list, 2, [2])).toBe(true);
    const stop = traceJump(state(pieces).board, jump('b4', 1, [2]));
    expect(stop.end).toBe('returned');
    expect(names([stop.finalSq!])).toEqual(['a3']);
    const on = traceJump(state(pieces).board, jump('b4', 1, [2, 3]));
    expect(on.end).toBe('returned');
    expect(names([on.finalSq!])).toEqual(['a1']);
    expect(names(on.captured)).toEqual(['a1', 'a3']);
  });
});

describe('sideways (orthogonal) moves', () => {
  it('a lone king may de-promote to move one square in any orthogonal direction', () => {
    const list = orthos({ d4: 'k' }, 'd4');
    expect(list.map((m) => m.dir).sort()).toEqual([0, 1, 2, 3]);
    expect(list.every((m) => m.dist === 1 && m.flips.join() === '0')).toBe(true);
  });

  it('Q23: kings under a pawn may only move straight forward', () => {
    const list = orthos({ d4: 'kp' }, 'd4');
    expect(list.map((m) => m.dir)).toEqual([2]);
  });

  it('Q23: direction is set by the top piece before the flip', () => {
    const list = orthos({ d4: 'pk' }, 'd4').filter((m) => m.count === 2);
    expect(list.map((m) => m.dir).sort()).toEqual([0, 1, 2, 3]);
  });

  it('clarification E: a single king can never capture sideways', () => {
    expect(orthos({ d4: 'k', d3: 'P' }, 'd4').some((m) => m.dir === 2)).toBe(false);
  });

  it('Q24: sideways captures kill every jumped enemy and may be suicides (triple-king example, left)', () => {
    const p = { d4: 'kkk', c4: 'Q', b4: 'P' };
    const list = orthos(p, 'd4');
    expect(hasOrtho(list, 3, 1, 2)).toBe(true);
    expect(hasOrtho(list, 3, 1, 3)).toBe(true);
    expect(traceOrtho(state(p).board, ortho('d4', 3, 1, 2, [0, 1])).end).toBe('suicide');
    expect(names(traceOrtho(state(p).board, ortho('d4', 3, 1, 3, [0, 1, 2])).captured)).toEqual(['b4', 'c4']);
  });

  it('triple-king example, right: a capture onto or through an allied checker is impossible', () => {
    expect(orthos({ d4: 'kkk', e4: 'P', f4: 'p' }, 'd4').some((m) => m.dir === 3)).toBe(false);
  });

  it('Q25: triple-king example, forward: capture over empty squares, or a three-square suicide', () => {
    const p = { d4: 'kkk', d3: 'P', d1: 'N' };
    const list = orthos(p, 'd4');
    expect(hasOrtho(list, 3, 2, 2)).toBe(true);
    expect(hasOrtho(list, 3, 2, 3)).toBe(true);
    expect(traceOrtho(state(p).board, ortho('d4', 3, 2, 3, [0, 1, 2])).end).toBe('suicide');
  });

  it('triple-king example, back: further movement is blocked by an allied checker', () => {
    const list = orthos({ d4: 'kkk', d5: 'P', d7: 'p' }, 'd4');
    expect(hasOrtho(list, 3, 0, 2)).toBe(true);
    expect(hasOrtho(list, 3, 0, 3)).toBe(false);
  });

  it('Q25: a pawn-led stack may capture on its straight-forward sideways move', () => {
    expect(hasOrtho(orthos({ d5: 'kkp', d4: 'P' }, 'd5'), 3, 2, 2)).toBe(true);
  });

  it('Q24: a sideways capture may land off the board and is pushed back', () => {
    const t = traceOrtho(state({ b4: 'kk', a4: 'P' }).board, ortho('b4', 2, 1, 2, [0, 1]));
    expect(t.end).toBe('returned');
    expect(names([t.finalSq!])).toEqual(['a4']);
  });

  it('sideways captures need the whole stack; non-captures may destack and stack', () => {
    const list = orthos({ d4: 'pkk', d3: 'P' }, 'd4');
    expect(hasOrtho(list, 2, 2, 2)).toBe(false);
    expect(hasOrtho(list, 3, 2, 2)).toBe(true);
    expect(hasOrtho(orthos({ d4: 'k', d5: 'p' }, 'd4'), 1, 0, 1)).toBe(true);
  });

  it('non-capturing sideways moves never land on the transient ring or on an enemy', () => {
    expect(orthos({ a4: 'k' }, 'a4').some((m) => m.dir === 1)).toBe(false);
    expect(orthos({ d4: 'k', d5: 'P' }, 'd4').some((m) => m.dir === 0)).toBe(false);
  });

  it('defaults to flipping the bottom-most kings of the lifted group', () => {
    const m = orthos({ d4: 'kpk' }, 'd4').find((x) => x.count === 3 && x.dist === 1 && x.dir === 0)!;
    expect(m.flips).toEqual([0]);
  });
});

describe('checkersCaptureTargets', () => {
  it('includes pieces only reachable on a later jump of a chain', () => {
    const targets = checkersCaptureTargets(state({ c3: 'k', d4: 'P', f4: 'P', f2: 'K' }).board);
    expect(names(targets)).toEqual(['d4', 'f2', 'f4']);
  });

  it('includes suicide, off-board and sideways captures', () => {
    expect(names(checkersCaptureTargets(state({ d5: 'p', c4: 'K', b3: 'R' }).board))).toEqual(['c4']);
    expect(names(checkersCaptureTargets(state({ b3: 'p', a2: 'K' }).board))).toEqual(['a2']);
    expect(names(checkersCaptureTargets(state({ d4: 'kk', d3: 'K' }).board))).toEqual(['d3']);
  });
});
