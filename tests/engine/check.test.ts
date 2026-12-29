import { describe, expect, it } from 'vitest';
import { chessLegalMoves, isKingAttacked, squareAttacked } from '../../src/engine/check';
import { at, destinations, position } from './helpers';

const attacked = (pieces: Record<string, string>) => isKingAttacked(position(pieces).board);
const legal = (pieces: Record<string, string>, patch = {}) => chessLegalMoves(position(pieces, patch));

describe('Q29: every kind of checkers capture gives check', () => {
  it('a plain jump', () => expect(attacked({ e4: 'K', f5: 'p' })).toBe(true));
  it('a suicide jump', () => expect(attacked({ e4: 'K', f5: 'p', d3: 'R' })).toBe(true));
  it('an off-board jump', () => expect(attacked({ a2: 'K', b3: 'p' })).toBe(true));
  it('a long stack jump over empty squares', () => expect(attacked({ e4: 'K', g6: 'pp' })).toBe(true));
  it('a sideways capture', () => expect(attacked({ d5: 'K', d6: 'kk' })).toBe(true));
  it('a later jump in a chain (review focus)', () => {
    expect(attacked({ c3: 'k', d4: 'P', f4: 'K' })).toBe(true);
    expect(attacked({ c3: 'k', f4: 'K' })).toBe(false);
  });
  it('a later jump that starts on a ring square (Q13)', () => {
    expect(attacked({ e6: 'ppk', g4: 'P', h1: 'K' })).toBe(true);
    expect(attacked({ e6: 'ppk', h1: 'K' })).toBe(false);
  });
});

describe('not check', () => {
  it('a jump that would start past the ring (Q14 as corrected 2026-12-28)', () => {
    expect(attacked({ b6: 'pp', a5: 'B', a1: 'K' })).toBe(false);
    expect(attacked({ b6: 'pp', a5: 'B', c3: 'K' })).toBe(false);
  });

  it('a friendly checker on the landing square blocks the jump', () => {
    expect(attacked({ e4: 'K', f5: 'p', d3: 'p' })).toBe(false);
  });
  it('a pawn cannot capture backwards', () => {
    expect(attacked({ e4: 'K', d3: 'p' })).toBe(false);
  });
  it('a lone king cannot capture sideways', () => {
    expect(attacked({ d5: 'K', d6: 'k' })).toBe(false);
  });
});

describe('legal chess moves', () => {
  it('refuses a move that walks into check', () => {
    const d = destinations(legal({ e1: 'K', d3: 'p' }), 'e1');
    expect(d).toContain('d2');
    expect(d).not.toContain('e2');
  });

  it('Q30: blocking the landing square does not end check', () => {
    const moves = legal({ e4: 'K', f5: 'p', a3: 'R' });
    expect(moves.some((m) => m.from === at('a3') && m.to === at('d3'))).toBe(false);
    expect(moves.some((m) => m.from === at('e4') && m.to === at('f5'))).toBe(true);
  });

  it('refuses castling through an attacked square', () => {
    const d = destinations(legal({ e1: 'K', h1: 'R', g2: 'p' }, { castling: { kingSide: true, queenSide: false } }), 'e1');
    expect(d).not.toContain('g1');
  });

  it('refuses castling out of check', () => {
    const d = destinations(legal({ e1: 'K', h1: 'R', f2: 'p' }, { castling: { kingSide: true, queenSide: false } }), 'e1');
    expect(d).not.toContain('g1');
  });

  it('allows castling when nothing is attacked', () => {
    const d = destinations(legal({ e1: 'K', h1: 'R', b6: 'p' }, { castling: { kingSide: true, queenSide: false } }), 'e1');
    expect(d).toContain('g1');
  });

  it('checkmate: the king cannot take the checker because he would move into check', () => {
    const pieces = { h1: 'K', g2: 'p', f3: 'p', f2: 'p', g3: 'k' };
    expect(attacked(pieces)).toBe(true);
    expect(legal(pieces)).toEqual([]);
  });

  it('squareAttacked answers for a hypothetical king on that square', () => {
    const b = position({ e1: 'K', g2: 'p' }).board;
    expect(squareAttacked(b, at('f1'))).toBe(true);
    expect(squareAttacked(b, at('d1'))).toBe(false);
  });
});
