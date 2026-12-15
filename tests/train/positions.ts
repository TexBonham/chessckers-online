import { newGame } from '../../src/engine/board';
import { applyMove, legalMoves } from '../../src/engine/rules';
import type { GameState } from '../../src/engine/types';
import { seeded } from '../../src/bot/random';
import { position } from '../engine/helpers';

/** The 2026-12-15 report: e6's three-stack can jump g4 onto i2, then the h1 rook off the board, returning to h1. */
export function rookCapturePosition(): GameState {
  return position({ e6: 'ppk', g4: 'P', h1: 'R', a8: 'K' }, { sideToMove: 'checkers', chessMovesLeft: 1 });
}

/** The position with the most legal moves met in a fixed set of random games (big stacks, long chains). */
export function busiestPosition(): GameState {
  const rand = seeded(11);
  let best = newGame({ chessColour: 'white' });
  let most = legalMoves(best).length;
  for (let g = 0; g < 12; g++) {
    let s = newGame({ chessColour: 'white' });
    for (let ply = 0; ply < 80 && s.result === null; ply++) {
      const moves = legalMoves(s);
      if (moves.length > most) {
        most = moves.length;
        best = s;
      }
      s = applyMove(s, moves[Math.floor(rand() * moves.length)]);
    }
  }
  return best;
}
