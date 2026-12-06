import { describe, expect, it } from 'vitest';
import { chessPseudoMoves } from '../../src/engine/chess';
import { at, destinations, position } from './helpers';

const dests = (pieces: Record<string, string>, from: string, patch = {}) =>
  destinations(chessPseudoMoves(position(pieces, patch)), from);

describe('chess piece geometry', () => {
  it('knight in the middle has 8 moves', () => {
    expect(dests({ d4: 'N' }, 'd4')).toEqual(['b3', 'b5', 'c2', 'c6', 'e2', 'e6', 'f3', 'f5']);
  });

  it('knight in the corner never lands on transient squares', () => {
    expect(dests({ b1: 'N' }, 'b1')).toEqual(['a3', 'c3', 'd2']);
  });

  it('bishop, rook and queen slide on an open board', () => {
    expect(dests({ d4: 'B' }, 'd4')).toHaveLength(13);
    expect(dests({ a1: 'R' }, 'a1')).toHaveLength(14);
    expect(dests({ d4: 'Q' }, 'd4')).toHaveLength(27);
  });

  it('king moves one square and never onto the ring', () => {
    expect(dests({ e4: 'K' }, 'e4')).toHaveLength(8);
    expect(dests({ a1: 'K' }, 'a1')).toEqual(['a2', 'b1', 'b2']);
  });

  it('sliders stop at their own pieces', () => {
    expect(dests({ a1: 'R', a3: 'P', c1: 'N' }, 'a1')).toEqual(['a2', 'b1']);
  });

  it('Q11: a chess piece may land on a checkers stack (capturing it) but not slide past it', () => {
    expect(dests({ d1: 'R', d4: 'pkp' }, 'd1')).toEqual(
      ['a1', 'b1', 'c1', 'd2', 'd3', 'd4', 'e1', 'f1', 'g1', 'h1'],
    );
  });
});

describe('pawns', () => {
  it('moves one or two from rank 2, and only diagonally onto checkers', () => {
    expect(dests({ e2: 'P' }, 'e2')).toEqual(['e3', 'e4']);
    expect(dests({ e2: 'P', d3: 'p', f3: 'k' }, 'e2')).toEqual(['d3', 'e3', 'e4', 'f3']);
  });

  it('is blocked straight ahead by any piece and cannot capture forward', () => {
    expect(dests({ e2: 'P', e3: 'p' }, 'e2')).toEqual([]);
    expect(dests({ e2: 'P', e4: 'p' }, 'e2')).toEqual(['e3']);
  });

  it('moves one square from beyond rank 2', () => {
    expect(dests({ e3: 'P' }, 'e3')).toEqual(['e4']);
  });

  it('Q34: a reversed pawn moves and captures toward rank 1 and has no two-square move', () => {
    expect(dests({ e7: 'P!' }, 'e7')).toEqual(['e6']);
    expect(dests({ e5: 'P!', d4: 'p', f6: 'p' }, 'e5')).toEqual(['d4', 'e4']);
  });

  it('offers all five promotions when a pawn reaches rank 8', () => {
    const moves = chessPseudoMoves(position({ e7: 'P' })).filter((m) => m.from === at('e7'));
    expect(moves.map((m) => m.promotion).sort()).toEqual(['B', 'N', 'P', 'Q', 'R']);
  });

  it('Q34: offers all five promotions when a reversed pawn reaches rank 1', () => {
    const moves = chessPseudoMoves(position({ e2: 'P!' })).filter((m) => m.from === at('e2'));
    expect(moves.every((m) => m.to === at('e1'))).toBe(true);
    expect(moves.map((m) => m.promotion).sort()).toEqual(['B', 'N', 'P', 'Q', 'R']);
  });
});

describe('castling geometry', () => {
  const base = { e1: 'K', a1: 'R', h1: 'R' };
  it('offers both castles with rights and empty squares', () => {
    expect(dests(base, 'e1', { castling: { kingSide: true, queenSide: true } })).toEqual(
      expect.arrayContaining(['c1', 'g1']),
    );
  });

  it('needs the rights', () => {
    const d = dests(base, 'e1', { castling: { kingSide: false, queenSide: false } });
    expect(d).not.toContain('g1');
    expect(d).not.toContain('c1');
  });

  it('needs empty squares between king and rook', () => {
    const d = dests({ ...base, b1: 'N', g1: 'N' }, 'e1', { castling: { kingSide: true, queenSide: true } });
    expect(d).not.toContain('c1');
    expect(d).not.toContain('g1');
  });

  it('needs the rook still on its corner', () => {
    expect(dests({ e1: 'K' }, 'e1', { castling: { kingSide: true, queenSide: true } })).not.toContain('g1');
  });
});

describe('di passaggio (Q34 joke rule)', () => {
  it('lets a chess pawn that could capture onto the passed square take the checker there', () => {
    const patch = { diPassaggio: { passed: at('c7'), checker: at('d6') } };
    expect(dests({ b6: 'P', d6: 'p' }, 'b6', patch)).toEqual(['b7', 'c7']);
  });

  it('does nothing without a pending di passaggio', () => {
    expect(dests({ b6: 'P', d6: 'p' }, 'b6')).toEqual(['b7']);
  });

  it('works for a reversed pawn that could capture onto the passed square', () => {
    const patch = { diPassaggio: { passed: at('c7'), checker: at('d6') } };
    expect(dests({ b8: 'P!', d6: 'p' }, 'b8', patch)).toEqual(['b7', 'c7']);
  });
});
