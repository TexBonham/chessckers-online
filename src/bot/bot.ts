import { fastApply, fastLegalMoves, fastResult } from '../engine/fast';
import type { GameState, Move } from '../engine/types';
import { evaluate } from './evaluate';

export interface BotOptions {
  timeMs: number;
  seed: number;
}

export interface Bot {
  /** A move from the engine's legal list for the side to move. Only called on unfinished games. */
  chooseMove(s: GameState, o: BotOptions): Move;
}

/** A bot that needs to wait for its answer, such as one running a network (Node only, for the arena). */
export interface AsyncBot {
  name: string;
  timeMs: number;
  chooseMove(s: GameState, o: BotOptions): Promise<Move>;
}

/** Score of `m` for the side making it, one move deep. */
export function scoreMove(s: GameState, m: Move): number {
  const next = fastApply(s, m);
  next.result = fastResult(next, fastLegalMoves(next));
  if (s.sideToMove === 'checkers') {
    return -evaluate(next);
  }
  return evaluate(next);
}

/** The best one-move-deep move, chosen at random among moves within `slack` points of the best. */
export function greedyMove(s: GameState, rand: () => number, slack: number): Move {
  const legal = fastLegalMoves(s);
  if (legal.length === 0) {
    throw new Error('No legal moves: the game is over');
  }
  const scores = legal.map((m) => scoreMove(s, m));
  const best = Math.max(...scores);
  const near = legal.filter((_, i) => scores[i] >= best - slack);
  return near[Math.floor(rand() * near.length)];
}
