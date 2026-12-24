/** One shard of a parallel run: its file (relative to the run folder), its game count and its first game's seed. */
export interface Shard {
  file: string;
  games: number;
  seed: number;
}

/** What a shard's `.progress.json` says, as the run reads it. */
export interface ShardProgress {
  games: number;
  done: number;
  /** Games played since this run started; earlier ones were resumed and say nothing about the current rate. */
  playedThisRun: number;
  finished: boolean;
}

export interface RunProgress {
  games: number;
  done: number;
  shards: number;
  shardsFinished: number;
  gamesPerHour: number | null;
  secondsLeft: number | null;
  finished: boolean;
}

/**
 * Splits `games` into at most `workers` shards with consecutive, disjoint seed ranges starting at `seed`; the first
 * `games % workers` shards get one game more.
 */
export function shardPlan(games: number, workers: number, seed: number): Shard[] {
  if (!Number.isInteger(games) || games < 0) {
    throw new Error(`games must be a whole number of 0 or more, got ${games}`);
  }
  if (!Number.isInteger(workers) || workers < 1) {
    throw new Error(`workers must be a whole number of 1 or more, got ${workers}`);
  }
  const count = Math.min(games, workers);
  const plan: Shard[] = [];
  let next = seed;
  for (let k = 0; k < count; k++) {
    let size = Math.floor(games / count);
    if (k < games % count) {
      size++;
    }
    plan.push({ file: `shard-${String(k).padStart(2, '0')}.jsonl`, games: size, seed: next });
    next += size;
  }
  return plan;
}

export function summarise(shards: ShardProgress[], startedAt: number, now: number): RunProgress {
  let games = 0;
  let done = 0;
  let played = 0;
  let shardsFinished = 0;
  for (const s of shards) {
    games += s.games;
    done += s.done;
    played += s.playedThisRun;
    if (s.finished) {
      shardsFinished++;
    }
  }
  const finished = shardsFinished === shards.length;
  let gamesPerHour: number | null = null;
  let secondsLeft: number | null = null;
  const hours = (now - startedAt) / 3_600_000;
  if (played > 0 && hours > 0) {
    gamesPerHour = played / hours;
    secondsLeft = ((games - done) / gamesPerHour) * 3600;
  }
  if (finished) {
    secondsLeft = 0;
  }
  return { games, done, shards: shards.length, shardsFinished, gamesPerHour, secondsLeft, finished };
}

export interface ArenaSettings {
  a: string;
  b: string;
  seed: number;
  time: number;
  max: number;
  ponderMs?: number;
}

/** The arena.ts arguments for one shard of `games` games starting at game index `first`. */
export function arenaArgs(script: string, o: ArenaSettings, games: number, first: number, report: string): string[] {
  const args = [script, '--a', o.a, '--b', o.b, '--games', String(games), '--first', String(first), '--seed', String(o.seed),
    '--time', String(o.time), '--max', String(o.max), '--report', report];
  if (o.ponderMs !== undefined && o.ponderMs > 0) {
    args.push('--ponder-ms', String(o.ponderMs));
  }
  return args;
}
