import { existsSync } from 'node:fs';
import type { AsyncBot } from '../bot/bot';
import { mctsMoveAsync } from '../bot/mcts';
import { makeBot, type NamedBot } from '../bot/registry';
import { fastLegalMoves } from '../engine/fast';
import { loadNet } from './net';

export const DEFAULT_SIMULATIONS = 200;

function parseSpec(spec: string): { path: string; simulations: number } {
  const prefix = 'trained:';
  if (!spec.startsWith(prefix)) {
    throw new Error(`Not a trained bot: "${spec}" (use trained:<model.onnx>[:<simulations>])`);
  }
  const rest = spec.slice(prefix.length);
  if (rest.toLowerCase().endsWith('.onnx')) {
    return { path: rest, simulations: DEFAULT_SIMULATIONS };
  }
  const cut = rest.lastIndexOf(':');
  const count = rest.slice(cut + 1);
  if (cut < 0 || !/^\d+$/.test(count)) {
    throw new Error(`Bad simulation count "${count}" in "${spec}": use a whole number of 0 or more`);
  }
  return { path: rest.slice(0, cut), simulations: Number(count) };
}

/**
 * `trained:<model.onnx>[:<simulations>]`: the network's PUCT search (no root noise, the most-visited move), or at 0
 * simulations the move with the highest logit. Named `trained:<model name>:<simulations>`.
 */
export async function makeTrainedBot(spec: string): Promise<AsyncBot> {
  const { path, simulations } = parseSpec(spec);
  if (!existsSync(path)) {
    throw new Error(`Model not found: ${path}`);
  }
  const net = await loadNet(path);
  const name = `trained:${net.meta.name}:${simulations}`;
  if (simulations === 0) {
    return {
      name,
      timeMs: 0,
      chooseMove: async (s) => {
        const legal = fastLegalMoves(s);
        const { logits } = await net.run([{ state: s, moves: legal }]);
        let best = 0;
        for (let i = 1; i < legal.length; i++) {
          if (logits[0][i] > logits[0][best]) {
            best = i;
          }
        }
        return legal[best];
      },
    };
  }
  return {
    name,
    timeMs: 0,
    chooseMove: async (s, o) => {
      const r = await mctsMoveAsync(s, {
        timeMs: Number.MAX_SAFE_INTEGER, seed: o.seed, maxIterations: simulations, evaluate: net.evaluate,
      });
      return r.move;
    },
  };
}

/** Any bot the arena knows: `trained:...` specs here, everything else from the registry. */
export async function makeAnyBot(spec: string): Promise<NamedBot | AsyncBot> {
  if (spec.startsWith('trained:')) {
    return makeTrainedBot(spec);
  }
  return makeBot(spec);
}
