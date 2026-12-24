// The climb (M2 plan, Tasks 9-10): gate the best model against each level, training between gates, until it beats
// search:hard or a STOP file appears in <runs>/ladder. With "keepClimbing": true in config.json it trains on at Hard
// after a pass (a later candidate must pass and score higher to replace the best) until the STOP file. Launch detached
// (train/RUNBOOK.md); re-run the same command to resume after a reboot or a failure: every stage resumes from its own
// DONE markers.
//
// First run:  npm run ladder -- --runs ..\runs --rung medium --best-onnx ..\runs\m2\train\model.onnx
//               --best-pt ..\runs\m2\train\best.pt --best-name m2
// Resume:     npm run ladder -- --runs ..\runs   (the settings saved in <runs>/ladder/config.json are reused)
// Smaller settings for a smoke run: --gen-games --sims --gate-games --epochs --d4-games --d4-depth
//   --workers --gate-workers --max-plies --gate-time --teacher-dir --python
import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { MatchReport } from '../src/bot/registry';
import {
  gateArgs, gateVerdict, initialState, nextStage, packSources, readState, rungBots, skipGate, statusMarkdown, stopRequested, trainArgs,
  writeState,
  type GateResult, type LadderState, type ModelRef, type Outcome, type Rung,
} from '../src/train/ladder';

function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(`--${name}`);
  if (i >= 0 && i + 1 < process.argv.length) {
    return process.argv[i + 1];
  }
  return fallback;
}

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const runs = resolve(arg('runs', join(repo, '..', 'runs')));
const ladder = join(runs, 'ladder');
const defaults = {
  genGames: Number(arg('gen-games', '2000')),
  sims: Number(arg('sims', '400')),
  gateSims: 200,
  gateGames: Number(arg('gate-games', '100')),
  epochsSelfplay: Number(arg('epochs', '4')),
  epochsTeacher: Number(arg('epochs', '6')),
  lr: 1e-3,
  window: 4,
  warmStart: true,
  teacherShare: 0.2,
  d4Games: Number(arg('d4-games', '5000')),
  d4Depth: Number(arg('d4-depth', '4')),
  workers: Number(arg('workers', '14')),
  gateWorkers: Number(arg('gate-workers', '8')),
  maxPlies: Number(arg('max-plies', '300')),
  gateTime: arg('gate-time', ''),
  hardGatePonderMs: 0,
  keepClimbing: false,
  teacherDir: resolve(arg('teacher-dir', join(runs, 'm2', 'teacher'))),
  python: resolve(arg('python', join(repo, '..', 'venv', 'Scripts', 'python.exe'))),
};
mkdirSync(ladder, { recursive: true });
// The first run's settings are kept, so a resume after a reboot needs only --runs. A setting added since then takes its
// default.
const configFile = join(ladder, 'config.json');
let config = defaults;
if (existsSync(configFile)) {
  config = { ...defaults, ...(JSON.parse(readFileSync(configFile, 'utf8')) as Partial<typeof defaults>) };
} else {
  writeFileSync(configFile, `${JSON.stringify(defaults, null, 1)}\n`);
}
const tsx = createRequire(import.meta.url).resolve('tsx/cli');
const stateFile = join(ladder, 'state.json');
const logFile = join(ladder, 'ladder.log');

function log(text: string): void {
  const line = `${new Date().toISOString()}  ${text}`;
  console.log(line);
  appendFileSync(logFile, `${line}\n`);
}

function genDir(g: number): string {
  return join(ladder, `gen-${String(g).padStart(3, '0')}`);
}

let activity: string[] = [];

function writeStatus(s: LadderState): void {
  writeFileSync(join(ladder, 'STATUS.md'), statusMarkdown(s, new Date().toISOString(), activity));
}

function describeProgress(dir: string): string {
  const file = join(dir, 'progress.json');
  if (!existsSync(file)) {
    return 'starting';
  }
  try {
    const p = JSON.parse(readFileSync(file, 'utf8')) as { done: number; games: number; gamesPerHour: number | null; secondsLeft: number | null };
    let rate = '';
    if (p.gamesPerHour !== null && p.secondsLeft !== null) {
      rate = `, ${Math.round(p.gamesPerHour)} games/h, ${(p.secondsLeft / 3600).toFixed(1)} h left`;
    }
    return `${p.done}/${p.games} games${rate}`;
  } catch {
    return 'running';
  }
}

/** Runs a child to completion, its output appended to `<ladder>/<name>.log`; while it runs, STATUS.md shows `watch`. */
function run(s: LadderState, label: string, exe: string, args: string[], watch: string | null): Promise<void> {
  log(`${label}: ${exe} ${args.join(' ')}`);
  const out = openSync(join(ladder, 'children.log'), 'a');
  const child = spawn(exe, args, { cwd: repo, stdio: ['ignore', out, out], windowsHide: true });
  const timer = setInterval(() => {
    let now = 'running';
    if (watch !== null) {
      now = describeProgress(watch);
    }
    activity = [`${label}: ${now}`];
    writeStatus(s);
  }, 60_000);
  activity = [`${label}: starting`];
  writeStatus(s);
  return new Promise((done, fail) => {
    child.on('exit', (code) => {
      clearInterval(timer);
      if (code === 0) {
        done();
      } else {
        fail(new Error(`${label} failed (exit ${code}); see ${join(ladder, 'children.log')}`));
      }
    });
  });
}

function shardRun(s: LadderState, label: string, dir: string, args: string[]): Promise<void> {
  return run(s, label, process.execPath, [tsx, join(repo, 'scripts', 'shard-run.ts'), '--dir', dir, ...args], dir);
}

function readReport(dir: string): MatchReport {
  return (JSON.parse(readFileSync(join(dir, 'report.json'), 'utf8')) as { report: MatchReport }).report;
}

function metaOf(m: ModelRef): { width: number; blocks: number } {
  return JSON.parse(readFileSync(m.onnx.replace(/\.onnx$/, '.meta.json'), 'utf8')) as { width: number; blocks: number };
}

async function gate(s: LadderState): Promise<Outcome> {
  let model = s.best;
  if (s.candidate !== null) {
    model = s.candidate;
  }
  const results: GateResult[] = [];
  for (const bot of rungBots(s.rung)) {
    if (skipGate(s.rung, bot, results)) {
      log(`gate ${model.name} vs ${bot}: skipped (search:${s.rung} not passed)`);
      continue;
    }
    const dir = join(genDir(s.generation), `gate-${s.rung}-${bot.replace(':', '_')}`);
    await shardRun(s, `gen ${s.generation} ${s.rung} gate vs ${bot}`, dir, gateArgs({
      rung: s.rung, bot, onnx: model.onnx, sims: config.gateSims, games: config.gateGames, workers: config.gateWorkers,
      gateTime: config.gateTime, maxPlies: config.maxPlies, hardPonderMs: config.hardGatePonderMs,
    }));
    const v = gateVerdict(bot, readReport(dir).a);
    let verdict = 'not passed';
    if (v.passed) {
      verdict = 'passed';
    }
    log(`gate ${model.name} vs ${bot}: ${(100 * v.score).toFixed(1)}% (chess ${(100 * v.asChess).toFixed(1)}%, checkers ${(100 * v.asCheckers).toFixed(1)}%), ${verdict}`);
    results.push(v);
  }
  return { gate: results };
}

function teacherDirs(): { main: string; d4: string | null } {
  const d4 = join(ladder, 'teacher-d4');
  if (existsSync(join(d4, 'DONE'))) {
    return { main: config.teacherDir, d4 };
  }
  return { main: config.teacherDir, d4: null };
}

async function stage(s: LadderState): Promise<Outcome> {
  const g = genDir(s.generation);
  if (s.stage === 'gate') {
    return gate(s);
  }
  if (s.stage === 'teacher') {
    await shardRun(s, `depth-${config.d4Depth} teacher games`, join(ladder, 'teacher-d4'), ['--kind', 'teacher',
      '--games', String(config.d4Games), '--workers', String(config.workers), '--depth', String(config.d4Depth),
      '--seed', '100001', '--max-plies', String(config.maxPlies)]);
    return {};
  }
  if (s.stage === 'selfplay') {
    await shardRun(s, `gen ${s.generation} self-play`, join(g, 'selfplay'), ['--kind', 'selfplay', '--games', String(config.genGames),
      '--workers', String(config.workers), '--model', s.best.onnx, '--sims', String(config.sims), '--seed', String(s.generation * 1_000_000),
      '--max-plies', String(config.maxPlies)]);
    return {};
  }
  if (s.stage === 'pack') {
    const selfplay: string[] = [];
    for (let k = Math.max(1, s.generation - config.window + 1); k <= s.generation; k++) {
      if (existsSync(join(genDir(k), 'selfplay', 'DONE'))) {
        selfplay.push(join(genDir(k), 'selfplay'));
      }
    }
    const sources = packSources(s.round, teacherDirs(), selfplay, config.teacherShare);
    const args = ['-m', 'train.pack', '--out', join(g, 'packed')];
    for (const d of sources.src) {
      args.push('--src', d);
    }
    for (const [d, share] of sources.mix) {
      args.push('--mix', `${d}=${share}`);
    }
    await run(s, `gen ${s.generation} pack`, config.python, args, null);
    return {};
  }
  if (s.stage === 'train') {
    const name = `gen-${String(s.generation).padStart(3, '0')}`;
    const { width, blocks } = metaOf(s.best);
    const args = trainArgs({
      data: join(g, 'packed'), run: join(g, 'train'), name, round: s.round, best: { pt: s.best.pt, width, blocks },
      epochsSelfplay: config.epochsSelfplay, epochsTeacher: config.epochsTeacher, lr: config.lr, warmStart: config.warmStart,
    });
    await run(s, `gen ${s.generation} train`, config.python, args, null);
    return { candidate: { name, onnx: join(g, 'train', 'model.onnx'), pt: join(g, 'train', 'best.pt') } };
  }
  throw new Error(`no runner for stage ${s.stage}`);
}

async function main(): Promise<void> {
  let s: LadderState;
  if (existsSync(stateFile)) {
    s = readState(stateFile);
    log(`resuming: rung ${s.rung}, generation ${s.generation}, stage ${s.stage}`);
  } else {
    const best: ModelRef = { name: arg('best-name', ''), onnx: resolve(arg('best-onnx', '')), pt: resolve(arg('best-pt', '')) };
    if (best.name === '' || !existsSync(best.onnx) || !existsSync(best.pt)) {
      throw new Error('First run: give --best-name, --best-onnx and --best-pt of the model that passed the Easy gate');
    }
    s = initialState(arg('rung', 'medium') as Rung, best);
    writeState(stateFile, s);
    log(`starting at rung ${s.rung} with ${best.name}`);
  }
  while (s.stage !== 'finished') {
    if (stopRequested(ladder)) {
      activity = ['stopped by the STOP file; delete it and re-run the command to carry on'];
      writeStatus(s);
      log('STOP file found: stopping between stages');
      return;
    }
    const before = s.rung;
    const outcome = await stage(s);
    s = nextStage(s, outcome, { keepClimbing: config.keepClimbing });
    writeState(stateFile, s);
    const last = s.history.at(-1);
    if (outcome.gate !== undefined && last !== undefined && last.kind === 'gate' && last.adopted !== undefined) {
      let was = 'no gate of it on this rung';
      if (last.bestScore !== undefined && last.bestScore !== null) {
        was = `${(100 * last.bestScore).toFixed(1)}%`;
      }
      if (last.adopted) {
        log(`adopted ${last.model} over ${last.best} (${last.best}: ${was})`);
      } else {
        log(`kept ${last.best} (${was}) over ${last.model}`);
      }
    }
    activity = [];
    writeStatus(s);
    // A pass moves up a rung or finishes; at Hard with keepClimbing it is logged when it makes a new best model.
    if (outcome.gate !== undefined && last !== undefined && last.kind === 'gate' && last.passed && last.adopted !== false) {
      const passedRung = before;
      appendFileSync(join(ladder, 'EVENTS.md'), `- ${new Date().toISOString()}: passed the ${passedRung} gate with ${s.best.name}\n`);
      log(`PASSED the ${passedRung} gate with ${s.best.name}`);
    }
  }
  activity = ['finished: the model beats search:hard'];
  writeStatus(s);
  log('finished');
}

main().catch((e: unknown) => {
  log(`FAILED: ${(e as Error).message}`);
  activity = [`failed: ${(e as Error).message}. Re-run the same command to resume.`];
  if (existsSync(stateFile)) {
    writeStatus(readState(stateFile));
  }
  process.exit(1);
});
