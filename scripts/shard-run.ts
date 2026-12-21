// Runs a job as parallel shards, one child process each, and survives restarts (train/RUNBOOK.md).
//   teacher:  --kind teacher  --dir D --games N [--workers 14] [--seed 1] [--depth 3] [--max-plies 300] [--easy-plies 8]
//   selfplay: --kind selfplay --dir D --games N --model M [--workers 14] [--seed 1] [--sims 400] [--max-plies 300]
//             [--sample-until 30] [--noise-alpha 0.3] [--noise-weight 0.25]
//   arena:    --kind arena    --dir D --games N --a A --b B [--workers 8] [--seed 1] [--time 0] [--max 300]
//             [--ponder-ms 0]
// Writes D/plan.json (a folder planned with other settings is refused), one shard per worker with its .log,
// D/progress.json every 30 s, for arena the merged D/report.json, and D/DONE at the end. Re-running resumes:
// teacher and self-play shards continue from their last whole game, an unfinished arena shard is replayed.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { MatchReport } from '../src/bot/registry';
import { writeAtomic } from '../src/train/atomic-file';
import { mergeReports } from '../src/train/ladder';
import { arenaArgs, shardPlan, summarise, type ArenaSettings, type Shard, type ShardProgress } from '../src/train/run-status';

function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(`--${name}`);
  if (i >= 0 && i + 1 < process.argv.length) {
    return process.argv[i + 1];
  }
  return fallback;
}

const kind = arg('kind', 'teacher');
const dir = arg('dir', '');
if (dir === '') {
  throw new Error('--dir is required');
}
const here = dirname(fileURLToPath(import.meta.url));

interface Job {
  settings: Record<string, string | number>;
  extension: string;
  /** The child's script and arguments for one shard. */
  command(shard: Shard, file: string): string[];
}

function makeJob(): Job {
  const games = Number(arg('games', '0'));
  if (kind === 'teacher') {
    // Same keys, same order as the first teacher runs, so their folders still resume.
    const settings = {
      games, workers: Number(arg('workers', '14')), seed: Number(arg('seed', '1')), depth: Number(arg('depth', '3')),
      maxPlies: Number(arg('max-plies', '300')), easyPlies: Number(arg('easy-plies', '8')),
    };
    return {
      settings, extension: '.jsonl',
      command: (s, file) => [join(here, 'teacher.ts'), '--out', file, '--games', String(s.games), '--seed', String(s.seed),
        '--depth', String(settings.depth), '--max-plies', String(settings.maxPlies), '--easy-plies', String(settings.easyPlies)],
    };
  }
  if (kind === 'selfplay') {
    const settings = {
      kind, games, workers: Number(arg('workers', '14')), seed: Number(arg('seed', '1')), model: arg('model', ''),
      sims: Number(arg('sims', '400')), maxPlies: Number(arg('max-plies', '300')), sampleUntil: Number(arg('sample-until', '30')),
      noiseAlpha: Number(arg('noise-alpha', '0.3')), noiseWeight: Number(arg('noise-weight', '0.25')),
    };
    if (settings.model === '') {
      throw new Error('--model is required for self-play');
    }
    return {
      settings, extension: '.jsonl',
      command: (s, file) => [join(here, 'selfplay.ts'), '--model', settings.model, '--out', file, '--games', String(s.games),
        '--seed', String(s.seed), '--sims', String(settings.sims), '--max-plies', String(settings.maxPlies),
        '--sample-until', String(settings.sampleUntil), '--noise-alpha', String(settings.noiseAlpha),
        '--noise-weight', String(settings.noiseWeight)],
    };
  }
  if (kind === 'arena') {
    const base = {
      kind, games, workers: Number(arg('workers', '8')), seed: Number(arg('seed', '1')), a: arg('a', ''), b: arg('b', ''),
      time: Number(arg('time', '0')), max: Number(arg('max', '300')),
    };
    if (base.a === '' || base.b === '') {
      throw new Error('--a and --b are required for an arena run');
    }
    const match: ArenaSettings = { ...base, ponderMs: Number(arg('ponder-ms', '0')) };
    // Only a think time above 0 goes in the plan, so folders planned before --ponder-ms existed still resume.
    let settings: Record<string, string | number> = base;
    if (match.ponderMs !== undefined && match.ponderMs > 0) {
      settings = { ...base, ponderMs: match.ponderMs };
    }
    return {
      settings, extension: '.json',
      // An arena shard's "seed" in the plan is its first game index; the match seed is the same for every shard.
      command: (s, file) => arenaArgs(join(here, 'arena.ts'), match, s.games, s.seed, file),
    };
  }
  throw new Error(`Unknown --kind ${kind}: use teacher, selfplay or arena`);
}

const job = makeJob();
let planSeed = Number(job.settings.seed);
if (kind === 'arena') {
  planSeed = 0;
}
const shards = shardPlan(Number(job.settings.games), Number(job.settings.workers), planSeed)
  .map((s) => ({ ...s, file: s.file.replace(/\.jsonl$/, job.extension) }));
mkdirSync(dir, { recursive: true });
const planFile = join(dir, 'plan.json');
const planText = `${JSON.stringify({ settings: job.settings, shards }, null, 1)}\n`;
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
    try {
      const p = JSON.parse(readFileSync(`${file}.progress.json`, 'utf8')) as { done: number; playedThisRun: number };
      done = p.done;
      playedThisRun = p.playedThisRun;
    } catch {
      // Being rewritten right now; the next report reads it.
    }
  }
  if (finished) {
    done = s.games;
  }
  if (resumedDone.has(k)) {
    playedThisRun = 0;
  }
  return { games: s.games, done, playedThisRun, finished };
}

function report(): void {
  const p = summarise(shards.map((_, k) => readShard(k)), startedAt, Date.now());
  writeAtomic(join(dir, 'progress.json'), `${JSON.stringify({
    kind, ...p, running: running.size, failed, startedAt: new Date(startedAt).toISOString(), updatedAt: new Date().toISOString(),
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
  if (kind === 'arena') {
    const parts = shards.map((s) => (JSON.parse(readFileSync(join(dir, s.file), 'utf8')) as { report: MatchReport }).report);
    const merged = mergeReports(parts);
    writeAtomic(join(dir, 'report.json'), JSON.stringify({ settings: job.settings, report: merged }, null, 1));
    console.log(`${merged.a.name}: ${merged.a.wins}W ${merged.a.draws}D ${merged.a.losses}L against ${merged.b.name}`);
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
  const child = spawn(process.execPath, [tsx, ...job.command(s, file)], { stdio: ['ignore', log, log], windowsHide: true });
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
