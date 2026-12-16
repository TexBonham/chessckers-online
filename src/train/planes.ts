import { isTransient, sq } from '../engine/board';
import { positionKey } from '../engine/rules';
import type { ChessKind, GameState } from '../engine/types';

/**
 * The network's view of a position (spec 2026-12-06 §3): one 10×10 plane per entry, board plus transient ring, value
 * for plane p at square s at index p * 100 + s. The order is part of the model contract (train/CONTRACT.md).
 */
export const PLANES: readonly string[] = [
  'chess-K', 'chess-Q', 'chess-R', 'chess-B', 'chess-N', 'chess-P', 'chess-P-reversed',
  'stack-height', 'stack-pawns', 'stack-kings', 'top-is-king',
  'ring',
  'chess-to-move', 'chess-two-moves', 'castle-king-side', 'castle-queen-side',
  'corners-visited', 'quiet-turns', 'repetitions', 'di-passaggio',
];

/** Stack counts are divided by this so ordinary stacks land in [0, 1]. */
const STACK_SCALE = 4;
const CORNER_SQUARES: Record<'a1' | 'h1' | 'a8' | 'h8', number> = { a1: sq(1, 1), h1: sq(8, 1), a8: sq(1, 8), h8: sq(8, 8) };

const index = (name: string) => PLANES.indexOf(name) * 100;

export function encodePlanes(s: GameState): Float32Array {
  const x = new Float32Array(PLANES.length * 100);
  const fill = (name: string, value: number) => {
    x.fill(value, index(name), index(name) + 100);
  };

  s.board.forEach((c, i) => {
    if (c === null) {
      return;
    }
    if (c.side === 'chess') {
      let name = `chess-${c.kind as ChessKind}`;
      if (c.kind === 'P' && c.reversed) {
        name = 'chess-P-reversed';
      }
      x[index(name) + i] = 1;
      return;
    }
    const kings = c.stack.filter((p) => p.king).length;
    x[index('stack-height') + i] = c.stack.length / STACK_SCALE;
    x[index('stack-pawns') + i] = (c.stack.length - kings) / STACK_SCALE;
    x[index('stack-kings') + i] = kings / STACK_SCALE;
    if (c.stack[c.stack.length - 1].king) {
      x[index('top-is-king') + i] = 1;
    }
  });

  for (let i = 0; i < 100; i++) {
    if (isTransient(i % 10, Math.floor(i / 10))) {
      x[index('ring') + i] = 1;
    }
  }
  if (s.sideToMove === 'chess') {
    fill('chess-to-move', 1);
    if (s.chessMovesLeft === 2) {
      fill('chess-two-moves', 1);
    }
  }
  if (s.castling.kingSide) {
    fill('castle-king-side', 1);
  }
  if (s.castling.queenSide) {
    fill('castle-queen-side', 1);
  }
  for (const corner of Object.keys(CORNER_SQUARES) as (keyof typeof CORNER_SQUARES)[]) {
    if (s.corners[corner]) {
      x[index('corners-visited') + CORNER_SQUARES[corner]] = 1;
    }
  }
  fill('quiet-turns', s.quietTurns / 100);
  fill('repetitions', (s.repetition[positionKey(s)] ?? 0) / 3);
  if (s.diPassaggio !== null) {
    x[index('di-passaggio') + s.diPassaggio.passed] = 1;
  }
  return x;
}
