import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { TRAINED_MODEL, TRAINED_SIMULATION_CAP, makeWebTrainedBot } from '../../src/bot/trained-web';
import { newGame } from '../../src/engine/board';
import { legalMoves } from '../../src/engine/rules';
import { loadNet } from '../../src/train/net';
import type { Net } from '../../src/train/net-core';

/** The dummy model through the Node loader, counting the positions the search evaluates. */
async function countingDummy(): Promise<{ net: Net; calls: () => number }> {
  const net = await loadNet(join('models', 'dummy.onnx'));
  let calls = 0;
  return {
    net: { ...net, evaluate: (s, m) => { calls++; return net.evaluate(s, m); } },
    calls: () => calls,
  };
}

describe('the trained bot in the browser', () => {
  it('ships gen-037, its metadata beside it, and searches at most 2,000 simulations a move', () => {
    expect(TRAINED_MODEL.model).toMatch(/models\/gen-037\.onnx$/);
    expect(TRAINED_MODEL.meta).toMatch(/models\/gen-037\.meta\.json$/);
    expect(TRAINED_SIMULATION_CAP).toBe(2000);
  });

  it('plays a legal move within the time it is given, named by its level', async () => {
    const { net } = await countingDummy();
    const bot = await makeWebTrainedBot('medium', { load: async () => net });
    expect(bot.name).toBe('trained:medium');
    const s = newGame({ chessColour: 'white' });
    const start = performance.now();
    const m = await bot.chooseMove(s, { timeMs: 50, seed: 1 });
    expect(performance.now() - start).toBeLessThan(1500);
    expect(legalMoves(s)).toContainEqual(m);
  });

  it('stops at its simulation cap when time is plentiful', async () => {
    // Each simulation evaluates at most two positions (expanding a node and scoring its child), plus the root once.
    const evaluations = async (cap: number) => {
      const { net, calls } = await countingDummy();
      const bot = await makeWebTrainedBot('hard', { load: async () => net, cap });
      await bot.chooseMove(newGame({ chessColour: 'white' }), { timeMs: 60_000, seed: 1 });
      return calls();
    };
    const five = await evaluations(5);
    const twenty = await evaluations(20);
    expect(five).toBeLessThanOrEqual(2 * 5 + 1);
    expect(twenty).toBeLessThanOrEqual(2 * 20 + 1);
    expect(twenty).toBeGreaterThan(five);
  });

  it('loads the model once, when the bot is made', async () => {
    let loads = 0;
    const { net } = await countingDummy();
    const bot = await makeWebTrainedBot('easy', { load: async () => { loads++; return net; } });
    const s = newGame({ chessColour: 'white' });
    await bot.chooseMove(s, { timeMs: 20, seed: 1 });
    await bot.chooseMove(s, { timeMs: 20, seed: 2 });
    expect(loads).toBe(1);
  });
});
