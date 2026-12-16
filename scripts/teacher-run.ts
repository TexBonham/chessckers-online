// Runs many teacher shards in parallel, one child process each, and survives restarts (train/RUNBOOK.md).
// npm run teacher:run -- --dir <run folder> --games 10000 [--workers 14] [--seed 1] [--depth 3] [--max-plies 300]
//   [--easy-plies 8]
// Writes <dir>/plan.json (refuses to resume a folder planned with other settings), one shard-NN.jsonl per worker with
// its .log, <dir>/progress.json every 30 s, and <dir>/DONE once every shard is done. Re-running resumes.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, openSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { shardPlan, summarise, type ShardProgress } from '../src/train/run-status';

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

const dir = arg('dir', '');
if (dir === '') {
  throw new Error('--dir is required');
}
const settings = {
  games: Number(arg('games', '0')),
  workers: Number(arg('workers', '14')),
  seed: Number(arg('seed', '1')),
  depth: Number(arg('depth', '3')),
  maxPlies: Number(arg('max-plies', '300')),
  easyPlies: Number(arg('easy-plies', '8')),
};
const shards = shardPlan(settings.games, settings.workers, settings.seed);
mkdirSync(dir, { recursive: true });
const planFile = join(dir, 'plan.json');
const planText = `${JSON.stringify({ settings, shards }, null, 1)}\n`;
if (existsSync(planFile)) {
  if (readFileSync(planFile, 'utf8') !== planText) {
    throw new Error(`${planFile} was planned with other settings; use a new --dir or the same settings`);
  }
} else {
  writeFileSync(planFile, planText);
}
if (existsSync(join(dir, 'DONE'))) {
  console.log(`${dir}: already DONE`);
  process.exit(0);
}

const tsx = createRequire(import.meta.url).resolve('tsx/cli');
const script = join(dirname(fileURLToPath(import.meta.url)), 'teacher.ts');
const startedAt = Date.now();
const running = new Set<number>();
const resumedDone = new Set<number>();
const failed: string[] = [];

function readShard(k: number): ShardProgress {
  const s = shards[k];
  const file = join(dir, s.file);
  const finished = existsSync(`${file}.done`);
  let done = 0;
  let playedThisRun = 0;
  if (existsSync(`${file}.progress.json`)) {
    const p = JSON.parse(readFileSync(`${file}.progress.json`, 'utf8')) as { done: number; playedThisRun: number };
    done = p.done;
    playedThisRun = p.playedThisRun;
  }
  if (resumedDone.has(k)) {
    playedThisRun = 0;
  }
  return { games: s.games, done, playedThisRun, finished };
}

function report(): void {
  const p = summarise(shards.map((_, k) => readShard(k)), startedAt, Date.now());
  writeAtomic(join(dir, 'progress.json'), `${JSON.stringify({
    ...p, running: running.size, failed, startedAt: new Date(startedAt).toISOString(), updatedAt: new Date().toISOString(),
  })}\n`);
  let rate = 'rate not known yet';
  if (p.gamesPerHour !== null && p.secondsLeft !== null) {
    rate = `${Math.round(p.gamesPerHour)} games/h, ${(p.secondsLeft / 3600).toFixed(1)} h left`;
  }
  console.log(`${new Date().toISOString()}  ${p.done}/${p.games} games, ${p.shardsFinished}/${p.shards} shards done, ${rate}`);
}

function finish(): void {
  report();
  if (failed.length > 0) {
    console.error(`${failed.length} shard(s) failed: ${failed.join(', ')}; re-run the same command to resume`);
    process.exit(1);
  }
  writeFileSync(join(dir, 'DONE'), `${new Date().toISOString()}\n`);
  console.log(`${dir}: DONE`);
  process.exit(0);
}

shards.forEach((s, k) => {
  const file = join(dir, s.file);
  if (existsSync(`${file}.done`)) {
    resumedDone.add(k);
    return;
  }
  const log = openSync(`${file}.log`, 'a');
  const child = spawn(process.execPath, [
    tsx, script, '--out', file, '--games', String(s.games), '--seed', String(s.seed), '--depth', String(settings.depth),
    '--max-plies', String(settings.maxPlies), '--easy-plies', String(settings.easyPlies),
  ], { stdio: ['ignore', log, log], windowsHide: true });
  running.add(k);
  child.on('exit', (code) => {
    running.delete(k);
    if (code !== 0) {
      failed.push(`${s.file} (exit ${code}, see ${s.file}.log)`);
    }
    if (running.size === 0) {
      finish();
    }
  });
});
if (running.size === 0) {
  finish();
}
setInterval(report, 30_000);
report();
