// Plays search-bot games for training and appends one record per line to a shard (train/CONTRACT.md, "Teacher records").
// npm run teacher -- --out <shard.jsonl> --games N --seed S [--depth 3] [--max-plies 300] [--easy-plies 8]
// Game i uses seed S + i. Re-running the same command resumes: a partial last line is dropped and replayed.
// Writes <shard>.progress.json after each game and <shard>.done once all N games are in.
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { playTeacherGame, resumePoint } from '../src/train/teacher';

function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(`--${name}`);
  if (i >= 0 && i + 1 < process.argv.length) {
    return process.argv[i + 1];
  }
  return fallback;
}

function writeAtomic(file: string, text: string): void {
  writeFileSync(`${file}.tmp`, text);
  renameSync(`${file}.tmp`, file);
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

mkdirSync(dirname(out), { recursive: true });
let done = 0;
if (existsSync(out)) {
  const text = readFileSync(out, 'utf8');
  const r = resumePoint(text);
  if (r.keep !== text) {
    writeFileSync(out, r.keep);
    console.log(`${out}: dropped a partial last record`);
  }
  done = r.complete;
}
if (done > games) {
  throw new Error(`${out} already holds ${done} games, more than --games ${games}`);
}
let plies = 0;
let seconds = 0;
let played = 0;
function progress(): void {
  let secondsPerGame: number | null = null;
  if (played > 0) {
    secondsPerGame = seconds / played;
  }
  writeAtomic(`${out}.progress.json`, `${JSON.stringify({
    games, done, depth, seed, playedThisRun: played, pliesThisRun: plies, secondsPerGame,
    updatedAt: new Date().toISOString(),
  })}\n`);
}
progress();
for (let i = done; i < games; i++) {
  const started = performance.now();
  const record = playTeacherGame({ seed: seed + i, depth, maxPlies, easyPliesMax });
  appendFileSync(out, `${JSON.stringify(record)}\n`);
  done++;
  played++;
  plies += record.plies.length;
  seconds += (performance.now() - started) / 1000;
  progress();
}
writeFileSync(`${out}.done`, `${new Date().toISOString()}\n`);
console.log(`${out}: ${done}/${games} games`);
