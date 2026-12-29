import { describe, expect, it } from 'vitest';
import { checkersMoves, checkersCaptureTargets, hasStandardCapture, traceJump, traceOrtho } from '../../src/engine/checkers';
import { decodePosition } from '../../src/engine/position-code';
import { applyMove, legalMoves } from '../../src/engine/rules';
import type { DiagDir, JumpMove, OrthoDir, OrthoMove } from '../../src/engine/types';
import { IllegalMoveError } from '../../src/engine/types';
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
  });

  it('Q14 (corrected 2026-12-28): a landing past the ring ends the chain, back on the last board square passed', () => {
    // b6 jumps a5 at distance 2 and lands past the ring at (-1, 3). The rook on a1 would be in reach from there, but a
    // chain never goes on from past the ring: the stack comes back to a5.
    const pieces = { b6: 'pp', a5: 'B', a1: 'R' };
    const list = jumps(pieces, 'b6');
    expect(hasJump(list, 2, [2])).toBe(true);
    expect(hasJump(list, 2, [2, 3])).toBe(false);
    const t = traceJump(state(pieces).board, jump('b6', 2, [2]));
    expect(t.end).toBe('returned');
    expect(names([t.finalSq!])).toEqual(['a5']);
    expect(names(t.captured)).toEqual(['a5']);
    expect(() => traceJump(state(pieces).board, jump('b6', 2, [2, 3]))).toThrow(IllegalMoveError);
  });

  it('Q14 (corrected 2026-12-28): nor does the chain go on from the return square', () => {
    // Back on a5 the rook on c3 would be in reach, but the move has ended.
    const list = jumps({ b6: 'pp', a5: 'B', c3: 'R' }, 'b6');
    expect(hasJump(list, 2, [2, 3])).toBe(false);
    expect(hasJump(list, 2, [2])).toBe(true);
  });

  it('Q14 (corrected 2026-12-28): no chain goes on from past the ring, even to a capture of normal shape', () => {
    // b7 jumps a6 and lands at (-1, 4); from there z3 is empty and the pawn on a2 sits right before the empty b1.
    const list = jumps({ b7: 'pp', a6: 'B', a2: 'P' }, 'b7');
    expect(hasJump(list, 2, [2])).toBe(true);
    expect(hasJump(list, 2, [2, 3])).toBe(false);
  });

  it('Q13: a chain still goes on from a ring square, and may then land past the ring', () => {
    // e6 jumps g4 at distance 3 to the ring square i2, then over the rook on h1 past the ring, back to h1.
    const pieces = { e6: 'ppk', g4: 'P', h1: 'R' };
    const list = jumps(pieces, 'e6');
    expect(hasJump(list, 3, [3])).toBe(true);
    expect(hasJump(list, 3, [3, 2])).toBe(true);
    const t = traceJump(state(pieces).board, jump('e6', 3, [3, 2]));
    expect(t.end).toBe('returned');
    expect(names([t.finalSq!])).toEqual(['h1']);
  });

  it('the position reported on 2026-12-28: after h4-h5 the 3-stack on g6 cannot go on from past the ring', () => {
    const code = 'ck1/10.1(rp)(bp)(rp)(bp)(rp)(bp)1(bp)1.1(bp)(rk)(bk)(rp)(bp)(rk)(bk)2.1(rp)(bp)(rp)(bp)(rp)(bp)(rprprp)(bp)1.10.8P1.4PB4.1PPP1PPP2.1RN1QKBNR1.10/c/1/KQ/-/1/4/-/w/0';
    const start = decodePosition(code);
    const push = legalMoves(start).find((m) => m.side === 'chess' && m.from === at('h4') && m.to === at('h5'))!;
    const s = applyMove(start, push);
    const fromG6 = legalMoves(s).filter((m): m is JumpMove => m.side === 'checkers' && m.kind === 'jump' && m.from === at('g6'));
    expect(fromG6.some((m) => m.dist === 2 && m.dirs.join() === '3')).toBe(true);
    expect(fromG6.some((m) => m.dist === 2 && m.dirs.join() === '3,2,1')).toBe(false);
    expect(fromG6.some((m) => m.dist === 2 && m.dirs.join() === '3,2')).toBe(false);
    for (const m of legalMoves(s)) {
      if (m.side === 'checkers' && m.kind === 'jump') {
        const t = traceJump(s.board, m);
        const pastRing = t.landings.slice(0, -1).some((l) => l.f < 0 || l.f > 9 || l.r < 0 || l.r > 9);
        expect(pastRing).toBe(false);
      }
    }
    const back = traceJump(s.board, fromG6.find((m) => m.dist === 2 && m.dirs.join() === '3')!);
    expect(names([back.finalSq!])).toEqual(['h5']);
  });

  it('the position reported on 2026-12-17: the 3-stack takes only the pawn on a4', () => {
    const pieces = {
      a8: 'p', b8: 'p', c8: 'p', d8: 'p', f8: 'p', g8: 'p', h8: 'p',
      b7: 'k', c7: 'k', e7: 'k', f7: 'k', h7: 'p',
      a6: 'p', b6: 'pp', c6: 'ppp', f6: 'p', g6: 'p',
      a4: 'P', c4: 'B', c3: 'N', b2: 'P', c2: 'P', g2: 'P', h2: 'P', a1: 'R', d1: 'Q', e1: 'K', g1: 'R',
    };
    const s = state(pieces);
    const list = jumps(pieces, 'c6');
    expect(hasJump(list, 3, [2])).toBe(true);
    expect(hasJump(list, 3, [2, 3, 0])).toBe(false);
    expect(list.some((m) => traceJump(s.board, m).finalSq === at('h3'))).toBe(false);
  });

  it('the position reported on 2026-12-15: past the ring, the rook on d2 is out of reach (Q14 as corrected 2026-12-28)', () => {
    const pieces = {
      a8: 'p', b7: 'kp', d7: 'k', a6: 'p', e6: 'p', d5: 'p', b6: 'pppkp', h8: 'p', g7: 'k', h6: 'p',
      a5: 'B', c7: 'R', d2: 'R', a2: 'P', b3: 'P', f2: 'P', g2: 'P', h2: 'P', g4: 'Q', h1: 'K',
    };
    const list = jumps(pieces, 'b6');
    expect(hasJump(list, 3, [2])).toBe(true);
    expect(hasJump(list, 3, [2, 3])).toBe(false);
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

  it('clarification G (corrected 2026-12-19): an enemy two squares away does not force the chain', () => {
    // g7 jumps f6 and lands d4. From d4, c3 is empty and the pawn on b2 sits right before the empty a1.
    const list = jumps({ g7: 'pp', f6: 'P', b2: 'P' }, 'g7');
    expect(hasJump(list, 2, [2])).toBe(true);
    expect(hasJump(list, 2, [2, 2])).toBe(true);
  });

  it('clarification G (corrected 2026-12-19): at distance 2 an enemy right beside the stack with an empty board square behind it forces the chain', () => {
    // From d4, the pawn on c3 is beside the stack and b2 is empty: the chain must go on, over c3 and b2 to a1.
    const list = jumps({ g7: 'pp', f6: 'P', c3: 'P' }, 'g7');
    expect(hasJump(list, 2, [2])).toBe(false);
    expect(hasJump(list, 2, [2, 2])).toBe(true);
  });

  it('Q21: once forced, the chain may go on in any direction the top piece allows at that distance', () => {
    // e3 forces the chain on from d4; the jump over b2 to a1 is not of that shape but is still a legal way on.
    const list = jumps({ g7: 'pp', f6: 'P', b2: 'P', e3: 'P' }, 'g7');
    expect(hasJump(list, 2, [2, 3])).toBe(true);
    expect(hasJump(list, 2, [2, 2])).toBe(true);
    expect(hasJump(list, 2, [2])).toBe(false);
  });

  it('clarification G (corrected 2026-12-19): the forced jump at the locked distance may be a suicide', () => {
    // From d4, c3 is beside the stack and b2 is empty, but the distance-2 landing a1 holds a rook.
    const pieces = { g7: 'pp', f6: 'P', c3: 'P', a1: 'R' };
    const list = jumps(pieces, 'g7');
    expect(hasJump(list, 2, [2])).toBe(false);
    expect(hasJump(list, 2, [2, 2])).toBe(true);
    const t = traceJump(state(pieces).board, jump('g7', 2, [2, 2]));
    expect(t.end).toBe('suicide');
    expect(names(t.captured)).toEqual(['c3', 'f6']);
  });

  it('clarification G (corrected 2026-12-19): a friendly piece on the locked-distance landing lets the chain end', () => {
    // From d4, c3 is beside the stack and b2 is empty, but a1 holds a checker: there is no jump to be forced into.
    const list = jumps({ g7: 'pp', f6: 'P', c3: 'P', a1: 'p' }, 'g7');
    expect(hasJump(list, 2, [2])).toBe(true);
    expect(hasJump(list, 2, [2, 2])).toBe(false);
  });

  it('clarification G (corrected 2026-12-19): the square behind the enemy must be empty', () => {
    // From d4, c3 and b2 are both enemies: a legal double capture, but not a normal checkers one.
    const list = jumps({ g7: 'pp', f6: 'P', c3: 'P', b2: 'P' }, 'g7');
    expect(hasJump(list, 2, [2])).toBe(true);
    expect(hasJump(list, 2, [2, 2])).toBe(true);
  });

  it('clarification G (corrected 2026-12-19): the square behind the enemy must be on the board', () => {
    // e7 jumps d6 and lands b4. From b4, a3 is beside the stack but z2 behind it is the ring: not forced.
    const list = jumps({ e7: 'pp', d6: 'P', a3: 'P' }, 'e7');
    expect(hasJump(list, 2, [2])).toBe(true);
    expect(hasJump(list, 2, [2, 2])).toBe(true);
  });

  it('Q29 (corrected 2026-12-28): no chain reaches the king from past the ring, but one may from a ring square', () => {
    expect(names(checkersCaptureTargets(state({ b6: 'pp', a5: 'B', a1: 'K' }).board))).not.toContain('a1');
    expect(names(checkersCaptureTargets(state({ b6: 'pp', a5: 'B', c3: 'K' }).board))).not.toContain('c3');
    expect(names(checkersCaptureTargets(state({ e6: 'ppk', g4: 'P', h1: 'K' }).board))).toContain('h1');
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
