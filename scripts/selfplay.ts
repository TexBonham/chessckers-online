// Plays self-play games with a model and appends one record per line to a JSONL shard.
// npm run selfplay -- --model models/dummy.onnx --games 4 --sims 64 --out data/selfplay.jsonl
//   [--seed 1] [--max-plies 300] [--sample-until 30] [--noise-alpha 0.3] [--noise-weight 0.25]
// Game i uses seed S + i. Re-running the same command resumes: a partial last line is dropped and replayed.
// Writes <out>.progress.json after each game and <out>.done once all games are in.
import { loadNet } from '../src/train/net';
import { playSelfPlayGame } from '../src/train/selfplay';
import { runShard } from '../src/train/shard-file';

function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(`--${name}`);
  if (i >= 0 && i + 1 < process.argv.length) {
    return process.argv[i + 1];
  }
  return fallback;
}

const model = arg('model', 'models/dummy.onnx');
const out = arg('out', 'data/selfplay.jsonl');
const games = Number(arg('games', '1'));
const seed = Number(arg('seed', '1'));
const options = {
  simulations: Number(arg('sims', '64')),
  maxPlies: Number(arg('max-plies', '300')),
  sampleUntilPly: Number(arg('sample-until', '30')),
  rootNoise: { alpha: Number(arg('noise-alpha', '0.3')), weight: Number(arg('noise-weight', '0.25')) },
};
const net = await loadNet(model);
await runShard(out, games, { model: net.meta.name, seed, sims: options.simulations }, (i) => playSelfPlayGame(net, { ...options, seed: seed + i }));
