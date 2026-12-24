import { readFileSync } from 'node:fs';
import { newGame } from '../engine/board';
import { traceJump, traceOrtho } from '../engine/checkers';
import { applyMove } from '../engine/rules';
import type { GameState, Move, Result, Side } from '../engine/types';

/** The special mechanics the designers track (spec 2026-12-06 §1, balance reports). */
export const MECHANICS = ['stack', 'jump', 'suicide', 'off-board', 'sideways', 'promotion'] as const;
export type Mechanic = (typeof MECHANICS)[number];

export interface GameStats {
  /** The rule winner; null for a draw by rule or a game stopped at the cap. */
  winner: Side | null;
  reason: string | null;
  drawByRule: boolean;
  capped: boolean;
  /** For a capped game: who `evaluate` said was ahead, when the record says (self-play and teacher records do). */
  adjudicated: Side | 'draw' | null;
  plies: number;
  uses: Record<Mechanic, number>;
}

function mechanicsOf(s: GameState, m: Move): Mechanic[] {
  if (m.side === 'chess') {
    if (m.promotion !== undefined) {
      return ['promotion'];
    }
    return [];
  }
  const out: Mechanic[] = [];
  if (m.kind === 'step' && m.count > 1) {
    out.push('stack');
  }
  if (m.kind === 'jump') {
    const cell = s.board[m.from];
    if (cell?.side === 'checkers' && cell.stack.length > 1) {
      out.push('stack');
    }
    out.push('jump');
    const end = traceJump(s.board, m).end;
    if (end === 'suicide') {
      out.push('suicide');
    } else if (end === 'returned') {
      out.push('off-board');
    }
  }
  if (m.kind === 'ortho') {
    if (m.count > 1) {
      out.push('stack');
    }
    out.push('sideways');
    const end = traceOrtho(s.board, m).end;
    if (end === 'suicide') {
      out.push('suicide');
    } else if (end === 'returned') {
      out.push('off-board');
    }
  }
  return out;
}

/** Replays `moves` from `start` with the engine, classifying each move by the engine's own traces. */
export function gameStats(start: GameState, moves: Move[], result: Result | null, adjudicated: Side | 'draw' | null): GameStats {
  const uses = Object.fromEntries(MECHANICS.map((m) => [m, 0])) as Record<Mechanic, number>;
  let s = start;
  for (const m of moves) {
    for (const k of mechanicsOf(s, m)) {
      uses[k]++;
    }
    s = applyMove(s, m);
  }
  let winner: Side | null = null;
  let reason: string | null = null;
  if (result !== null) {
    winner = result.winner;
    reason = result.reason;
  }
  return {
    winner, reason, drawByRule: result !== null && result.winner === null, capped: result === null, adjudicated,
    plies: moves.length, uses,
  };
}

interface RecordLine {
  start?: string;
  moves: Move[];
  result: Result | null;
  adjudicated?: Side | 'draw' | null;
}

/** Games from self-play or teacher `.jsonl` records, or arena `.json` reports. Games from a custom start are skipped. */
export function readGames(files: string[]): { games: GameStats[]; skipped: number } {
  const games: GameStats[] = [];
  let skipped = 0;
  for (const file of files) {
    const text = readFileSync(file, 'utf8');
    let records: RecordLine[] = [];
    if (file.endsWith('.json')) {
      records = (JSON.parse(text) as { report: { games: RecordLine[] } }).report.games;
    } else {
      records = text.split('\n').filter((l) => l.trim() !== '').map((l) => JSON.parse(l) as RecordLine);
    }
    for (const r of records) {
      if (r.start !== undefined && r.start !== 'opening') {
        skipped++;
        continue;
      }
      games.push(gameStats(newGame({ chessColour: 'white' }), r.moves, r.result, r.adjudicated ?? null));
    }
  }
  return { games, skipped };
}

/** The 95% Wilson score interval for `k` successes in `n` trials. */
export function wilson(k: number, n: number): [number, number] {
  if (n === 0) {
    return [0, 1];
  }
  const z = 1.959964;
  const p = k / n;
  const centre = (p + (z * z) / (2 * n)) / (1 + (z * z) / n);
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / (1 + (z * z) / n);
  let lo = Math.max(0, centre - half);
  let hi = Math.min(1, centre + half);
  // At 0 or n the bound is exactly 0 or 1; rounding would leave it a hair inside.
  if (k === 0) {
    lo = 0;
  }
  if (k === n) {
    hi = 1;
  }
  return [lo, hi];
}

function pct(x: number): string {
  return `${(100 * x).toFixed(1)}%`;
}

function quantile(sorted: number[], q: number): number {
  if (sorted.length === 0) {
    return 0;
  }
  return sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
}

/** A Markdown balance report: who wins, how long games last, and how often each mechanic is used. */
export function balanceReport(title: string, games: GameStats[]): string {
  const n = games.length;
  const count = (f: (g: GameStats) => boolean) => games.filter(f).length;
  const outcome = (label: string, k: number) => {
    const [lo, hi] = wilson(k, n);
    return `| ${label} | ${k} | ${pct(k / Math.max(1, n))} | ${pct(lo)}–${pct(hi)} |`;
  };
  const lengths = games.map((g) => g.plies).sort((a, b) => a - b);
  const capped = games.filter((g) => g.capped);
  const lines = [
    `# ${title}`,
    '',
    `${n} games.`,
    '',
    '## Results',
    '',
    '| Outcome | Games | Share | 95% interval |',
    '| --- | --- | --- | --- |',
    outcome('Chess wins', count((g) => g.winner === 'chess')),
    outcome('Checkers wins', count((g) => g.winner === 'checkers')),
    outcome('Draws by rule', count((g) => g.drawByRule)),
    outcome('Stopped at the cap', capped.length),
    '',
  ];
  if (capped.some((g) => g.adjudicated !== null)) {
    const by = (side: Side | 'draw') => capped.filter((g) => g.adjudicated === side).length;
    lines.push(`Capped games by material at the cap: chess ahead ${by('chess')}, checkers ahead ${by('checkers')}, level ${by('draw')}.`, '');
  }
  const reasons = new Map<string, number>();
  for (const g of games) {
    if (g.reason !== null) {
      reasons.set(g.reason, (reasons.get(g.reason) ?? 0) + 1);
    }
  }
  if (reasons.size > 0) {
    lines.push(`Endings: ${[...reasons.entries()].sort((a, b) => b[1] - a[1]).map(([r, k]) => `${r} ${k}`).join(', ')}.`, '');
  }
  lines.push(
    '## Game length',
    '',
    '| Measure | Value |',
    '| --- | --- |',
    `| Median length | ${quantile(lengths, 0.5)} plies |`,
    `| 10th–90th percentile | ${quantile(lengths, 0.1)}–${quantile(lengths, 0.9)} plies |`,
    `| Longest | ${quantile(lengths, 1)} plies |`,
    '',
    '## Mechanics',
    '',
    '| Mechanic | Games using it | Uses per game |',
    '| --- | --- | --- |',
  );
  for (const m of MECHANICS) {
    const using = count((g) => g.uses[m] > 0);
    const total = games.reduce((t, g) => t + g.uses[m], 0);
    lines.push(`| ${m} | ${using} (${pct(using / Math.max(1, n))}) | ${(total / Math.max(1, n)).toFixed(2)} |`);
  }
  lines.push('');
  return lines.join('\n');
}
