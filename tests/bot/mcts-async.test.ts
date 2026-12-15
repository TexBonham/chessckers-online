import { describe, expect, it, vi } from 'vitest';
import { evaluate } from '../../src/bot/evaluate';
import { mctsMove, mctsMoveAsync, type Evaluator } from '../../src/bot/mcts';
import { newGame } from '../../src/engine/board';
import { movesEqual } from '../../src/engine/rules';
import type { GameState, Move } from '../../src/engine/types';
import { position } from '../engine/helpers';

/** Fixed, cheap stand-ins for a network: priors favour early moves in the list, value follows material. */
const prior = (_s: GameState, moves: Move[]) => {
  const w = moves.map((_, i) => 1 / (i + 2));
  const total = w.reduce((a, b) => a + b, 0);
  return w.map((x) => x / total);
};
const value = (s: GameState) => {
  let sign = 1;
  if (s.sideToMove === 'checkers') {
    sign = -1;
  }
  return 1 / (1 + Math.exp((-sign * evaluate(s)) / 6));
};
const stub: Evaluator = async (s, moves) => ({ priors: prior(s, moves), value: value(s) });

describe('Monte Carlo search with an asynchronous evaluator', () => {
  const s = newGame({ chessColour: 'white' });
  const base = { timeMs: 60_000, seed: 3, maxIterations: 200 };

  it('chooses as the synchronous search does with the same prior, value and seed', async () => {
    const sync = mctsMove(s, { ...base, prior, value, playoutDepth: 0 });
    const asyncResult = await mctsMoveAsync(s, { ...base, evaluate: stub });
    expect(movesEqual(asyncResult.move, sync.move)).toBe(true);
    expect(asyncResult.iterations).toBe(sync.iterations);
  });

  it('reports root visits over the full legal list, summing to the iterations', async () => {
    const r = await mctsMoveAsync(s, { ...base, evaluate: stub });
    expect(r.visits).toHaveLength(r.legal.length);
    expect(r.visits.reduce((a, b) => a + b, 0)).toBe(r.iterations);
    const chosen = r.legal.findIndex((m) => movesEqual(m, r.move));
    expect(r.visits[chosen]).toBe(Math.max(...r.visits));
  });

  it('never asks the evaluator about a finished game', async () => {
    const over = position({ e1: 'K' }, { sideToMove: 'checkers', chessMovesLeft: 1 });
    const evaluateSpy = vi.fn(stub);
    await expect(mctsMoveAsync(over, { ...base, evaluate: evaluateSpy })).rejects.toThrow(/no legal moves/i);
    expect(evaluateSpy).not.toHaveBeenCalled();
  });

  it('mixes seeded noise into the root priors, the same way for the same seed', async () => {
    const noise = { alpha: 0.3, weight: 0.25 };
    const a = await mctsMoveAsync(s, { ...base, evaluate: stub, rootNoise: noise });
    const b = await mctsMoveAsync(s, { ...base, evaluate: stub, rootNoise: noise });
    const plain = await mctsMoveAsync(s, { ...base, evaluate: stub });
    expect(a.visits).toEqual(b.visits);
    expect(a.visits).not.toEqual(plain.visits);
  });
});
