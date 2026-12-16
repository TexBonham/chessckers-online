import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { resumePoint } from './teacher';

function writeAtomic(file: string, text: string): void {
  writeFileSync(`${file}.tmp`, text);
  renameSync(`${file}.tmp`, file);
}

/**
 * Fills the shard `out` (one JSON record per line) up to `games` records, resuming after a crash: a partial last line
 * is dropped and that game replayed. `play(i)` makes game `i`'s record. Writes `<out>.progress.json` after each game
 * and `<out>.done` at the end. `info` is copied into the progress file.
 */
export async function runShard(
  out: string, games: number, info: Record<string, unknown>,
  play: (i: number) => Promise<{ plies: unknown[] }> | { plies: unknown[] },
): Promise<void> {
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
  const progress = () => {
    let secondsPerGame: number | null = null;
    if (played > 0) {
      secondsPerGame = seconds / played;
    }
    writeAtomic(`${out}.progress.json`, `${JSON.stringify({
      ...info, games, done, playedThisRun: played, pliesThisRun: plies, secondsPerGame, updatedAt: new Date().toISOString(),
    })}\n`);
  };
  progress();
  for (let i = done; i < games; i++) {
    const started = performance.now();
    const record = await play(i);
    appendFileSync(out, `${JSON.stringify(record)}\n`);
    done++;
    played++;
    plies += record.plies.length;
    seconds += (performance.now() - started) / 1000;
    progress();
  }
  writeFileSync(`${out}.done`, `${new Date().toISOString()}\n`);
  console.log(`${out}: ${done}/${games} games`);
}
