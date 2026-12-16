// Plays search-bot games for training and appends one record per line to a shard (train/CONTRACT.md, "Teacher records").
// npm run teacher -- --out <shard.jsonl> --games N --seed S [--depth 3] [--max-plies 300] [--easy-plies 8]
// Game i uses seed S + i. Re-running the same command resumes: a partial last line is dropped and replayed.
// Writes <shard>.progress.json after each game and <shard>.done once all N games are in.
import { runShard } from '../src/train/shard-file';
import { playTeacherGame } from '../src/train/teacher';

function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(`--${name}`);
  if (i >= 0 && i + 1 < process.argv.length) {
    return process.argv[i + 1];
  }
  return fallback;
}

const out = arg('out', 'data/teacher.jsonl');
const games = Number(arg('games', '1'));
const seed = Number(arg('seed', '1'));
const depth = Number(arg('depth', '3'));
const maxPlies = Number(arg('max-plies', '300'));
const easyPliesMax = Number(arg('easy-plies', '8'));
for (const [name, v] of [['games', games], ['seed', seed], ['depth', depth], ['max-plies', maxPlies], ['easy-plies', easyPliesMax]] as const) {
  if (!Number.isInteger(v) || v < 0) {
    throw new Error(`--${name} must be a whole number of 0 or more, got ${v}`);
  }
}
await runShard(out, games, { depth, seed }, (i) => playTeacherGame({ seed: seed + i, depth, maxPlies, easyPliesMax }));
