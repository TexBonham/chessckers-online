import type { Net } from '../train/net-core';
import { loadWebNet } from '../train/net-web';
import type { AsyncBot } from './bot';
import { mctsMoveAsync } from './mcts';
import type { Level } from './registry';

/** The shipped model (models/README.md), built into the site as hashed assets. */
export const TRAINED_MODEL = {
  model: new URL('../../models/gen-037.onnx', import.meta.url).href,
  meta: new URL('../../models/gen-037.meta.json', import.meta.url).href,
};

/** The most simulations one move searches: the setting that scored 83% against Hard Search. */
export const TRAINED_SIMULATION_CAP = 2000;

export interface TrainedWebOptions {
  /** Loads the network; default: the shipped model through onnxruntime-web. */
  load?: () => Promise<Net>;
  cap?: number;
}

/**
 * The trained bot in the browser: the network's search (no root noise, the most-visited move) for the think time it is
 * given, up to the simulation cap. The model loads once, when the bot is made.
 */
export async function makeWebTrainedBot(level: Level, o: TrainedWebOptions = {}): Promise<AsyncBot> {
  const load = o.load ?? (() => loadWebNet(TRAINED_MODEL.model, TRAINED_MODEL.meta));
  const cap = o.cap ?? TRAINED_SIMULATION_CAP;
  const net = await load();
  return {
    name: `trained:${level}`,
    timeMs: 0,
    chooseMove: async (s, opts) => {
      const r = await mctsMoveAsync(s, { timeMs: opts.timeMs, seed: opts.seed, maxIterations: cap, evaluate: net.evaluate });
      return r.move;
    },
  };
}
