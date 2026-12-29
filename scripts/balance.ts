// Writes a balance report (Markdown) from recorded games.
// npm run balance -- --in <file or folder> [--in ...] --title "..." --out docs/reports/<date>-<name>.md
// Inputs: self-play or teacher .jsonl records, or arena .json reports; a folder means every such file in it.
import { mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { balanceReport, readGames } from '../src/train/balance';

const inputs: string[] = [];
let title = 'Balance report';
let out = '';
for (let i = 2; i < process.argv.length - 1; i++) {
  const name = process.argv[i];
  const value = process.argv[i + 1];
  if (name === '--in') {
    inputs.push(value);
  } else if (name === '--title') {
    title = value;
  } else if (name === '--out') {
    out = value;
  }
}
if (inputs.length === 0 || out === '') {
  throw new Error('usage: npm run balance -- --in <file or folder> [--in ...] --title "..." --out <report.md>');
}
const files: string[] = [];
for (const input of inputs) {
  if (statSync(input).isDirectory()) {
    for (const f of readdirSync(input).sort()) {
      if (f.endsWith('.jsonl') || (f.endsWith('.json') && !f.endsWith('progress.json') && f !== 'plan.json')) {
        files.push(join(input, f));
      }
    }
  } else {
    files.push(input);
  }
}
const { games, skipped } = readGames(files);
let text = balanceReport(title, games);
const sources = [...new Set(files.map((f) => basename(dirname(f)) + '/' + basename(f)))];
let more = '';
if (sources.length > 6) {
  more = ', ...';
}
text += `\nSources: ${sources.length} file(s) (${sources.slice(0, 6).join(', ')}${more}).`;
if (skipped > 0) {
  text += ` ${skipped} game(s) from a custom start were left out.`;
}
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, `${text}\n`);
console.log(`${out}: ${games.length} games`);
