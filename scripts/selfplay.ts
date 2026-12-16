// Plays self-play games with a model and appends one record per line to a JSONL file.
// npm run selfplay -- --model models/dummy.onnx --games 4 --sims 64 --out data/selfplay.jsonl
//   [--seed 1] [--max-plies 300] [--sample-until 30] [--noise-alpha 0.3] [--noise-weight 0.25]
import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { loadNet } from '../src/train/net';
import { playSelfPlayGame } from '../src/train/selfplay';

function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(`--${name}`);
  if (i >= 0 && i + 1 < process.argv.length) {
    return process.argv[i + 1];
  }
  return fallback;
}

async function main(): Promise<void> {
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
  mkdirSync(dirname(out), { recursive: true });
  const net = await loadNet(model);
  for (let g = 0; g < games; g++) {
    const started = Date.now();
    const record = await playSelfPlayGame(net, { ...options, seed: seed + g });
    appendFileSync(out, `${JSON.stringify(record)}\n`);
    let ending = `adjudicated ${record.adjudicated}`;
    if (record.result !== null) {
      ending = `${record.result.winner ?? 'draw'} (${record.result.reason})`;
    }
    console.log(`game ${g + 1}/${games}: ${record.moves.length} plies, ${ending}, ${((Date.now() - started) / 1000).toFixed(1)} s`);
  }
}

void main();
