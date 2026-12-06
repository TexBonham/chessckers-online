import { describe, expect, it } from 'vitest';
import { applyRaw } from '../../src/engine/apply';
import type { DiagDir, GameState, Move, OrthoDir, PromotionChoice } from '../../src/engine/types';
import { at, position, stackAt } from './helpers';

const chess = (from: string, to: string, promotion?: PromotionChoice): Move =>
  ({ side: 'chess', from: at(from), to: at(to), ...(promotion ? { promotion } : {}) });
const step = (from: string, count: number, to: string): Move => ({ side: 'checkers', kind: 'step', from: at(from), count, to: at(to) });
const double = (from: string, to: string): Move => ({ side: 'checkers', kind: 'double', from: at(from), to: at(to) });
const jump = (from: string, dist: number, dirs: DiagDir[]): Move => ({ side: 'checkers', kind: 'jump', from: at(from), dist, dirs });
const ortho = (from: string, count: number, dir: OrthoDir, dist: number, flips: number[]): Move =>
  ({ side: 'checkers', kind: 'ortho', from: at(from), count, dir, dist, flips });
const run = (pieces: Record<string, string>, m: Move, patch: Partial<GameState> = {}) => applyRaw(position(pieces, patch), m);

describe('chess moves', () => {
  it('moves a piece and keeps the quiet count for a non-pawn non-capture', () => {
    const { state, resetsQuiet } = run({ g1: 'N' }, chess('g1', 'f3'));
    expect(stackAt(state, 'f3')).toBe('N');
    expect(stackAt(state, 'g1')).toBe('');
    expect(resetsQuiet).toBe(false);
  });

  it('Q11: capturing a stack removes the whole stack and resets the quiet count', () => {
    const { state, resetsQuiet } = run({ d1: 'R', d5: 'pkp' }, chess('d1', 'd5'));
    expect(stackAt(state, 'd5')).toBe('R');
    expect(resetsQuiet).toBe(true);
  });

  it('Q2: any chess pawn move resets the quiet count, reversed pawns included', () => {
    expect(run({ e2: 'P' }, chess('e2', 'e3')).resetsQuiet).toBe(true);
    expect(run({ e5: 'P!' }, chess('e5', 'e4')).resetsQuiet).toBe(true);
  });

  it('castles king side and queen side, moving the rook', () => {
    const rights = { castling: { kingSide: true, queenSide: true } };
    const k = run({ e1: 'K', h1: 'R', a1: 'R' }, chess('e1', 'g1'), rights).state;
    expect([stackAt(k, 'g1'), stackAt(k, 'f1'), stackAt(k, 'h1')]).toEqual(['K', 'R', '']);
    expect(k.castling).toEqual({ kingSide: false, queenSide: false });
    const q = run({ e1: 'K', h1: 'R', a1: 'R' }, chess('e1', 'c1'), rights).state;
    expect([stackAt(q, 'c1'), stackAt(q, 'd1'), stackAt(q, 'a1')]).toEqual(['K', 'R', '']);
  });

  it('moving a rook off its corner removes that castling right only', () => {
    const s = run({ e1: 'K', h1: 'R', a1: 'R' }, chess('h1', 'h4'), { castling: { kingSide: true, queenSide: true } }).state;
    expect(s.castling).toEqual({ kingSide: false, queenSide: true });
  });

  it('promotes a pawn to the chosen piece', () => {
    expect(stackAt(run({ e7: 'P' }, chess('e7', 'e8', 'Q')).state, 'e8')).toBe('Q');
  });

  it('Q34: promoting to P flips the pawn to the opposite orientation, and back again', () => {
    expect(stackAt(run({ e7: 'P' }, chess('e7', 'e8', 'P')).state, 'e8')).toBe('P!');
    expect(stackAt(run({ e2: 'P!' }, chess('e2', 'e1', 'P')).state, 'e1')).toBe('P');
  });

  it('Q34: di passaggio removes the checker that made the two-square move', () => {
    const { state, resetsQuiet } = run({ b6: 'P', d6: 'p' }, chess('b6', 'c7'), { diPassaggio: { passed: at('c7'), checker: at('d6') } });
    expect(stackAt(state, 'c7')).toBe('P');
    expect(stackAt(state, 'd6')).toBe('');
    expect(resetsQuiet).toBe(true);
    expect(state.diPassaggio).toBeNull();
  });

  it('any chess move clears a pending di passaggio', () => {
    const { state } = run({ g1: 'N', d6: 'p' }, chess('g1', 'f3'), { diPassaggio: { passed: at('c7'), checker: at('d6') } });
    expect(state.diPassaggio).toBeNull();
  });

  it('Q1: the king landing on a corner records the visit', () => {
    const { state } = run({ g2: 'K' }, chess('g2', 'h1'));
    expect(state.corners).toEqual({ a1: false, h1: true, a8: false, h8: false });
  });
});

describe('checkers moves', () => {
  it('a step moves the lifted group and leaves the rest', () => {
    const { state, resetsQuiet } = run({ d5: 'kpk' }, step('d5', 2, 'b3'));
    expect(stackAt(state, 'd5')).toBe('k');
    expect(stackAt(state, 'b3')).toBe('pk');
    expect(resetsQuiet).toBe(false);
  });

  it('stacking puts the moving pieces on top', () => {
    const { state } = run({ d5: 'k', c4: 'pp' }, step('d5', 1, 'c4'));
    expect(stackAt(state, 'c4')).toBe('ppk');
    expect(stackAt(state, 'd5')).toBe('');
  });

  it('Q2: reaching rank 1 promotes the moving pawns without resetting the quiet count', () => {
    const { state, resetsQuiet } = run({ c2: 'pp' }, step('c2', 2, 'b1'));
    expect(stackAt(state, 'b1')).toBe('kk');
    expect(resetsQuiet).toBe(false);
  });

  it('Q28: landing on a stranded stack does not promote the pawns underneath', () => {
    const { state } = run({ c2: 'k', b1: 'pp' }, step('c2', 1, 'b1'));
    expect(stackAt(state, 'b1')).toBe('ppk');
  });

  it('a double move onto an empty square opens di passaggio for chess', () => {
    const { state } = run({ b8: 'p' }, double('b8', 'd6'));
    expect(stackAt(state, 'd6')).toBe('p');
    expect(state.diPassaggio).toEqual({ passed: at('c7'), checker: at('d6') });
  });

  it('a double move that stacks does not open di passaggio', () => {
    const { state } = run({ b8: 'p', d6: 'k' }, double('b8', 'd6'));
    expect(stackAt(state, 'd6')).toBe('kp');
    expect(state.diPassaggio).toBeNull();
  });

  it('a jump removes the captured pieces, lands the stack and resets the quiet count', () => {
    const { state, resetsQuiet } = run({ f6: 'ppp', e5: 'P', d4: 'N' }, jump('f6', 2, [2]));
    expect([stackAt(state, 'e5'), stackAt(state, 'd4'), stackAt(state, 'f6')]).toEqual(['', '', '']);
    expect(stackAt(state, 'c3')).toBe('ppp');
    expect(resetsQuiet).toBe(true);
  });

  it('Q16: a suicide kills the whole stack and the jumped piece, not the landing piece', () => {
    const { state } = run({ d5: 'pk', c4: 'P', b3: 'R' }, jump('d5', 1, [2]));
    expect([stackAt(state, 'd5'), stackAt(state, 'c4'), stackAt(state, 'b3')]).toEqual(['', '', 'R']);
  });

  it('clarification B: a stack pushed back after passing rank 1 arrives promoted', () => {
    const { state } = run({ b2: 'pp', a1: 'R' }, jump('b2', 1, [2]));
    expect(stackAt(state, 'a1')).toBe('kk');
  });

  it('Q27: a sideways move flips the chosen kings and nothing promotes, even on rank 1', () => {
    const { state, resetsQuiet } = run({ d2: 'k' }, ortho('d2', 1, 2, 1, [0]));
    expect(stackAt(state, 'd1')).toBe('p');
    expect(resetsQuiet).toBe(false);
  });

  it('a sideways move may flip any kings in the lifted group, not just the bottom one', () => {
    const { state } = run({ d4: 'kkk' }, ortho('d4', 3, 0, 1, [2]));
    expect(stackAt(state, 'd5')).toBe('kkp');
  });

  it('a sideways capture removes every jumped enemy and resets the quiet count', () => {
    const { state, resetsQuiet } = run({ d4: 'kkk', c4: 'Q', b4: 'P' }, ortho('d4', 3, 1, 3, [0, 1, 2]));
    expect([stackAt(state, 'c4'), stackAt(state, 'b4'), stackAt(state, 'a4')]).toEqual(['', '', 'ppp']);
    expect(resetsQuiet).toBe(true);
  });

  it('a sideways suicide kills the stack; a sideways capture off the board is pushed back', () => {
    expect(stackAt(run({ d4: 'kkk', c4: 'Q', b4: 'P' }, ortho('d4', 3, 1, 2, [0, 1])).state, 'b4')).toBe('P');
    expect(stackAt(run({ d4: 'kkk', c4: 'Q', b4: 'P' }, ortho('d4', 3, 1, 2, [0, 1])).state, 'd4')).toBe('');
    expect(stackAt(run({ b4: 'kk', a4: 'P' }, ortho('b4', 2, 1, 2, [0, 1])).state, 'a4')).toBe('pp');
  });
});
