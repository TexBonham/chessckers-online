import { describe, expect, it } from 'vitest';
import { checkersMoves } from '../../src/engine/checkers';
import type { CheckersMove, StepMove } from '../../src/engine/types';
import { at, names, position } from './helpers';

const moves = (pieces: Record<string, string>) => checkersMoves(position(pieces, { sideToMove: 'checkers', chessMovesLeft: 1 }));
const steps = (pieces: Record<string, string>, from: string, count?: number) =>
  names(
    new Set(
      moves(pieces)
        .filter((m): m is StepMove => m.kind === 'step' && m.from === at(from) && (count === undefined || m.count === count))
        .map((m) => m.to),
    ),
  );
const doubles = (pieces: Record<string, string>, from: string) =>
  names(moves(pieces).filter((m): m is Extract<CheckersMove, { kind: 'double' }> => m.kind === 'double' && m.from === at(from)).map((m) => m.to));

describe('single checkers', () => {
  it('a pawn steps one square diagonally toward rank 1', () => {
    expect(steps({ d5: 'p' }, 'd5')).toEqual(['c4', 'e4']);
  });

  it('a king steps one square diagonally both ways', () => {
    expect(steps({ d5: 'k' }, 'd5')).toEqual(['c4', 'c6', 'e4', 'e6']);
  });

  it('never steps onto an enemy piece or the transient ring', () => {
    // b3 is occupied so the knight is not a forcing capture
    expect(steps({ d5: 'p', c4: 'N', b3: 'R' }, 'd5')).toEqual(['e4']);
    expect(steps({ a2: 'p' }, 'a2')).toEqual(['b1']);
  });
});

describe('stacks', () => {
  it('Q19: a 2-stack moves one or two squares along an empty path', () => {
    expect(steps({ d5: 'pp' }, 'd5', 2)).toEqual(['b3', 'c4', 'e4', 'f3']);
  });

  it('Q19: a stack may stop on a friendly stack anywhere in range but not move past it', () => {
    expect(steps({ e6: 'ppp', c4: 'p' }, 'e6', 3)).toEqual(['c4', 'd5', 'f5', 'g4', 'h3']);
  });

  it('Q19: a stack cannot pass an enemy piece without capturing', () => {
    expect(steps({ e6: 'ppp', d5: 'P', c4: 'R' }, 'e6', 3)).toEqual(['f5', 'g4', 'h3']);
  });

  it('Q20: k pieces lifted off the top move as a k-stack captained by their own top piece', () => {
    expect(steps({ d5: 'kp' }, 'd5', 1)).toEqual(['c4', 'e4']);
    expect(steps({ d5: 'pk' }, 'd5', 1)).toEqual(['c4', 'c6', 'e4', 'e6']);
    expect(steps({ d5: 'pk' }, 'd5', 2)).toEqual(['b3', 'b7', 'c4', 'c6', 'e4', 'e6', 'f3', 'f7']);
  });

  it('a pawn-topped stack only moves forward, even with kings underneath', () => {
    expect(steps({ d5: 'kkp' }, 'd5', 3)).toEqual(['a2', 'b3', 'c4', 'e4', 'f3', 'g2']);
  });
});

describe('back-rank two-square move', () => {
  it('Q22: a single pawn on rank 8 may move two squares diagonally forward', () => {
    expect(doubles({ b8: 'p' }, 'b8')).toEqual(['d6']);
  });

  it('Q22: it cannot pass over any piece', () => {
    expect(doubles({ b8: 'p', c7: 'p' }, 'b8')).toEqual([]);
    expect(doubles({ b8: 'p', c7: 'P' }, 'b8')).toEqual([]);
  });

  it('Q22: it may end on a friendly piece (stacking)', () => {
    expect(doubles({ b8: 'p', d6: 'p' }, 'b8')).toEqual(['d6']);
  });

  it('Q22: it is for single pawns only — not kings, not off rank 8, but a pawn lifted off a stack top counts', () => {
    expect(doubles({ b8: 'k' }, 'b8')).toEqual([]);
    expect(doubles({ b7: 'p' }, 'b7')).toEqual([]);
    expect(doubles({ b8: 'kp' }, 'b8')).toEqual(['d6']);
  });
});
