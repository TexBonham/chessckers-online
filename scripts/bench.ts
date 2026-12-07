import { emptyGame, newGame, sq } from '../src/engine/board';
import { applyMove, legalMoves } from '../src/engine/rules';
import type { GameState } from '../src/engine/types';

function rng(seed: number): () => number {
  let x = seed >>> 0;
  return () => {
    x ^= x << 13;
    x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5;
    x >>>= 0;
    return x / 0x100000000;
  };
}

/** Mid-game positions: 20–60 plies into seeded random games. */
function midgame(count: number): GameState[] {
  const out: GameState[] = [];
  const rand = rng(77);
  for (let g = 0; out.length < count; g++) {
    let s = newGame({ chessColour: 'white' });
    const stop = 20 + Math.floor(rand() * 40);
    for (let p = 0; p < stop && !s.result; p++) {
      const moves = legalMoves(s);
      s = applyMove(s, moves[Math.floor(rand() * moves.length)]);
    }
    if (!s.result) {
      out.push(s);
    }
  }
  return out;
}

type Gen = (s: GameState) => unknown[];
type Apply = (s: GameState, m: never) => GameState;

export function measure(name: string, gen: Gen, apply: Apply, positions: GameState[], ms: number): number {
  const rand = rng(3);
  let cycles = 0;
  const start = performance.now();
  while (performance.now() - start < ms) {
    for (const s of positions) {
      const moves = gen(s);
      if (moves.length > 0) {
        apply(s, moves[Math.floor(rand() * moves.length)] as never);
      }
      cycles++;
    }
  }
  const rate = Math.round(cycles / ((performance.now() - start) / 1000));
  console.log(`${name.padEnd(8)} ${rate.toLocaleString('en-US').padStart(9)} generate+apply cycles/s over ${positions.length} positions`);
  return rate;
}

/** Checkers to move with tall all-king stacks among scattered chess pieces: the widest move lists. */
function towers(count: number): GameState[] {
  const out: GameState[] = [];
  const rand = rng(11);
  while (out.length < count) {
    const s = emptyGame();
    s.sideToMove = 'checkers';
    s.chessMovesLeft = 1;
    s.castling = { kingSide: false, queenSide: false };
    s.board[sq(5, 1)] = { side: 'chess', kind: 'K', reversed: false };
    for (let i = 0; i < 8; i++) {
      const at = sq(1 + Math.floor(rand() * 8), 2 + Math.floor(rand() * 6));
      if (s.board[at] === null) {
        s.board[at] = { side: 'chess', kind: 'P', reversed: false };
      }
    }
    for (let i = 0; i < 3; i++) {
      const at = sq(1 + Math.floor(rand() * 8), 2 + Math.floor(rand() * 7));
      if (s.board[at] === null) {
        const stack = [];
        for (let h = 0; h < 8; h++) {
          stack.push({ king: true, colour: 'red' as const });
        }
        s.board[at] = { side: 'checkers', stack };
      }
    }
    if (legalMoves(s).length > 0) {
      out.push(s);
    }
  }
  return out;
}

const positions = midgame(200);
const engine = measure('engine', legalMoves, applyMove as Apply, positions, 3000);
let fastRate = 0;
try {
  const fast = await import('../src/engine/fast');
  fastRate = measure('fast', fast.fastLegalMoves, fast.fastApply as Apply, positions, 3000);
} catch {
  console.log('fast     (not built yet)');
}
if (fastRate > 0) {
  console.log(`speed-up ${(fastRate / engine).toFixed(1)}×`);
  const fast = await import('../src/engine/fast');
  const tall = towers(50);
  const widest = Math.max(...tall.map((s) => fast.fastLegalMoves(s).length));
  measure('towers', fast.fastLegalMoves, fast.fastApply as Apply, tall, 2000);
  console.log(`         (three 8-high king stacks; up to ${widest} legal moves per position)`);
}
