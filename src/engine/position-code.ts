import { isTransient, parseSquare, sq, squareName } from './board';
import { legalMoves, terminalResult } from './rules';
import type { Cell, CheckerPiece, ChessKind, GameState, Side } from './types';

/**
 * Position codes: one line of text holding everything needed to carry on from a position (design 2026-12-15 §3.1).
 *
 * `ck1/<board>/<side>/<chess moves left>/<castling>/<corners>/<quiet>/<turn>/<di passaggio>/<colour>/<reset>`
 *
 * Board: ranks 9 down to 0 separated by `.`, files z to i; a number is a run of empty squares; a chess piece is its
 * letter, lower case when reversed; a checkers stack is `(...)`, bottom first, each piece `r`/`b` then `p`/`k`.
 * Repetition history is not carried: a decoded position starts counting afresh, as the opening does.
 */
export const POSITION_CODE_VERSION = 'ck1';

const FIELD_COUNT = 11;
const CHESS_KINDS = 'KQRBNP';
const CORNERS = ['a1', 'h1', 'a8', 'h8'] as const;
const COLOUR_LETTER = { red: 'r', black: 'b' } as const;
const LETTER_COLOUR = { r: 'red', b: 'black' } as const;
const SIDE_LETTER = { chess: 'c', checkers: 'x' } as const;
const CHESS_COLOUR_LETTER = { white: 'w', black: 'b' } as const;

export class PositionCodeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PositionCodeError';
  }
}

function encodeCell(c: Exclude<Cell, null>): string {
  if (c.side === 'chess') {
    if (c.reversed) {
      return c.kind.toLowerCase();
    }
    return c.kind;
  }
  const pieces = c.stack.map((p) => {
    let kind = 'p';
    if (p.king) {
      kind = 'k';
    }
    return COLOUR_LETTER[p.colour] + kind;
  });
  return `(${pieces.join('')})`;
}

export function encodePosition(s: GameState): string {
  const ranks: string[] = [];
  for (let r = 9; r >= 0; r--) {
    let rank = '';
    let empty = 0;
    for (let f = 0; f <= 9; f++) {
      const c = s.board[sq(f, r)];
      if (c === null) {
        empty++;
        continue;
      }
      if (empty > 0) {
        rank += String(empty);
        empty = 0;
      }
      rank += encodeCell(c);
    }
    if (empty > 0) {
      rank += String(empty);
    }
    ranks.push(rank);
  }
  let castling = '';
  if (s.castling.kingSide) {
    castling += 'K';
  }
  if (s.castling.queenSide) {
    castling += 'Q';
  }
  const corners = CORNERS.filter((k) => s.corners[k]).join('');
  let diPassaggio = '-';
  if (s.diPassaggio !== null) {
    diPassaggio = `${squareName(s.diPassaggio.passed)}-${squareName(s.diPassaggio.checker)}`;
  }
  return [
    POSITION_CODE_VERSION,
    ranks.join('.'),
    SIDE_LETTER[s.sideToMove],
    String(s.chessMovesLeft),
    castling || '-',
    corners || '-',
    String(s.quietTurns),
    String(s.turn),
    diPassaggio,
    CHESS_COLOUR_LETTER[s.options.chessColour],
    String(Number(s.turnHadReset)),
  ].join('/');
}

function decodeRank(text: string, r: number, board: Cell[]): void {
  let f = 0;
  let i = 0;
  const place = (c: Cell) => {
    if (f > 9) {
      throw new PositionCodeError(`The board's rank ${r} has more than 10 squares.`);
    }
    board[sq(f, r)] = c;
    f++;
  };
  while (i < text.length) {
    const ch = text[i];
    if (/[0-9]/.test(ch)) {
      let j = i;
      while (j < text.length && /[0-9]/.test(text[j])) {
        j++;
      }
      const run = Number(text.slice(i, j));
      if (run === 0 || f + run > 10) {
        throw new PositionCodeError(`The board's rank ${r} has ${f + run} squares; it needs 10.`);
      }
      f += run;
      i = j;
    } else if (CHESS_KINDS.includes(ch.toUpperCase()) && ch !== '(') {
      place({ side: 'chess', kind: ch.toUpperCase() as ChessKind, reversed: ch !== ch.toUpperCase() });
      i++;
    } else if (ch === '(') {
      const close = text.indexOf(')', i);
      if (close < 0) {
        throw new PositionCodeError(`A checkers stack on rank ${r} has no closing ")".`);
      }
      const inner = text.slice(i + 1, close);
      if (inner.length === 0 || inner.length % 2 !== 0 || !/^([rb][pk])+$/.test(inner)) {
        throw new PositionCodeError(`"(${inner})" on rank ${r} is not a checkers stack: each piece is r or b, then p or k.`);
      }
      const stack: CheckerPiece[] = [];
      for (let k = 0; k < inner.length; k += 2) {
        stack.push({ colour: LETTER_COLOUR[inner[k] as 'r' | 'b'], king: inner[k + 1] === 'k' });
      }
      place({ side: 'checkers', stack });
      i = close + 1;
    } else {
      throw new PositionCodeError(`"${ch}" on rank ${r} is not a piece.`);
    }
  }
  if (f !== 10) {
    throw new PositionCodeError(`The board's rank ${r} has ${f} squares; it needs 10.`);
  }
}

function oneOf<T>(value: string, options: Record<string, T>, what: string): T {
  if (!Object.prototype.hasOwnProperty.call(options, value)) {
    const allowed = Object.keys(options).join(', ');
    throw new PositionCodeError(`${what} must be one of ${allowed}, not "${value}".`);
  }
  return options[value];
}

function count(value: string, what: string): number {
  if (!/^[0-9]{1,6}$/.test(value)) {
    throw new PositionCodeError(`${what} must be a whole number, not "${value}".`);
  }
  return Number(value);
}

function square(name: string, what: string): number {
  try {
    return parseSquare(name);
  } catch {
    throw new PositionCodeError(`${what}: "${name}" is not a square.`);
  }
}

/** What stops a position from being played: the editor shows these, and decoding refuses them. */
export function positionProblems(s: GameState): string[] {
  const problems: string[] = [];
  let kings = 0;
  const offBoard: string[] = [];
  s.board.forEach((c, i) => {
    if (c?.side !== 'chess') {
      return;
    }
    if (c.kind === 'K') {
      kings++;
    }
    if (isTransient(i % 10, Math.floor(i / 10))) {
      offBoard.push(squareName(i));
    }
  });
  if (kings !== 1) {
    problems.push(`The chess side needs exactly one chess king (found ${kings}).`);
  }
  if (offBoard.length > 0) {
    problems.push(`Chess pieces stay on the 8×8 board, not the transient ring (found on ${offBoard.join(', ')}).`);
  }
  if (s.chessMovesLeft === 2 && s.sideToMove !== 'chess') {
    problems.push('Only chess can have two moves left this turn.');
  }
  const dp = s.diPassaggio;
  if (dp !== null && (s.board[dp.passed] !== null || s.board[dp.checker]?.side !== 'checkers')) {
    problems.push(
      `A pending di passaggio needs ${squareName(dp.passed)} empty and a checker on ${squareName(dp.checker)}.`,
    );
  }
  return problems;
}

/** Reads a position code. Whitespace anywhere is ignored, so a code pasted from chat or email still loads. */
export function decodePosition(input: string): GameState {
  const code = input.replace(/\s+/g, '');
  if (code === '') {
    throw new PositionCodeError('The position code is empty.');
  }
  const fields = code.split('/');
  if (fields[0] !== POSITION_CODE_VERSION) {
    throw new PositionCodeError(
      `This is not a position code this version understands (it should start "${POSITION_CODE_VERSION}/").`,
    );
  }
  if (fields.length !== FIELD_COUNT) {
    throw new PositionCodeError(`A position code has ${FIELD_COUNT} fields separated by "/"; this one has ${fields.length}.`);
  }
  const [, boardField, side, movesLeft, castlingField, cornersField, quiet, turn, dp, colour, reset] = fields;

  const ranks = boardField.split('.');
  if (ranks.length !== 10) {
    throw new PositionCodeError(`The board needs 10 ranks separated by "."; this code has ${ranks.length}.`);
  }
  const board: Cell[] = new Array(100).fill(null);
  ranks.forEach((text, i) => decodeRank(text, 9 - i, board));

  const castling = oneOf(castlingField, {
    '-': { kingSide: false, queenSide: false },
    K: { kingSide: true, queenSide: false },
    Q: { kingSide: false, queenSide: true },
    KQ: { kingSide: true, queenSide: true },
  }, 'Castling');

  const corners = { a1: false, h1: false, a8: false, h8: false };
  if (cornersField !== '-') {
    const names = cornersField.match(/../g) ?? [];
    if (names.join('') !== cornersField || names.some((n) => !(CORNERS as readonly string[]).includes(n))) {
      throw new PositionCodeError(`Corners visited must be "-" or names from a1, h1, a8, h8, not "${cornersField}".`);
    }
    for (const n of names) {
      corners[n as (typeof CORNERS)[number]] = true;
    }
  }

  let diPassaggio: GameState['diPassaggio'] = null;
  if (dp !== '-') {
    const halves = dp.split('-');
    if (halves.length !== 2) {
      throw new PositionCodeError(`Di passaggio must be "-" or two squares such as "d7-d6", not "${dp}".`);
    }
    diPassaggio = { passed: square(halves[0], 'Di passaggio'), checker: square(halves[1], 'Di passaggio') };
  }

  const state: GameState = {
    board,
    sideToMove: oneOf<Side>(side, { c: 'chess', x: 'checkers' }, 'The side to move (c for chess, x for checkers)'),
    chessMovesLeft: oneOf<1 | 2>(movesLeft, { 1: 1, 2: 2 }, "Chess's moves left this turn"),
    castling,
    diPassaggio,
    corners,
    quietTurns: count(quiet, 'The 50-move count'),
    repetition: {},
    turnHadReset: oneOf(reset, { 0: false, 1: true }, 'The turn-reset flag'),
    turn: count(turn, 'The turn number'),
    result: null,
    options: { chessColour: oneOf<'white' | 'black'>(colour, { w: 'white', b: 'black' }, 'The chess colour') },
  };
  const problems = positionProblems(state);
  if (problems.length > 0) {
    throw new PositionCodeError(problems.join(' '));
  }
  state.result = terminalResult(state, legalMoves(state), true);
  return state;
}
