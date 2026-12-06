// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { newGame, parseSquare } from '../../src/engine/board';
import { renderBoard } from '../../src/ui/board-view';

const svg = () => document.createElementNS('http://www.w3.org/2000/svg', 'svg');
const empty = { moveTo: [], captureTo: [], orthoTo: [], offBoard: [], canEndChain: false, countChoices: [] };

describe('renderBoard', () => {
  it('draws the 10x10 grid with 64 board squares and a 36-square transient ring', () => {
    const el = svg();
    renderBoard(el, newGame({ chessColour: 'white' }), { orientation: 'chess', targets: null, selected: null, lastMove: null, threatened: [], showHints: true });
    expect(el.querySelectorAll('rect.cell')).toHaveLength(100);
    expect(el.querySelectorAll('rect.cell.transient')).toHaveLength(36);
    expect(el.querySelectorAll('.piece')).toHaveLength(16 + 24);
  });

  it('puts rank 1 at the bottom for chess and at the top for checkers', () => {
    const chessView = svg();
    const checkersView = svg();
    const s = newGame({ chessColour: 'white' });
    const opts = { targets: null, selected: null, lastMove: null, threatened: [], showHints: true };
    renderBoard(chessView, s, { ...opts, orientation: 'chess' });
    renderBoard(checkersView, s, { ...opts, orientation: 'checkers' });
    const y = (el: SVGSVGElement) => Number(el.querySelector('rect.cell[data-sq="e1"]')!.getAttribute('y'));
    expect(y(chessView)).toBeGreaterThan(y(checkersView));
  });

  it('marks targets only when hints are on', () => {
    const el = svg();
    const s = newGame({ chessColour: 'white' });
    const targets = { ...empty, moveTo: [parseSquare('e3'), parseSquare('e4')], offBoard: [{ f: -1, r: 0 }] };
    renderBoard(el, s, { orientation: 'chess', targets, selected: parseSquare('e2'), lastMove: null, threatened: [], showHints: true });
    expect(el.querySelectorAll('.target')).toHaveLength(3);
    renderBoard(el, s, { orientation: 'chess', targets, selected: parseSquare('e2'), lastMove: null, threatened: [], showHints: false });
    expect(el.querySelectorAll('.target.hint')).toHaveLength(0);
  });

  it('labels stacks with their height', () => {
    const el = svg();
    const s = newGame({ chessColour: 'white' });
    s.board[parseSquare('d4')] = { side: 'checkers', stack: [{ king: false, colour: 'red' }, { king: true, colour: 'black' }, { king: false, colour: 'red' }] };
    renderBoard(el, s, { orientation: 'chess', targets: null, selected: null, lastMove: null, threatened: [], showHints: true });
    expect(el.querySelector('[data-sq="d4"] .stack-height')?.textContent).toBe('3');
  });
});
