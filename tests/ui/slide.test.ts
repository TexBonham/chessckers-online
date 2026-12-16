import { describe, expect, it } from 'vitest';
import { newGame, parseSquare, fileOf, rankOf } from '../../src/engine/board';
import type { DiagDir, Move, OrthoDir } from '../../src/engine/types';
import { pointAlong, slideFor } from '../../src/ui/slide';
import { at, position } from '../engine/helpers';

const checkersTurn = { sideToMove: 'checkers' as const, chessMovesLeft: 1 as const };
const chessTurn = { sideToMove: 'chess' as const, chessMovesLeft: 1 as const };
const p = (name: string) => ({ f: fileOf(parseSquare(name)), r: rankOf(parseSquare(name)) });
const jump = (from: string, dist: number, dirs: DiagDir[]): Move => ({ side: 'checkers', kind: 'jump', from: at(from), dist, dirs });
const ortho = (from: string, count: number, dir: OrthoDir, dist: number): Move =>
  ({ side: 'checkers', kind: 'ortho', from: at(from), count, dir, dist, flips: [...Array(dist).keys()] });

describe('slideFor', () => {
  it('slides a chess piece from its square to its target', () => {
    const s = newGame({ chessColour: 'white' });
    const slide = slideFor(s, { side: 'chess', from: at('e2'), to: at('e4') });
    expect(slide.points).toEqual([p('e2'), p('e4')]);
    expect(slide.lands).toBe(at('e4'));
    expect(slide.piece).toEqual({ side: 'chess', kind: 'P', reversed: false });
  });

  it('slides only the king when castling', () => {
    const s = position({ e1: 'K', h1: 'R', a8: 'k' }, { ...chessTurn, castling: { kingSide: true, queenSide: false } });
    const slide = slideFor(s, { side: 'chess', from: at('e1'), to: at('g1') });
    expect(slide.points).toEqual([p('e1'), p('g1')]);
    expect(slide.lands).toBe(at('g1'));
  });

  it('moves only the lifted pieces of a stack on a step', () => {
    const s = position({ a1: 'K', d6: 'pkp' }, checkersTurn);
    const slide = slideFor(s, { side: 'checkers', kind: 'step', from: at('d6'), count: 1, to: at('c5') });
    expect(slide.piece).toEqual({ side: 'checkers', stack: [{ king: false, colour: expect.any(String) }] });
    expect(slide.points).toEqual([p('d6'), p('c5')]);
  });

  it('follows every landing of a jump chain', () => {
    const s = position({ c3: 'k', d4: 'P', f4: 'P', f2: 'P', d2: 'P' }, checkersTurn);
    expect(slideFor(s, jump('c3', 1, [0, 3, 2, 1])).points).toEqual([p('c3'), p('e5'), p('g3'), p('e1'), p('c3')]);
  });

  it('ends a suicide on the square it dies on, with nothing left to show there', () => {
    const s = position({ d5: 'p', c4: 'P', b3: 'R' }, checkersTurn);
    const slide = slideFor(s, jump('d5', 1, [2]));
    expect(slide.points).toEqual([p('d5'), p('b3')]);
    expect(slide.lands).toBeNull();
  });

  it('goes through a transient square and back to the return square', () => {
    const s = position({ b2: 'p', a1: 'R' }, checkersTurn);
    const slide = slideFor(s, jump('b2', 1, [2]));
    expect(slide.points).toEqual([p('b2'), { f: 0, r: 0 }, p('a1')]);
    expect(slide.lands).toBe(at('a1'));
  });

  it('draws a landing beyond the grid at the margin, then returns', () => {
    const s = position({ c4: 'ppp', b3: 'P' }, checkersTurn);
    const slide = slideFor(s, jump('c4', 3, [2]));
    expect(slide.points).toEqual([p('c4'), { f: -1, r: 0 }, p('a2')]);
    expect(slide.lands).toBe(at('a2'));
  });

  it('after a landing beyond the grid mid-chain, returns and slides on from the return square', () => {
    const s = position({ b6: 'pp', a5: 'B', c3: 'R' }, checkersTurn);
    const slide = slideFor(s, jump('b6', 2, [2, 3]));
    expect(slide.points).toEqual([p('b6'), { f: -1, r: 3 }, p('a5'), p('d2')]);
    expect(slide.lands).toBe(at('d2'));
  });

  it('slides a sideways move straight to its end square', () => {
    const s = position({ h1: 'K', d4: 'kkk', c4: 'Q', b4: 'P' }, checkersTurn);
    const slide = slideFor(s, ortho('d4', 3, 1, 3));
    expect(slide.points).toEqual([p('d4'), p('a4')]);
    expect(slide.lands).toBe(at('a4'));
  });
});

describe('pointAlong', () => {
  it('starts at the first point, ends at the last, and gives each hop equal time', () => {
    const points = [{ f: 0, r: 0 }, { f: 2, r: 2 }, { f: 4, r: 0 }];
    expect(pointAlong(points, 0)).toEqual({ f: 0, r: 0 });
    expect(pointAlong(points, 1)).toEqual({ f: 4, r: 0 });
    expect(pointAlong(points, 0.5)).toEqual({ f: 2, r: 2 });
    expect(pointAlong(points, 0.25)).toEqual({ f: 1, r: 1 });
    expect(pointAlong([{ f: 3, r: 3 }], 0.7)).toEqual({ f: 3, r: 3 });
  });
});
