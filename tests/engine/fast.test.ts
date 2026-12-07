import { describe, expect, it } from 'vitest';
import { newGame, onBoard, sq } from '../../src/engine/board';
import { applyRaw } from '../../src/engine/apply';
import { C1, E1, G1, chessPseudoMoves } from '../../src/engine/chess';
import { chessLegalMoves, findKing, isKingAttacked, squareCapturable } from '../../src/engine/check';
import { checkersCaptureTargets } from '../../src/engine/checkers';
import { fastApply, fastLegalMoves, fastResult, zobrist } from '../../src/engine/fast';
import { applyMove, legalMoves, positionKey } from '../../src/engine/rules';
import type { Cell, ChessKind, ChessMove, GameState, Move } from '../../src/engine/types';

function rng(seed: number) {
  let x = seed >>> 0;
  return () => {
    x ^= x << 13; x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5; x >>>= 0;
    return x / 0x100000000;
  };
}

/** Positions from seeded random playouts, including mid-game stacks, chains and the opening double move. */
function positions(games: number, plies: number): GameState[] {
  const out: GameState[] = [];
  for (let g = 0; g < games; g++) {
    const rand = rng(900 + g);
    let s = newGame({ chessColour: 'white' });
    for (let p = 0; p < plies && !s.result; p++) {
      out.push(s);
      const moves = legalMoves(s);
      s = applyMove(s, moves[Math.floor(rand() * moves.length)]);
    }
  }
  return out;
}

function key(m: Move): string {
  if (m.side === 'checkers' && m.kind === 'ortho') {
    return JSON.stringify({ ...m, flips: [...m.flips].sort() });
  }
  return JSON.stringify(m);
}
const SAMPLE = positions(28, 80);

describe('fast path agrees with the rules engine', () => {
  it('has enough positions to mean something', () => {
    expect(SAMPLE.length).toBeGreaterThan(1500);
  });

  it('lists the same legal moves', () => {
    for (const s of SAMPLE) {
      expect(fastLegalMoves(s).map(key).sort()).toEqual(legalMoves(s).map(key).sort());
    }
  }, 60_000);

  it('applies moves to the same board, turn, corners and quiet count', () => {
    const rand = rng(5);
    for (const s of SAMPLE) {
      const moves = legalMoves(s);
      for (let i = 0; i < 2; i++) {
        const m = moves[Math.floor(rand() * moves.length)];
        const slow = applyMove(s, m);
        const fast = fastApply(s, m);
        expect(fast.board).toEqual(slow.board);
        expect([fast.sideToMove, fast.chessMovesLeft, fast.quietTurns, fast.turn, fast.turnHadReset]).toEqual([slow.sideToMove, slow.chessMovesLeft, slow.quietTurns, slow.turn, slow.turnHadReset]);
        expect([fast.corners, fast.castling, fast.diPassaggio]).toEqual([slow.corners, slow.castling, slow.diPassaggio]);
        if (slow.result?.reason !== 'repetition') {
          expect(fastResult(fast, fastLegalMoves(fast))).toEqual(slow.result);
        }
      }
    }
  }, 120_000);

  it('hashes positions the same exactly when positionKey is the same', () => {
    const seen = new Map<string, string>();
    for (const s of SAMPLE) {
      const z = zobrist(s);
      const k = positionKey(s);
      if (seen.has(z)) {
        expect(seen.get(z)).toBe(k);
      }
      seen.set(z, k);
    }
    const keys = new Set(SAMPLE.map(positionKey));
    expect(new Set(SAMPLE.map(zobrist)).size).toBe(keys.size);
  });
});

/** The pre-fast-path legality filter: full-state apply plus the whole capture-target search. */
function referenceChessLegal(s: GameState): ChessMove[] {
  const attacked = (board: Cell[]) => {
    const king = findKing(board);
    return king !== null && checkersCaptureTargets(board).has(king);
  };
  return chessPseudoMoves(s).filter((m) => {
    const mover = s.board[m.from];
    if (m.from === E1 && (m.to === G1 || m.to === C1) && mover?.side === 'chess' && mover.kind === 'K') {
      const through = m.to === G1 ? sq(6, 1) : sq(4, 1);
      const copy = s.board.slice();
      copy[m.from] = null;
      copy[through] = { side: 'chess', kind: 'K', reversed: false };
      if (attacked(s.board) || checkersCaptureTargets(copy).has(through)) {
        return false;
      }
    }
    return !attacked(applyRaw(s, m).state.board);
  });
}

/** Random boards with tall stacks, kings, and chess pieces scattered for chains to run through. */
function fuzzBoard(rand: () => number): Cell[] {
  const board: Cell[] = new Array<Cell>(100).fill(null);
  const empty = () => {
    for (;;) {
      const s = sq(1 + Math.floor(rand() * 8), 1 + Math.floor(rand() * 8));
      if (board[s] === null) {
        return s;
      }
    }
  };
  board[empty()] = { side: 'chess', kind: 'K', reversed: false };
  const kinds: ChessKind[] = ['Q', 'R', 'B', 'N', 'P'];
  const chess = Math.floor(rand() * 10);
  for (let i = 0; i < chess; i++) {
    board[empty()] = { side: 'chess', kind: kinds[Math.floor(rand() * kinds.length)], reversed: rand() < 0.2 };
  }
  const stacks = 3 + Math.floor(rand() * 12);
  for (let i = 0; i < stacks; i++) {
    const height = 1 + Math.floor(rand() * rand() * 5);
    const stack = [];
    for (let h = 0; h < height; h++) {
      stack.push({ king: rand() < 0.4, colour: 'black' as const });
    }
    board[empty()] = { side: 'checkers', stack };
  }
  return board;
}

describe('board-only check test', () => {
  it('finds exactly the squares the full capture search finds, on fuzzed boards', () => {
    const rand = rng(41);
    let attackedBoards = 0;
    for (let i = 0; i < 3000; i++) {
      const board = fuzzBoard(rand);
      const targets = checkersCaptureTargets(board);
      for (let s = 0; s < 100; s++) {
        const c = board[s];
        if (c !== null && c.side === 'chess' && onBoard(s % 10, Math.floor(s / 10))) {
          expect(squareCapturable(board, s)).toBe(targets.has(s));
        }
      }
      const king = findKing(board) as number;
      expect(isKingAttacked(board)).toBe(targets.has(king));
      if (targets.has(king)) {
        attackedBoards++;
      }
    }
    expect(attackedBoards).toBeGreaterThan(300);
  }, 60_000);

  it('leaves the chess legal moves unchanged on every sampled position', () => {
    for (const s of SAMPLE) {
      if (s.sideToMove === 'chess') {
        expect(chessLegalMoves(s).map(key).sort()).toEqual(referenceChessLegal(s).map(key).sort());
      }
    }
  }, 120_000);

  it('does not mutate the board it is given', () => {
    const rand = rng(8);
    for (let i = 0; i < 200; i++) {
      const board = fuzzBoard(rand);
      const before = JSON.stringify(board);
      isKingAttacked(board);
      expect(JSON.stringify(board)).toBe(before);
    }
  });
});
