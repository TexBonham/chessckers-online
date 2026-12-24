import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { writeAtomic } from './atomic-file';
import { LEVEL_TIME_MS, type BotTally, type GameRecord, type MatchReport, type Tally } from '../bot/registry';

/**
 * The climb (M2 plan, Tasks 9–10): gate the best model against each difficulty level in turn, training between
 * gates, until it beats search:hard or Tex stops it. Every rule lives in `nextStage`; scripts/ladder.ts runs the
 * stages it names.
 */
export type Rung = 'easy' | 'medium' | 'hard';
export type Stage = 'gate' | 'teacher' | 'selfplay' | 'pack' | 'train' | 'finished';
/** What the current round trains on: nothing (a gate of the model as it is), depth-4 teacher games, or self-play. */
export type RoundKind = 'gate-only' | 'teacher' | 'selfplay';

export interface ModelRef {
  name: string;
  onnx: string;
  /** The PyTorch weights (best.pt) a warm start loads. */
  pt: string;
}

export interface GateResult {
  bot: string;
  games: number;
  score: number;
  asChess: number;
  asCheckers: number;
  passed: boolean;
}

/**
 * A gate entry of a candidate also says whether it was adopted, and the best model and search score it was compared
 * with. `match` entries are the head-to-head matches the climb used before 2026-12-17, kept so old history still reads.
 */
export type HistoryEntry =
  | {
    kind: 'gate'; generation: number; rung: Rung; model: string; passed: boolean; results: GateResult[];
    adopted?: boolean; best?: string; bestScore?: number | null;
  }
  | { kind: 'match'; generation: number; rung: Rung; candidate: string; best: string; score: number; adopted: boolean };

export interface LadderState {
  version: 1;
  rung: Rung;
  generation: number;
  round: RoundKind;
  stage: Stage;
  best: ModelRef;
  candidate: ModelRef | null;
  /** The depth-4 teacher round has been played (it is played at most once, on the Medium rung). */
  teacherDone: boolean;
  history: HistoryEntry[];
}

export interface Outcome {
  gate?: GateResult[];
  candidate?: ModelRef;
}

export interface LadderOptions {
  /** After a pass against search:hard, keep training at Hard (until a STOP file) instead of finishing. */
  keepClimbing: boolean;
}

export const GATE_SCORE = 0.7;
export const GATE_SIDE_SCORE = 0.5;
const EPSILON = 1e-9;
const RUNGS: Rung[] = ['easy', 'medium', 'hard'];

export function rungBots(rung: Rung): string[] {
  return [`search:${rung}`, `mcts:${rung}`];
}

/**
 * On the Hard rung only search:hard decides, so mcts:hard (95–99.5% at every Hard gate so far) is played only once the
 * model has passed search:hard: the finishing generation still reports it, and a failing one saves an hour.
 */
export function skipGate(rung: Rung, bot: string, results: GateResult[]): boolean {
  if (rung !== 'hard' || bot !== 'mcts:hard') {
    return false;
  }
  const search = results.find((r) => r.bot === 'search:hard');
  return search !== undefined && !search.passed;
}

export function initialState(rung: Rung, best: ModelRef): LadderState {
  return { version: 1, rung, generation: 0, round: 'gate-only', stage: 'gate', best, candidate: null, teacherDone: false, history: [] };
}

function rungPassed(rung: Rung, results: GateResult[]): boolean {
  if (rung === 'hard') {
    return results.some((r) => r.bot === 'search:hard' && r.passed);
  }
  return rungBots(rung).every((bot) => results.some((r) => r.bot === bot && r.passed));
}

function nextRound(s: LadderState): LadderState {
  if (s.rung === 'medium' && !s.teacherDone) {
    return { ...s, generation: s.generation + 1, round: 'teacher', stage: 'teacher', candidate: null };
  }
  return { ...s, generation: s.generation + 1, round: 'selfplay', stage: 'selfplay', candidate: null };
}

/** The best model's latest gate on this rung with a result against search:<rung>, or null if it has none. */
function bestGate(s: LadderState): { passed: boolean; score: number } | null {
  const bot = `search:${s.rung}`;
  for (let i = s.history.length - 1; i >= 0; i--) {
    const h = s.history[i];
    if (h.kind === 'gate' && h.rung === s.rung && h.model === s.best.name) {
      const r = h.results.find((x) => x.bot === bot);
      if (r !== undefined) {
        return { passed: h.passed, score: r.score };
      }
    }
  }
  return null;
}

/** The best model's score against search:<rung> at its latest gate on this rung, or null if it has none. */
export function bestSearchScore(s: LadderState): number | null {
  const g = bestGate(s);
  if (g === null) {
    return null;
  }
  return g.score;
}

function afterGate(s: LadderState, history: HistoryEntry[], passed: boolean, best: ModelRef, options: LadderOptions): LadderState {
  const next = { ...s, history, best, candidate: null };
  if (!passed) {
    return nextRound(next);
  }
  if (s.rung === 'hard') {
    if (options.keepClimbing) {
      return nextRound(next);
    }
    return { ...next, stage: 'finished' };
  }
  return { ...next, rung: RUNGS[RUNGS.indexOf(s.rung) + 1], round: 'gate-only', stage: 'gate' };
}

/**
 * Gates the best model, or the candidate if there is one. A candidate becomes the best model when it passes the rung,
 * or when it scores strictly higher against search:<rung> than the best model did at its own latest gate on this rung.
 * Once the best model has passed (Hard with keepClimbing), a candidate must both pass and score strictly higher.
 */
function gateStage(s: LadderState, o: Outcome, options: LadderOptions): LadderState {
  if (o.gate === undefined) {
    throw new Error('A gate stage needs the gate results');
  }
  const passed = rungPassed(s.rung, o.gate);
  if (s.candidate === null) {
    const entry: HistoryEntry = { kind: 'gate', generation: s.generation, rung: s.rung, model: s.best.name, passed, results: o.gate };
    return afterGate(s, [...s.history, entry], passed, s.best, options);
  }
  const bot = `search:${s.rung}`;
  const mine = o.gate.find((r) => r.bot === bot);
  if (mine === undefined) {
    throw new Error(`A candidate gate needs a result against ${bot}`);
  }
  const g = bestGate(s);
  let bestScore: number | null = null;
  let adopted = passed;
  if (g === null) {
    adopted = true;
  } else {
    bestScore = g.score;
    const higher = mine.score > g.score + EPSILON;
    if (g.passed) {
      adopted = passed && higher;
    } else if (higher) {
      adopted = true;
    }
  }
  const entry: HistoryEntry = {
    kind: 'gate', generation: s.generation, rung: s.rung, model: s.candidate.name, passed, results: o.gate,
    adopted, best: s.best.name, bestScore,
  };
  let best = s.best;
  if (adopted) {
    best = s.candidate;
  }
  return afterGate(s, [...s.history, entry], passed, best, options);
}

export function nextStage(s: LadderState, o: Outcome, options: LadderOptions = { keepClimbing: false }): LadderState {
  if (s.stage === 'finished') {
    return s;
  }
  if (s.stage === 'gate') {
    return gateStage(s, o, options);
  }
  if (s.stage === 'teacher') {
    return { ...s, stage: 'pack', teacherDone: true };
  }
  if (s.stage === 'selfplay') {
    return { ...s, stage: 'pack' };
  }
  if (s.stage === 'pack') {
    return { ...s, stage: 'train' };
  }
  if (s.stage === 'train') {
    if (o.candidate === undefined) {
      throw new Error('A train stage needs the candidate model it made');
    }
    return { ...s, stage: 'gate', candidate: o.candidate };
  }
  throw new Error(`Unknown stage "${s.stage as string}"; a state left in the old match stage must be moved to gate by hand`);
}

function points(t: Tally): number {
  return t.wins + t.draws / 2;
}

function games(t: Tally): number {
  return t.wins + t.draws + t.losses;
}

/** The trained bot's result against `bot` (its tally from the match): ≥ 70% overall and ≥ 50% as each side. */
export function gateVerdict(bot: string, t: BotTally): GateResult {
  const n = games(t);
  const share = (x: Tally) => {
    if (games(x) === 0) {
      return 0;
    }
    return points(x) / games(x);
  };
  const score = share(t);
  const asChess = share(t.asChess);
  const asCheckers = share(t.asCheckers);
  const passed = n > 0 && score >= GATE_SCORE - EPSILON && asChess >= GATE_SIDE_SCORE - EPSILON && asCheckers >= GATE_SIDE_SCORE - EPSILON;
  return { bot, games: n, score, asChess, asCheckers, passed };
}

function addTally(a: Tally, b: Tally): Tally {
  return { wins: a.wins + b.wins, draws: a.draws + b.draws, losses: a.losses + b.losses };
}

function addBot(a: BotTally, b: BotTally): BotTally {
  return { name: a.name, ...addTally(a, b), asChess: addTally(a.asChess, b.asChess), asCheckers: addTally(a.asCheckers, b.asCheckers) };
}

/** One match report from the reports of its shards (each a slice of the same match's game indices). */
export function mergeReports(parts: MatchReport[]): MatchReport {
  const gamesOut: GameRecord[] = parts.flatMap((p) => p.games).sort((x, y) => x.index - y.index);
  for (let i = 1; i < gamesOut.length; i++) {
    if (gamesOut[i].index === gamesOut[i - 1].index) {
      throw new Error(`Two shards played game ${gamesOut[i].index}`);
    }
  }
  const [first, ...rest] = parts;
  let a = first.a;
  let b = first.b;
  let draws = first.draws;
  let chessWins = first.chessWins;
  let checkersWins = first.checkersWins;
  for (const p of rest) {
    a = addBot(a, p.a);
    b = addBot(b, p.b);
    draws += p.draws;
    chessWins += p.chessWins;
    checkersWins += p.checkersWins;
  }
  let averageMoves = 0;
  if (gamesOut.length > 0) {
    averageMoves = gamesOut.reduce((t, g) => t + g.moves.length, 0) / gamesOut.length;
  }
  return { a, b, draws, chessWins, checkersWins, averageMoves, games: gamesOut };
}

export function writeState(file: string, s: LadderState): void {
  writeAtomic(file, `${JSON.stringify(s, null, 1)}\n`);
}

const REQUIRED: (keyof LadderState)[] = ['version', 'rung', 'generation', 'round', 'stage', 'best', 'candidate', 'teacherDone', 'history'];

/** The saved state; a damaged file is an error to look at, never a reason to start the climb over. */
export function readState(file: string): LadderState {
  let s: LadderState;
  try {
    s = JSON.parse(readFileSync(file, 'utf8')) as LadderState;
  } catch (e) {
    throw new Error(`${file} is not a readable ladder state (${(e as Error).message}); fix or restore it before resuming`);
  }
  for (const key of REQUIRED) {
    if (!(key in s)) {
      throw new Error(`${file} has no "${key}"; fix or restore it before resuming`);
    }
  }
  return s;
}

export function stopRequested(dir: string): boolean {
  return existsSync(join(dir, 'STOP'));
}

function pct(x: number): string {
  return `${(100 * x).toFixed(1)}%`;
}

/** The human-readable status file the supervising session and Tex read. */
export function statusMarkdown(s: LadderState, now: string, activity: string[]): string {
  const lines = [
    '# Ladder status',
    '',
    `Updated ${now}.`,
    '',
    `- Rung: **${s.rung}** (bots: ${rungBots(s.rung).join(', ')})`,
    `- Generation: ${s.generation} (${s.round})`,
    `- Stage: **${s.stage}**`,
    `- Best model: ${s.best.name} (${s.best.onnx})`,
  ];
  if (s.candidate !== null) {
    lines.push(`- Candidate: ${s.candidate.name}`);
  }
  if (activity.length > 0) {
    lines.push('', '## Now', '', ...activity.map((a) => `- ${a}`));
  }
  const recent = s.history.slice(-8).reverse();
  if (recent.length > 0) {
    lines.push('', '## Recent results', '');
    for (const h of recent) {
      if (h.kind === 'gate') {
        const parts = h.results.map((r) => `${r.bot} ${pct(r.score)} (chess ${pct(r.asChess)}, checkers ${pct(r.asCheckers)})`);
        let verdict = 'not passed';
        if (h.passed) {
          verdict = 'PASSED';
        }
        let line = `- Gen ${h.generation}, ${h.rung} gate, ${h.model}: ${verdict}. ${parts.join('; ')}`;
        if (h.adopted !== undefined) {
          let against = 'no gate of it on this rung';
          if (h.bestScore !== undefined && h.bestScore !== null) {
            against = `${pct(h.bestScore)} against search:${h.rung}`;
          }
          if (h.adopted) {
            line += `. Candidate adopted over ${h.best} (${against})`;
          } else {
            line += `. Candidate not adopted; kept ${h.best} (${against})`;
          }
        }
        lines.push(line);
      } else {
        let verdict = 'kept the best';
        if (h.adopted) {
          verdict = 'adopted';
        }
        lines.push(`- Gen ${h.generation}, ${h.candidate} vs ${h.best}: ${pct(h.score)}, ${verdict}`);
      }
    }
  }
  lines.push('', 'To stop the climb cleanly between stages, create a file named STOP in this folder.', '');
  return lines.join('\n');
}

export interface PackSources {
  src: string[];
  mix: [string, number][];
}

/**
 * What a round trains on. The teacher round learns from the depth-4 games, with the depth-3 games as `share` of the
 * positions (equal weight let the larger depth-3 set drown them out). A self-play round learns from `selfplay`, with
 * `share` split across the teacher folders.
 */
export function packSources(round: RoundKind, teachers: { main: string; d4: string | null }, selfplay: string[], share: number): PackSources {
  if (round === 'teacher') {
    if (teachers.d4 === null) {
      return { src: [teachers.main], mix: [] };
    }
    return { src: [teachers.d4], mix: [[teachers.main, share]] };
  }
  if (round === 'gate-only') {
    throw new Error('a gate-only round has nothing to pack');
  }
  if (selfplay.length === 0) {
    throw new Error('no finished self-play games to pack');
  }
  const folders = [teachers.main];
  if (teachers.d4 !== null) {
    folders.push(teachers.d4);
  }
  return { src: [...selfplay], mix: folders.map((f): [string, number] => [f, share / folders.length]) };
}

export interface TrainSettings {
  data: string;
  run: string;
  name: string;
  round: RoundKind;
  best: { pt: string; width: number; blocks: number };
  epochsSelfplay: number;
  epochsTeacher: number;
  lr: number;
  warmStart: boolean;
}

/**
 * The `train.train` arguments for a round. A warm start begins from the best model's weights; otherwise the network
 * starts from scratch at the best model's size.
 */
export function trainArgs(o: TrainSettings): string[] {
  if (o.round === 'gate-only') {
    throw new Error('a gate-only round has nothing to train');
  }
  let epochs = o.epochsSelfplay;
  if (o.round === 'teacher') {
    epochs = o.epochsTeacher;
  }
  const args = ['-m', 'train.train', '--data', o.data, '--run', o.run];
  if (o.warmStart) {
    args.push('--init', o.best.pt);
  }
  args.push('--epochs', String(epochs), '--lr', String(o.lr), '--width', String(o.best.width), '--blocks', String(o.best.blocks),
    '--name', o.name);
  return args;
}

export interface GateSettings {
  rung: Rung;
  bot: string;
  onnx: string;
  sims: number;
  games: number;
  workers: number;
  /** Replaces the level's thinking time when not empty (smoke runs). */
  gateTime: string;
  maxPlies: number;
  /** Hard rung only: before each of the trained bot's moves, a Hard bot that ponders in the game ponders this long. */
  hardPonderMs: number;
}

/** The shard-run arguments for one gate. Every gate uses seed 1, so all models meet the same game sequence. */
export function gateArgs(o: GateSettings): string[] {
  let time = String(LEVEL_TIME_MS[o.rung]);
  if (o.gateTime !== '') {
    time = o.gateTime;
  }
  const args = ['--kind', 'arena', '--games', String(o.games), '--workers', String(o.workers), '--a', `trained:${o.onnx}:${o.sims}`,
    '--b', o.bot, '--time', time, '--max', String(o.maxPlies), '--seed', '1'];
  if (o.rung === 'hard' && o.hardPonderMs > 0) {
    args.push('--ponder-ms', String(o.hardPonderMs));
  }
  return args;
}
