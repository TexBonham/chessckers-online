import type { Cell, CheckersCell, DiagDir, GameOptions, GameState, OrthoDir, Sq } from './types';

export const DIAG: Record<DiagDir, readonly [number, number]> = {
  0: [1, 1],
  1: [-1, 1],
  2: [-1, -1],
  3: [1, -1],
};

export const ORTHO: Record<OrthoDir, readonly [number, number]> = {
  0: [0, 1],
  1: [-1, 0],
  2: [0, -1],
  3: [1, 0],
};

export const DIAG_DIRS: DiagDir[] = [0, 1, 2, 3];
export const ORTHO_DIRS: OrthoDir[] = [0, 1, 2, 3];

/** Checkers move toward rank 1. */
export const CHECKERS_FORWARD_DIAG: DiagDir[] = [2, 3];
export const CHECKERS_FORWARD_ORTHO: OrthoDir = 2;

export const CHESS_BACK_RANK = 1;
export const CHECKERS_BACK_RANK = 8;

const FILES = 'zabcdefghi';

export function sq(f: number, r: number): Sq {
  return r * 10 + f;
}

export function fileOf(s: Sq): number {
  return s % 10;
}

export function rankOf(s: Sq): number {
  return Math.floor(s / 10);
}

export function inGrid(f: number, r: number): boolean {
  return f >= 0 && f <= 9 && r >= 0 && r <= 9;
}

export function onBoard(f: number, r: number): boolean {
  return f >= 1 && f <= 8 && r >= 1 && r <= 8;
}

export function isTransient(f: number, r: number): boolean {
  return inGrid(f, r) && !onBoard(f, r);
}

export function isBlackSquare(s: Sq): boolean {
  return (fileOf(s) + rankOf(s)) % 2 === 0;
}

export function squareName(s: Sq): string {
  return `${FILES[fileOf(s)]}${rankOf(s)}`;
}

export function parseSquare(name: string): Sq {
  const f = FILES.indexOf(name[0]);
  const r = Number(name.slice(1));
  if (f < 0 || !Number.isInteger(r) || !inGrid(f, r)) {
    throw new Error(`Not a square: ${name}`);
  }
  return sq(f, r);
}

export function isReverse(a: DiagDir, b: DiagDir): boolean {
  return (a + 2) % 4 === b;
}

export function newGame(options: GameOptions): GameState {
  const board: Cell[] = new Array<Cell>(100).fill(null);
  const back = ['R', 'N', 'B', 'Q', 'K', 'B', 'N', 'R'] as const;
  for (let f = 1; f <= 8; f++) {
    board[sq(f, 1)] = { side: 'chess', kind: back[f - 1], reversed: false };
    board[sq(f, 2)] = { side: 'chess', kind: 'P', reversed: false };
  }
  for (let r = 6; r <= 8; r++) {
    for (let f = 1; f <= 8; f++) {
      const s = sq(f, r);
      let king = r === 7 && f >= 2 && f <= 7;
      if (options.variants?.pawnMiddleKings === true && (f === 4 || f === 5)) {
        king = false;
      }
      board[s] = { side: 'checkers', stack: [{ king, colour: isBlackSquare(s) ? 'black' : 'red' }] };
    }
  }
  let chessMovesLeft: 1 | 2 = 2;
  if (options.variants?.oneMoveOpening === true) {
    chessMovesLeft = 1;
  }
  return {
    board,
    sideToMove: 'chess',
    chessMovesLeft,
    castling: { kingSide: true, queenSide: true },
    diPassaggio: null,
    corners: { a1: false, h1: false, a8: false, h8: false },
    quietTurns: 0,
    repetition: {},
    turnHadReset: false,
    turn: 0,
    result: null,
    options: { ...options },
  };
}

export function cloneBoard(board: Cell[]): Cell[] {
  return board.map((c) => {
    if (c === null) {
      return null;
    }
    if (c.side === 'chess') {
      return { ...c };
    }
    return { side: 'checkers', stack: c.stack.map((p) => ({ ...p })) } as CheckersCell;
  });
}

export function cloneState(s: GameState): GameState {
  return {
    ...s,
    board: cloneBoard(s.board),
    castling: { ...s.castling },
    diPassaggio: s.diPassaggio ? { ...s.diPassaggio } : null,
    corners: { ...s.corners },
    repetition: { ...s.repetition },
    result: s.result ? { ...s.result } : null,
    options: { ...s.options },
  };
}

/** An empty board with chess to move, for building test and practice positions. */
export function emptyGame(options: GameOptions = { chessColour: 'white' }): GameState {
  const s = newGame(options);
  s.board = new Array<Cell>(100).fill(null);
  return s;
}
