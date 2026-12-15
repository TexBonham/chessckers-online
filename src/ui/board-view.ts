import { fileOf, isBlackSquare, isTransient, onBoard, rankOf, sq, squareName } from '../engine/board';
import type { Cell, GameState, Move, Side, Sq } from '../engine/types';
import { offBoardArrow } from './arrow';
import type { OffBoardTarget, Pos, Targets } from './input';
import { fileLabel, rankLabel } from './edge-labels';
import { CHESS_GLYPH } from './pieces';
import { pointAlong, type Slide } from './slide';

const NS = 'http://www.w3.org/2000/svg';

/** An off-board arrow's head: length and half-width, in squares. */
const ARROW_HEAD = { length: 0.34, halfWidth: 0.2 } as const;

/** Stroke widths of the square outlines, in squares. */
const OUTLINE_WIDTH = { last: 0.06, threat: 0.08, selected: 0.1 } as const;

export interface BoardOptions {
  orientation: Side;
  targets: Targets | null;
  selected: Sq | null;
  lastMove: Move | null;
  threatened: Sq[];
  showHints: boolean;
  /** A move being animated: the piece is drawn `progress` of the way along its path. */
  slide?: { slide: Slide; progress: number } | null;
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
const LABEL_GUTTER = 0.45;
const FRAME = 0.12;
const SHADOW = 0.1;
const LEFT_LABEL_X = 0.5 - LABEL_GUTTER / 2;
const BOTTOM_LABEL_Y = 11.5 + LABEL_GUTTER / 2;

export function renderBoard(svg: SVGSVGElement, s: GameState, o: BoardOptions): void {
  while (svg.firstChild) {
    svg.removeChild(svg.firstChild);
  }
  // Half of the one-cell margin is shown, so a jump off the board is seen leaving before it returns, plus a label
  // gutter on the left and bottom so the square labels never sit on the transient ring.
  svg.setAttribute('viewBox', `${0.5 - LABEL_GUTTER} 0.5 ${11 + LABEL_GUTTER} ${11 + LABEL_GUTTER}`);
  svg.classList.add('board');

  const defs = el('defs', {}, svg);
  const shadow = el('filter', { id: 'piece-shadow', x: -0.3, y: -0.3, width: 1.6, height: 1.6 }, defs);
  el('feDropShadow', { dx: 0.025, dy: 0.06, stdDeviation: 0.04, 'flood-color': '#000', 'flood-opacity': 0.45 }, shadow);
  // The site's panels sit on a hard offset shadow; the board's frame does the same.
  el('rect', { class: 'frame-shadow', x: 1 - FRAME + SHADOW, y: 1 - FRAME + SHADOW, width: 10 + 2 * FRAME, height: 10 + 2 * FRAME, rx: 0.08 }, svg);
  el('rect', { class: 'frame', x: 1 - FRAME, y: 1 - FRAME, width: 10 + 2 * FRAME, height: 10 + 2 * FRAME, rx: 0.08 }, svg);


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

  // Outlines go on after every square and inside their own: a stroke centred on a square's edge spills onto its
  // neighbours and is partly painted over by the squares drawn after it.
  const outline = (s0: Sq, kind: keyof typeof OUTLINE_WIDTH) => {
    const w = OUTLINE_WIDTH[kind];
    const { x, y } = cellXY({ f: fileOf(s0), r: rankOf(s0) }, o.orientation);
    el('rect', { class: `outline ${kind}`, x: x + w / 2, y: y + w / 2, width: 1 - w, height: 1 - w, 'stroke-width': w }, svg);
  };
  last.forEach((s0) => outline(s0, 'last'));
  if (o.showHints) {
    o.threatened.forEach((s0) => outline(s0, 'threat'));
  }
  if (o.selected !== null) {
    outline(o.selected, 'selected');
  }

  for (let i = 0; i <= 9; i++) {
    const file = cellXY({ f: i, r: 0 }, o.orientation);
    el('text', { class: 'coord', x: file.x + 0.5, y: BOTTOM_LABEL_Y }, svg).textContent = fileLabel(i);
    const rank = cellXY({ f: 0, r: i }, o.orientation);
    el('text', { class: 'coord', x: LEFT_LABEL_X, y: rank.y + 0.5 }, svg).textContent = rankLabel(i);
  }

  let hidden: Sq | null = null;
  if (o.slide) {
    hidden = o.slide.slide.lands;
  }
  for (let i = 0; i < 100; i++) {
    const c = s.board[i];
    if (c === null || i === hidden) {
      continue;
    }
    const { x, y } = cellXY({ f: i % 10, r: Math.floor(i / 10) }, o.orientation);
    drawPiece(svg, c, x, y, s.options.chessColour, squareName(i), '');
  }
  if (o.slide && o.slide.slide.piece !== null) {
    const { x, y } = cellXY(pointAlong(o.slide.slide.points, o.slide.progress), o.orientation);
    drawPiece(svg, o.slide.slide.piece, x, y, s.options.chessColour, '', ' sliding');
  }

  if (o.targets && o.showHints) {
    const mark = (p: Pos, kind: string) => {
      const { x, y } = cellXY(p, o.orientation);
      const r = kind === 'move' ? 0.14 : 0.42;
      el('circle', { class: `target hint ${kind}`, cx: x + 0.5, cy: y + 0.5, r, 'data-f': p.f, 'data-r': p.r }, svg);
    };
    const pos = (t: Sq) => ({ f: t % 10, r: Math.floor(t / 10) });
    o.targets.moveTo.forEach((t) => mark(pos(t), 'move'));
    o.targets.captureTo.forEach((t) => mark(pos(t), 'capture'));
    o.targets.orthoTo.forEach((t) => mark(pos(t), 'ortho'));
    o.targets.offBoard.forEach((a) => drawArrow(svg, a, o.orientation));
  }
}

/**
 * Moves the sliding piece to where it is at `progress`, touching nothing else. Redrawing the whole board on every
 * frame would replace the squares mid-click, and the browser would drop a click whose press and release hit
 * different elements.
 */
export function moveSlide(svg: SVGSVGElement, slide: Slide, progress: number, orientation: Side): void {
  const piece = svg.querySelector('g.piece.sliding');
  if (piece === null) {
    return;
  }
  const { x, y } = cellXY(pointAlong(slide.points, progress), orientation);
  piece.setAttribute('transform', `translate(${x} ${y})`);
}

function drawPiece(svg: SVGSVGElement, c: Cell, x: number, y: number, chessColour: string, name: string, extra: string): void {
  if (c === null) {
    return;
  }
  const attrs: Record<string, string | number> = { class: `piece ${c.side}${extra}`, transform: `translate(${x} ${y})`, filter: 'url(#piece-shadow)' };
  if (name !== '') {
    attrs['data-sq'] = name;
  }
  const g = el('g', attrs, svg);
  if (c.side === 'chess') {
    const attrsText: Record<string, string | number> = { class: `chess-glyph ${chessColour}`, x: 0.5, y: 0.56 };
    if (c.reversed) {
      attrsText.transform = 'rotate(180 0.5 0.5)';
    }
    el('text', attrsText, g).textContent = CHESS_GLYPH[c.kind];
    if (c.reversed) {
      el('title', {}, g).textContent = 'Reversed pawn (moves toward rank 1)';
    }
    return;
  }
  const top = c.stack[c.stack.length - 1];
  el('circle', { class: `disc ${top.colour}`, cx: 0.5, cy: 0.5, r: 0.36 }, g);
  el('circle', { class: `rim ${top.colour}`, cx: 0.5, cy: 0.5, r: 0.285 }, g);
  if (top.king) {
    el('circle', { class: 'crown', cx: 0.5, cy: 0.5, r: 0.2 }, g);
  }
  if (c.stack.length > 1) {
    const n = c.stack.length;
    const h = Math.min(0.7 / n, 0.12);
    c.stack.forEach((p, k) => {
      let kind = 'pawn';
      if (p.king) {
        kind = 'king';
      }
      el('rect', { class: `layer ${kind}`, x: 0.04, y: 0.85 - (k + 1) * h, width: 0.1, height: h * 0.85 }, g);
    });
    el('text', { class: 'stack-height', x: 0.84, y: 0.26 }, g).textContent = String(n);
  }
}

const round = (v: number) => Math.round(v * 1000) / 1000;

/**
 * A move that leaves the board: an arrow from the piece past the board's edge in the direction of travel. Only the
 * head takes clicks, standing for the square the piece returns to; the shaft crosses squares other moves may land on.
 */
function drawArrow(svg: SVGSVGElement, a: OffBoardTarget, orientation: Side): void {
  const { start, tip } = offBoardArrow(a.from, a.to);
  const centre = (p: Pos) => {
    const { x, y } = cellXY(p, orientation);
    return { x: x + 0.5, y: y + 0.5 };
  };
  const s = centre(start);
  const t = centre(tip);
  const len = Math.hypot(t.x - s.x, t.y - s.y);
  const ux = (t.x - s.x) / len;
  const uy = (t.y - s.y) / len;
  const bx = t.x - ux * ARROW_HEAD.length;
  const by = t.y - uy * ARROW_HEAD.length;
  el('line', { class: 'hint arrow', x1: round(s.x), y1: round(s.y), x2: round(bx), y2: round(by) }, svg);
  const corners = [
    [t.x, t.y],
    [bx - uy * ARROW_HEAD.halfWidth, by + ux * ARROW_HEAD.halfWidth],
    [bx + uy * ARROW_HEAD.halfWidth, by - ux * ARROW_HEAD.halfWidth],
  ];
  const back = { f: a.returnTo % 10, r: Math.floor(a.returnTo / 10) };
  el('polygon', {
    class: 'target hint arrow-head',
    points: corners.map(([x, y]) => `${round(x)},${round(y)}`).join(' '),
    'data-f': back.f,
    'data-r': back.r,
  }, svg);
}

/** Reads the grid position a click landed on. */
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
