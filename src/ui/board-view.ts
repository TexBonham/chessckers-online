import { isBlackSquare, isTransient, onBoard, sq, squareName } from '../engine/board';
import type { GameState, Move, Side, Sq } from '../engine/types';
import type { Pos, Targets } from './input';
import { CHESS_GLYPH } from './pieces';

const NS = 'http://www.w3.org/2000/svg';

export interface BoardOptions {
  orientation: Side;
  targets: Targets | null;
  selected: Sq | null;
  lastMove: Move | null;
  threatened: Sq[];
  showHints: boolean;
}

function el<K extends keyof SVGElementTagNameMap>(name: K, attrs: Record<string, string | number>, parent: Element): SVGElementTagNameMap[K] {
  const e = document.createElementNS(NS, name);
  for (const [k, v] of Object.entries(attrs)) {
    e.setAttribute(k, String(v));
  }
  parent.appendChild(e);
  return e;
}

/** Top-left corner in the 12x12 viewBox (a 1-cell margin surrounds the 10x10 grid). */
export function cellXY(p: Pos, orientation: Side): { x: number; y: number } {
  if (orientation === 'chess') {
    return { x: p.f + 1, y: 9 - p.r + 1 };
  }
  return { x: 9 - p.f + 1, y: p.r + 1 };
}

const FILES = 'zabcdefghi';
const LABEL_GUTTER = 0.35;
const LEFT_LABEL_X = 0.5 - LABEL_GUTTER / 2;
const BOTTOM_LABEL_Y = 11.5 + LABEL_GUTTER / 2;

export function renderBoard(svg: SVGSVGElement, s: GameState, o: BoardOptions): void {
  while (svg.firstChild) {
    svg.removeChild(svg.firstChild);
  }
  // Half of the one-cell margin is shown, enough for off-board landing markers, plus a label gutter on the
  // left and bottom so the square labels never sit on the transient ring or under those markers.
  svg.setAttribute('viewBox', `${0.5 - LABEL_GUTTER} 0.5 ${11 + LABEL_GUTTER} ${11 + LABEL_GUTTER}`);
  svg.classList.add('board');

  for (let f = -1; f <= 10; f++) {
    for (let r = -1; r <= 10; r++) {
      if (f >= 0 && f <= 9 && r >= 0 && r <= 9) {
        continue;
      }
      const { x, y } = cellXY({ f, r }, o.orientation);
      el('rect', { class: 'margin', x, y, width: 1, height: 1, 'data-f': f, 'data-r': r }, svg);
    }
  }

  const last = new Set<Sq>();
  if (o.lastMove) {
    last.add(o.lastMove.from);
    if ('to' in o.lastMove) {
      last.add(o.lastMove.to);
    }
  }

  for (let f = 0; f <= 9; f++) {
    for (let r = 0; r <= 9; r++) {
      const s0 = sq(f, r);
      const { x, y } = cellXY({ f, r }, o.orientation);
      let cls = 'cell';
      if (isTransient(f, r)) {
        cls += ` transient ${(f + r) % 2 === 0 ? 'dark' : 'light'}`;
      } else {
        cls += isBlackSquare(s0) ? ' black' : ' red';
      }
      if (o.selected === s0) {
        cls += ' selected';
      }
      if (last.has(s0)) {
        cls += ' last';
      }
      if (o.showHints && o.threatened.includes(s0)) {
        cls += ' threat';
      }
      el('rect', { class: cls, x, y, width: 1, height: 1, 'data-f': f, 'data-r': r, 'data-sq': squareName(s0) }, svg);
    }
  }

  for (let i = 1; i <= 8; i++) {
    const file = cellXY({ f: i, r: 0 }, o.orientation);
    el('text', { class: 'coord', x: file.x + 0.5, y: BOTTOM_LABEL_Y }, svg).textContent = FILES[i];
    const rank = cellXY({ f: 0, r: i }, o.orientation);
    el('text', { class: 'coord', x: LEFT_LABEL_X, y: rank.y + 0.5 }, svg).textContent = String(i);
  }

  for (let i = 0; i < 100; i++) {
    const c = s.board[i];
    if (c === null) {
      continue;
    }
    const { x, y } = cellXY({ f: i % 10, r: Math.floor(i / 10) }, o.orientation);
    const g = el('g', { class: `piece ${c.side}`, 'data-sq': squareName(i), transform: `translate(${x} ${y})` }, svg);
    if (c.side === 'chess') {
      const flip = c.reversed;
      const t = el('text', {
        class: `chess-glyph ${s.options.chessColour}`,
        x: 0.5,
        y: 0.56,
        transform: flip ? 'rotate(180 0.5 0.5)' : '',
      }, g);
      t.textContent = CHESS_GLYPH[c.kind];
      if (c.reversed) {
        el('title', {}, g).textContent = 'Reversed pawn (moves toward rank 1)';
      }
      continue;
    }
    const top = c.stack[c.stack.length - 1];
    el('circle', { class: `disc ${top.colour}`, cx: 0.5, cy: 0.5, r: 0.36 }, g);
    if (top.king) {
      el('circle', { class: 'crown', cx: 0.5, cy: 0.5, r: 0.2 }, g);
    }
    if (c.stack.length > 1) {
      const n = c.stack.length;
      const h = Math.min(0.7 / n, 0.12);
      c.stack.forEach((p, k) => {
        el('rect', { class: `layer ${p.king ? 'king' : 'pawn'}`, x: 0.04, y: 0.85 - (k + 1) * h, width: 0.1, height: h * 0.85 }, g);
      });
      el('text', { class: 'stack-height', x: 0.84, y: 0.26 }, g).textContent = String(n);
    }
  }

  if (o.targets && o.showHints) {
    const mark = (p: Pos, kind: string) => {
      const { x, y } = cellXY(p, o.orientation);
      // Margin markers sit in the visible inner half of their margin cell.
      const nudge = (v: number) => (v < 1 ? 0.25 : v > 10 ? -0.25 : 0);
      const r = kind === 'move' ? 0.14 : kind === 'off' ? 0.2 : 0.42;
      el('circle', { class: `target hint ${kind}`, cx: x + 0.5 + nudge(x), cy: y + 0.5 + nudge(y), r, 'data-f': p.f, 'data-r': p.r }, svg);
    };
    const pos = (t: Sq) => ({ f: t % 10, r: Math.floor(t / 10) });
    o.targets.moveTo.forEach((t) => mark(pos(t), 'move'));
    o.targets.captureTo.forEach((t) => mark(pos(t), 'capture'));
    o.targets.orthoTo.forEach((t) => mark(pos(t), 'ortho'));
    o.targets.offBoard.forEach((p) => mark(p, 'off'));
  }
}

/** Reads the grid position a click landed on, including margin cells. */
export function positionFromEvent(target: EventTarget | null): Pos | null {
  let node = target as Element | null;
  while (node && !(node instanceof SVGSVGElement)) {
    if (node.hasAttribute?.('data-f')) {
      return { f: Number(node.getAttribute('data-f')), r: Number(node.getAttribute('data-r')) };
    }
    if (node.hasAttribute?.('data-sq')) {
      const name = node.getAttribute('data-sq') as string;
      const f = FILES.indexOf(name[0]);
      const r = Number(name.slice(1));
      if (onBoard(f, r) || isTransient(f, r)) {
        return { f, r };
      }
    }
    node = node.parentElement;
  }
  return null;
}
