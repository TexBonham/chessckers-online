import { describe, expect, it } from 'vitest';
import { newGame, parseSquare, fileOf, rankOf } from '../../src/engine/board';
import type { GameState, Side } from '../../src/engine/types';
import { createController } from '../../src/ui/input';
import { names, position } from '../engine/helpers';

const checkersTurn = { sideToMove: 'checkers' as const, chessMovesLeft: 1 as const };
const chessTurn = { sideToMove: 'chess' as const, chessMovesLeft: 1 as const };

function setup(s: GameState, sides: Side[] = ['chess', 'checkers']) {
  let state = s;
  const ctl = createController(() => state, () => sides);
  const click = (name: string) => {
    const q = parseSquare(name);
    return ctl.clickAt(fileOf(q), rankOf(q));
  };
  return { ctl, click, setState: (n: GameState) => { state = n; } };
}

describe('input controller', () => {
  it('ignores clicks from a spectator', () => {
    const { ctl, click } = setup(newGame({ chessColour: 'white' }), []);
    expect(click('e2')).toBeNull();
    expect(ctl.selection().phase).toBe('idle');
  });

  it('ignores empty squares and the side not to move', () => {
    const { ctl, click } = setup(newGame({ chessColour: 'white' }));
    expect(click('e4')).toBeNull();
    expect(click('a6')).toBeNull();
    expect(ctl.selection().phase).toBe('idle');
  });

  it('selects a chess piece, shows its targets, and returns the move on a target click', () => {
    const { ctl, click } = setup(newGame({ chessColour: 'white' }));
    expect(click('e2')).toBeNull();
    expect(names(ctl.targets().moveTo)).toEqual(['e3', 'e4']);
    expect(click('e4')).toMatchObject({ side: 'chess', from: parseSquare('e2'), to: parseSquare('e4') });
    expect(ctl.selection().phase).toBe('idle');
  });

  it('clicking the selected piece again deselects it', () => {
    const { ctl, click } = setup(newGame({ chessColour: 'white' }));
    click('e2');
    expect(ctl.selection().phase).toBe('piece');
    expect(click('e2')).toBeNull();
    expect(ctl.selection().phase).toBe('idle');
    click('g1');
    expect(ctl.selection().phase).toBe('piece');
  });

  it('clicking a selected checkers stack again deselects it too', () => {
    const { ctl, click } = setup(position({ a1: 'K', d4: 'kkp' }, checkersTurn));
    click('d4');
    expect(ctl.selection().phase).toBe('piece');
    click('d4');
    expect(ctl.selection().phase).toBe('idle');
  });

  it('switches selection when another own piece is clicked', () => {
    const { ctl, click } = setup(newGame({ chessColour: 'white' }));
    click('e2');
    click('g1');
    expect(names(ctl.targets().moveTo)).toEqual(['f3', 'h3']);
  });

  it('asks which piece to promote to', () => {
    const { ctl, click } = setup(position({ e7: 'P', a1: 'K', h6: 'k' }, chessTurn));
    click('e7');
    expect(click('e8')).toBeNull();
    const sel = ctl.selection();
    expect(sel.phase).toBe('promotion');
    expect(ctl.choosePromotion('N')).toMatchObject({ to: parseSquare('e8'), promotion: 'N' });
  });

  it('offers stack sizes, defaulting to the whole stack', () => {
    const { ctl, click } = setup(position({ d5: 'ppp', a1: 'K' }, checkersTurn));
    click('d5');
    expect(ctl.targets().countChoices).toEqual([1, 2, 3]);
    expect(names(ctl.targets().moveTo)).toEqual(['a2', 'b3', 'c4', 'e4', 'f3', 'g2']);
    ctl.chooseCount(1);
    expect(names(ctl.targets().moveTo)).toEqual(['c4', 'e4']);
    expect(click('c4')).toMatchObject({ kind: 'step', count: 1 });
  });

  it('builds a forced chain one landing at a time and only returns it when complete', () => {
    const { ctl, click } = setup(position({ c3: 'k', d4: 'P', f4: 'P', f2: 'P', d2: 'P', h8: 'K' }, checkersTurn));
    click('c3');
    expect(names(ctl.targets().captureTo)).toEqual(['e1', 'e5']);
    expect(click('e5')).toBeNull();
    expect(ctl.selection().phase).toBe('chain');
    expect(ctl.targets().canEndChain).toBe(false);
    expect(click('g3')).toBeNull();
    expect(click('e1')).toBeNull();
    expect(click('c3')).toMatchObject({ kind: 'jump', dirs: [0, 3, 2, 1] });
  });

  it('offers End turn when continuing a chain is optional', () => {
    const { ctl, click } = setup(position({ b4: 'k', a3: 'P', a1: 'N', h8: 'K' }, checkersTurn));
    click('b4');
    expect(ctl.clickAt(0, 2)).toBeNull();
    expect(ctl.targets().canEndChain).toBe(true);
    expect(ctl.endChain()).toMatchObject({ kind: 'jump', dirs: [2] });
  });

  it('continues an optional chain from a transient square', () => {
    const { ctl, click } = setup(position({ b4: 'k', a3: 'P', a1: 'N', h8: 'K' }, checkersTurn));
    click('b4');
    ctl.clickAt(0, 2);
    expect(ctl.clickAt(2, 0)).toMatchObject({ kind: 'jump', dirs: [2, 3] });
  });

  it('takes a jump off the board by its return square, the last on-board square passed (Q15)', () => {
    const { ctl, click } = setup(position({ b3: 'kk', a2: 'P', h8: 'K' }, checkersTurn));
    click('b3');
    expect(ctl.targets().offBoard).toEqual([{ from: { f: 2, r: 3 }, to: { f: -1, r: 0 }, returnTo: parseSquare('a2') }]);
    expect(click('a2')).toMatchObject({ kind: 'jump', dist: 2, dirs: [2] });
  });

  it('continues a chain from a transient square off the board by clicking the captured rook\'s square', () => {
    const { ctl, click } = setup(position({ e6: 'ppk', g4: 'P', h1: 'R', a8: 'K' }, checkersTurn));
    click('e6');
    expect(click('i2')).toBeNull();
    expect(ctl.targets().offBoard).toEqual([{ from: { f: 9, r: 2 }, to: { f: 5, r: -2 }, returnTo: parseSquare('h1') }]);
    expect(click('h1')).toMatchObject({ kind: 'jump', dist: 3, dirs: [3, 2] });
  });

  it('continues a chain from the return square of a jump off the board, and will not end it there when forced', () => {
    const { ctl, click } = setup(position({ b6: 'pp', a5: 'B', c3: 'R', h1: 'K' }, checkersTurn));
    click('b6');
    expect(names(ctl.targets().offBoard.map((o) => o.returnTo))).toEqual(['a5']);
    expect(click('a5')).toBeNull();
    expect(names(ctl.targets().captureTo)).toEqual(['d2']);
    expect(ctl.targets().canEndChain).toBe(false);
    expect(ctl.endChain()).toBeNull();
    expect(click('d2')).toMatchObject({ kind: 'jump', dist: 2, dirs: [2, 3] });
  });

  it('lands on a square a longer jump would return to, and offers that return as ending the chain there', () => {
    // From c3 the 3-stack can jump d2 and land on e1, where it must go on over f2; or jump off the board past e1 and
    // come back to e1, where it may stop, or go on at distance 3 over f2 to the ring at i5 (Q14 as revised).
    const { ctl, click } = setup(position({ c3: 'kkk', d2: 'P', f2: 'P', h8: 'K' }, checkersTurn));
    click('c3');
    expect(names(ctl.targets().captureTo)).toContain('e1');
    expect(names(ctl.targets().offBoard.map((o) => o.returnTo))).toContain('e1');
    expect(click('e1')).toBeNull();
    expect(names(ctl.targets().captureTo)).toEqual(['g3', 'i5']);
    expect(ctl.targets().canEndChain).toBe(true);
    expect(ctl.endChain()).toMatchObject({ kind: 'jump', dist: 3, dirs: [3] });
  });

  it('still lets the chain go on from that square', () => {
    const { click } = setup(position({ c3: 'kkk', d2: 'P', f2: 'P', h8: 'K' }, checkersTurn));
    click('c3');
    click('e1');
    expect(click('g3')).toMatchObject({ kind: 'jump', dist: 1, dirs: [3, 0] });
  });

  it('asks which kings to flip when there is a choice', () => {
    const { ctl, click } = setup(position({ d4: 'kpk', h8: 'K' }, checkersTurn));
    click('d4');
    expect(names(ctl.targets().orthoTo)).toContain('d5');
    expect(click('d5')).toBeNull();
    const sel = ctl.selection();
    expect(sel.phase).toBe('flips');
    expect(sel.phase === 'flips' && sel.kingIndices).toEqual([0, 2]);
    expect(ctl.chooseFlips([2])).toMatchObject({ kind: 'ortho', dist: 1, flips: [2] });
  });

  it('does not ask about flips when every king must flip', () => {
    const { click } = setup(position({ d4: 'k', h8: 'K' }, checkersTurn));
    click('d4');
    expect(click('d5')).toMatchObject({ kind: 'ortho', flips: [0] });
  });

  it('review focus: a half-built chain is dropped when the game state changes underneath it', () => {
    const start = position({ c3: 'k', d4: 'P', f4: 'P', f2: 'P', d2: 'P', h8: 'K' }, checkersTurn);
    const { ctl, click, setState } = setup(start);
    click('c3');
    click('e5');
    setState({ ...start, board: start.board.slice() });
    expect(ctl.selection().phase).toBe('idle');
    expect(click('g3')).toBeNull();
  });

  it('cancel returns to idle', () => {
    const { ctl, click } = setup(newGame({ chessColour: 'white' }));
    click('e2');
    ctl.cancel();
    expect(ctl.selection().phase).toBe('idle');
    expect(ctl.targets().moveTo).toEqual([]);
  });
});
