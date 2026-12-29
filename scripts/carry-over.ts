// Carries training records over to this engine version (src/train/carry-over.ts): every game replayed and checked ply
// by ply, the unchanged ones written to a file of the same name in --to and the rest counted by reason.
// npm run carry-over -- --from <folder> --to <empty folder> [--only shard-00.jsonl,shard-01.jsonl]
import { resolve } from 'node:path';
import { carryOverFolder } from '../src/train/carry-over';

function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(`--${name}`);
  if (i >= 0 && i + 1 < process.argv.length) {
    return process.argv[i + 1];
  }
  return fallback;
}

const from = arg('from', '');
const to = arg('to', '');
if (from === '' || to === '') {
  throw new Error('Give --from <folder> and --to <folder>');
}
let only: string[] | undefined;
const names = arg('only', '');
if (names !== '') {
  only = names.split(',');
}
const s = carryOverFolder(resolve(from), resolve(to), only);
const pct = ((100 * s.kept) / Math.max(s.games, 1)).toFixed(2);
console.log(`${s.from} -> ${s.to}: kept ${s.kept} of ${s.games} games (${pct}%) as engine version ${s.engineVersion}`);
for (const [reason, n] of Object.entries(s.refused)) {
  console.log(`  refused ${n}: ${reason}`);
}
