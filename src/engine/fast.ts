import { applyInPlace } from './apply';
import { advanceTurn, legalMoves, terminalResult } from './rules';
import type { GameState, Move, Result } from './types';

/** Legal moves for search. The same list the rules engine gives; bots call this name. */
export function fastLegalMoves(s: GameState): Move[] {
  return legalMoves(s);
}

/**
 * Plays a move known to be legal: no validation, no repetition bookkeeping (search hashes positions itself),
 * no scoring — call fastResult with the next position's moves. The board is copied shallowly: the engine
 * replaces cells and never edits one, so states may share cell objects.
 */
export function fastApply(s: GameState, m: Move): GameState {
  const next: GameState = { ...s, board: s.board.slice(), result: null };
  const resetsQuiet = applyInPlace(next, m);
  advanceTurn(s, next, resetsQuiet);
  return next;
}

/** The game result for `s` given its legal moves, ignoring repetition. */
export function fastResult(s: GameState, legal: Move[]): Result | null {
  // A position in the middle of a turn exists only during chess's opening double move, before any quiet
  // turn has passed, so the fifty-move test needs no turn boundary here.
  return terminalResult(s, legal, true);
}

const LEVELS = 32;
const CHESS_CODES = 12;
const CHESS_BASE = 0;
const CHECKERS_BASE = CHESS_BASE + 100 * CHESS_CODES;
const PASSED_BASE = CHECKERS_BASE + 100 * LEVELS * 2;
const DP_CHECKER_BASE = PASSED_BASE + 100;
const SIDE = DP_CHECKER_BASE + 100;
const DOUBLE_MOVE = SIDE + 1;
const CASTLE_KING = DOUBLE_MOVE + 1;
const CASTLE_QUEEN = CASTLE_KING + 1;
const CORNER_BASE = CASTLE_QUEEN + 1;
const KEY_COUNT = CORNER_BASE + 4;
const KIND_CODE: Record<string, number> = { K: 0, Q: 1, R: 2, B: 3, N: 4, P: 5 };

/** Fixed seed so every worker and every run hashes the same position to the same key. */
function keyTable(seed: number): Uint32Array {
  const keys = new Uint32Array(KEY_COUNT);
  let x = seed;
  for (let i = 0; i < KEY_COUNT; i++) {
    x ^= x << 13;
    x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5;
    x >>>= 0;
    keys[i] = x;
  }
  return keys;
}

const HI = keyTable(0x9e3779b9);
const LO = keyTable(0x85ebca6b);

/** A 64-bit Zobrist key for exactly what positionKey identifies (stack order and corners; not colours). */
export function zobrist(s: GameState): string {
  let hi = 0;
  let lo = 0;
  const mix = (i: number) => {
    hi ^= HI[i];
    lo ^= LO[i];
  };
  for (let at = 0; at < 100; at++) {
    const c = s.board[at];
    if (c === null) {
      continue;
    }
    if (c.side === 'chess') {
      let code = KIND_CODE[c.kind];
      if (c.reversed) {
        code += 6;
      }
      mix(CHESS_BASE + at * CHESS_CODES + code);
      continue;
    }
    if (c.stack.length > LEVELS) {
      throw new Error(`Stack taller than ${LEVELS}`);
    }
    for (let level = 0; level < c.stack.length; level++) {
      let king = 0;
      if (c.stack[level].king) {
        king = 1;
      }
      mix(CHECKERS_BASE + (at * LEVELS + level) * 2 + king);
    }
  }
  if (s.diPassaggio !== null) {
    mix(PASSED_BASE + s.diPassaggio.passed);
    mix(DP_CHECKER_BASE + s.diPassaggio.checker);
  }
  if (s.sideToMove === 'checkers') {
    mix(SIDE);
  }
  if (s.chessMovesLeft === 2) {
    mix(DOUBLE_MOVE);
  }
  if (s.castling.kingSide) {
    mix(CASTLE_KING);
  }
  if (s.castling.queenSide) {
    mix(CASTLE_QUEEN);
  }
  const corners = [s.corners.a1, s.corners.h1, s.corners.a8, s.corners.h8];
  for (let i = 0; i < 4; i++) {
    if (corners[i]) {
      mix(CORNER_BASE + i);
    }
  }
  return (hi >>> 0).toString(16).padStart(8, '0') + (lo >>> 0).toString(16).padStart(8, '0');
}
