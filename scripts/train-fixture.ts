// Writes tests/train/fixtures/inputs.json: three positions encoded as the network sees them, for train/make_dummy.py.
// Run with: npm run train:fixture
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { newGame } from '../src/engine/board';
import { legalMoves } from '../src/engine/rules';
import { ENGINE_VERSION } from '../src/net/game-logic';
import { MOVE_KINDS, MOVE_SCALARS, encodeMoves } from '../src/train/move-features';
import { PLANES, encodePlanes } from '../src/train/planes';
import { busiestPosition, rookCapturePosition } from '../tests/train/positions';

const positions = [
  ['opening', newGame({ chessColour: 'white' })],
  ['rook-capture', rookCapturePosition()],
  ['busiest', busiestPosition()],
] as const;

const out = {
  engineVersion: ENGINE_VERSION,
  planes: PLANES,
  moveKinds: MOVE_KINDS,
  moveScalars: MOVE_SCALARS,
  positions: positions.map(([name, s]) => {
    const b = encodeMoves(s, legalMoves(s));
    return {
      name,
      planes: [...encodePlanes(s)],
      count: b.count,
      from: [...b.from],
      to: [...b.to],
      captured: [...b.captured],
      kind: [...b.kind],
      scalars: [...b.scalars],
    };
  }),
};
const file = join('tests', 'train', 'fixtures', 'inputs.json');
writeFileSync(file, JSON.stringify(out));
console.log(`wrote ${file}: ${out.positions.map((p) => `${p.name} (${p.count} moves)`).join(', ')}`);
