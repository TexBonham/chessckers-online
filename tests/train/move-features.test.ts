import { describe, expect, it } from 'vitest';
import { newGame, parseSquare } from '../../src/engine/board';
import { traceJump } from '../../src/engine/checkers';
import { legalMoves } from '../../src/engine/rules';
import type { JumpMove } from '../../src/engine/types';
import { MOVE_KINDS, MOVE_SCALARS, encodeMoves } from '../../src/train/move-features';
import { position } from '../engine/helpers';
import { busiestPosition, rookCapturePosition } from './positions';

const kindOf = (b: ReturnType<typeof encodeMoves>, row: number) =>
  MOVE_KINDS[b.kind.subarray(row * MOVE_KINDS.length, (row + 1) * MOVE_KINDS.length).indexOf(1)];
const scalar = (b: ReturnType<typeof encodeMoves>, row: number, name: string) =>
  b.scalars[row * MOVE_SCALARS.length + MOVE_SCALARS.indexOf(name as (typeof MOVE_SCALARS)[number])];
const captured = (b: ReturnType<typeof encodeMoves>, row: number) =>
  [...b.captured.subarray(row * 100, row * 100 + 100)].flatMap((v, i) => (v === 1 ? [i] : []));

describe('move features', () => {
  it('describes a chess move by its squares', () => {
    const s = newGame({ chessColour: 'white' });
    const m = legalMoves(s).find((x) => x.from === parseSquare('e2') && 'to' in x && x.to === parseSquare('e4'))!;
    const b = encodeMoves(s, [m]);
    expect([b.count, b.from[0], b.to[0]]).toEqual([1, parseSquare('e2'), parseSquare('e4')]);
    expect(kindOf(b, 0)).toBe('chess');
    expect(captured(b, 0)).toEqual([]);
  });

  it('describes a jump off the board by the square it returns to and every piece it takes', () => {
    const s = rookCapturePosition();
    const m = legalMoves(s).find((x): x is JumpMove => x.side === 'checkers' && x.kind === 'jump' && x.dist === 3 && x.dirs.join() === '3,2')!;
    const b = encodeMoves(s, [m]);
    expect(b.to[0]).toBe(parseSquare('h1'));
    expect(captured(b, 0)).toEqual([parseSquare('g4'), parseSquare('h1')].sort((a, c) => a - c));
    expect(kindOf(b, 0)).toBe('jump');
    expect(scalar(b, 0, 'chain')).toBeCloseTo(2 / 12);
    expect(scalar(b, 0, 'lifted')).toBeCloseTo(3 / 12);
    expect(scalar(b, 0, 'distance')).toBeCloseTo(3 / 12);
  });

  it('ends a suicide capture on the enemy it lands on', () => {
    const s = position({ c3: 'k', d4: 'P', e5: 'N', a8: 'K' }, { sideToMove: 'checkers', chessMovesLeft: 1 });
    const m = legalMoves(s).find((x): x is JumpMove => x.side === 'checkers' && x.kind === 'jump' && traceJump(s.board, x).end === 'suicide')!;
    expect(m).toBeDefined();
    const b = encodeMoves(s, [m]);
    expect(b.to[0]).toBe(parseSquare('e5'));
    expect(captured(b, 0)).toContain(parseSquare('d4'));
  });

  it('packs every legal move of the busiest position, rows in order', () => {
    const s = busiestPosition();
    const moves = legalMoves(s);
    expect(moves.length).toBeGreaterThan(40);
    const b = encodeMoves(s, moves);
    expect(b.count).toBe(moves.length);
    expect(b.from).toHaveLength(moves.length);
    expect(b.to).toHaveLength(moves.length);
    expect(b.captured).toHaveLength(moves.length * 100);
    expect(b.kind).toHaveLength(moves.length * MOVE_KINDS.length);
    expect(b.scalars).toHaveLength(moves.length * MOVE_SCALARS.length);
    moves.forEach((m, i) => expect(b.from[i]).toBe(m.from));
    for (let i = 0; i < moves.length; i++) {
      expect(b.kind.subarray(i * MOVE_KINDS.length, (i + 1) * MOVE_KINDS.length).reduce((t, v) => t + v, 0)).toBe(1);
    }
  });
});
