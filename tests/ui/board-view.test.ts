// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { newGame, parseSquare } from '../../src/engine/board';
import { moveSlide, renderBoard } from '../../src/ui/board-view';
import { position } from '../engine/helpers';
import type { Slide } from '../../src/ui/slide';

const svg = () => document.createElementNS('http://www.w3.org/2000/svg', 'svg');
const empty = { moveTo: [], captureTo: [], orthoTo: [], returnTo: [], canEndChain: false, countChoices: [] };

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
    const targets = { ...empty, moveTo: [parseSquare('e3'), parseSquare('e4')], returnTo: [parseSquare('a2')] };
    renderBoard(el, s, { orientation: 'chess', targets, selected: parseSquare('e2'), lastMove: null, threatened: [], showHints: true });
    expect(el.querySelectorAll('.target')).toHaveLength(3);
    renderBoard(el, s, { orientation: 'chess', targets, selected: parseSquare('e2'), lastMove: null, threatened: [], showHints: false });
    expect(el.querySelectorAll('.target.hint')).toHaveLength(0);
  });

  it('draws the selected, last-move and threat outlines inside their squares, over every square', () => {
    const el = svg();
    const s = position({ e2: 'P', d4: 'p', h8: 'K' });
    const lastMove = { side: 'chess' as const, from: parseSquare('e2'), to: parseSquare('e4') };
    renderBoard(el, s, { orientation: 'checkers', targets: null, selected: parseSquare('d4'), lastMove, threatened: [parseSquare('h8')], showHints: true });
    const all = [...el.children];
    const lastSquare = Math.max(...all.map((n, i) => (n.classList.contains('cell') ? i : -1)));
    const n = (e: Element, a: string) => Number(e.getAttribute(a));
    for (const [kind, squares] of [['selected', ['d4']], ['last', ['e2', 'e4']], ['threat', ['h8']]] as const) {
      const outlines = [...el.querySelectorAll(`rect.outline.${kind}`)];
      expect(outlines).toHaveLength(squares.length);
      squares.forEach((name, i) => {
        const outline = outlines[i];
        const square = el.querySelector(`rect.cell[data-sq="${name}"]`)!;
        expect(all.indexOf(outline)).toBeGreaterThan(lastSquare);
        const half = n(outline, 'stroke-width') / 2;
        expect(half).toBeGreaterThan(0);
        expect(n(outline, 'x') - half).toBeCloseTo(n(square, 'x'));
        expect(n(outline, 'y') - half).toBeCloseTo(n(square, 'y'));
        expect(n(outline, 'x') + n(outline, 'width') + half).toBeCloseTo(n(square, 'x') + 1);
        expect(n(outline, 'y') + n(outline, 'height') + half).toBeCloseTo(n(square, 'y') + 1);
      });
    }
  });

  it('marks a jump off the board on the square it returns to, inside the grid', () => {
    const el = svg();
    const s = newGame({ chessColour: 'white' });
    const targets = { ...empty, returnTo: [parseSquare('a2')] };
    renderBoard(el, s, { orientation: 'chess', targets, selected: null, lastMove: null, threatened: [], showHints: true });
    const off = el.querySelector('.target.off');
    expect([off?.getAttribute('cx'), off?.getAttribute('cy')]).toEqual(['2.5', '8.5']);
    expect([off?.getAttribute('data-f'), off?.getAttribute('data-r')]).toEqual(['1', '2']);
  });

  it('labels every file and rank outside the grid, the transient ring marked T1, T8, TA and TH as the rules doc has it', () => {
    for (const orientation of ['chess', 'checkers'] as const) {
      const el = svg();
      renderBoard(el, newGame({ chessColour: 'white' }), { orientation, targets: null, selected: null, lastMove: null, threatened: [], showHints: false });
      const labels = [...el.querySelectorAll('text.coord')];
      expect(labels).toHaveLength(20);
      const files = labels.filter((t) => /^(T[AH]|[a-h])$/.test(t.textContent ?? ''));
      const ranks = labels.filter((t) => /^(T[18]|[1-8])$/.test(t.textContent ?? ''));
      expect(files).toHaveLength(10);
      expect(ranks).toHaveLength(10);
      expect(files.every((t) => Number(t.getAttribute('y')) > 11)).toBe(true);
      expect(ranks.every((t) => Number(t.getAttribute('x')) < 1)).toBe(true);
      const [vx, vy, vw, vh] = (el.getAttribute('viewBox') ?? '').split(' ').map(Number);
      for (const t of labels) {
        expect(Number(t.getAttribute('x'))).toBeGreaterThan(vx);
        expect(Number(t.getAttribute('y'))).toBeLessThan(vy + vh);
      }
      expect(vw).toBe(vh);
      const byX = files.sort((a, b) => Number(a.getAttribute('x')) - Number(b.getAttribute('x'))).map((t) => t.textContent);
      const leftToRight = ['TA', 'a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'TH'];
      expect(byX).toEqual(orientation === 'chess' ? leftToRight : [...leftToRight].reverse());
      const byY = ranks.sort((a, b) => Number(a.getAttribute('y')) - Number(b.getAttribute('y'))).map((t) => t.textContent);
      const topToBottom = ['T8', '8', '7', '6', '5', '4', '3', '2', '1', 'T1'];
      expect(byY).toEqual(orientation === 'chess' ? topToBottom : [...topToBottom].reverse());
    }
  });

  it('frames the 10x10 grid once, with the site\'s hard shadow behind it', () => {
    const el = svg();
    renderBoard(el, newGame({ chessColour: 'white' }), { orientation: 'chess', targets: null, selected: null, lastMove: null, threatened: [], showHints: false });
    expect(el.querySelectorAll('rect.frame')).toHaveLength(1);
    expect(el.querySelectorAll('rect.frame-shadow')).toHaveLength(1);
    const frame = el.querySelector('rect.frame') as SVGRectElement;
    expect(Number(frame.getAttribute('x'))).toBeLessThan(1);
    expect(Number(frame.getAttribute('x')) + Number(frame.getAttribute('width'))).toBeGreaterThan(11);
    const children = [...el.children];
    expect(children.indexOf(el.querySelector('rect.frame') as Element)).toBeLessThan(children.indexOf(el.querySelector('rect.cell') as Element));
  });

  it('gives every piece a soft shadow and every checker a rim', () => {
    const el = svg();
    renderBoard(el, newGame({ chessColour: 'white' }), { orientation: 'chess', targets: null, selected: null, lastMove: null, threatened: [], showHints: false });
    expect(el.querySelectorAll('filter#piece-shadow')).toHaveLength(1);
    const pieces = [...el.querySelectorAll('g.piece')];
    expect(pieces.every((g) => g.getAttribute('filter') === 'url(#piece-shadow)')).toBe(true);
    const checkers = [...el.querySelectorAll('g.piece.checkers')];
    expect(checkers).toHaveLength(24);
    expect(checkers.every((g) => g.querySelectorAll('circle.rim').length === 1)).toBe(true);
  });

  it('labels stacks with their height', () => {
    const el = svg();
    const s = newGame({ chessColour: 'white' });
    s.board[parseSquare('d4')] = { side: 'checkers', stack: [{ king: false, colour: 'red' }, { king: true, colour: 'black' }, { king: false, colour: 'red' }] };
    renderBoard(el, s, { orientation: 'chess', targets: null, selected: null, lastMove: null, threatened: [], showHints: true });
    expect(el.querySelector('[data-sq="d4"] .stack-height')?.textContent).toBe('3');
  });
});

describe('moveSlide', () => {
  const s = newGame({ chessColour: 'white' });
  const slide: Slide = { piece: s.board[parseSquare('e2')], points: [{ f: 5, r: 2 }, { f: 5, r: 4 }], lands: parseSquare('e4') };
  const options = { targets: null, selected: null, lastMove: null, threatened: [], showHints: false };

  it('moves only the sliding piece between frames, leaving every square and other piece in place', () => {
    for (const [orientation, at] of [['chess', 'translate(6 7)'], ['checkers', 'translate(5 4)']] as const) {
      const el = svg();
      renderBoard(el, s, { ...options, orientation, slide: { slide, progress: 0 } });
      const before = [...el.children];
      moveSlide(el, slide, 0.5, orientation);
      const after = [...el.children];
      expect(after).toHaveLength(before.length);
      expect(after.every((node, i) => node === before[i])).toBe(true);
      expect(el.querySelector('g.piece.sliding')?.getAttribute('transform')).toBe(at);
    }
  });
});
