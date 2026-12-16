import { copyFileSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { newGame } from '../../src/engine/board';
import { legalMoves } from '../../src/engine/rules';
import { loadNet } from '../../src/train/net';
import { busiestPosition, rookCapturePosition } from './positions';

const MODEL = join('models', 'dummy.onnx');
const expected: { name: string; logits: number[]; value: number }[] = JSON.parse(
  readFileSync(join('tests', 'train', 'fixtures', 'dummy-expected.json'), 'utf8'),
);
const positions = [newGame({ chessColour: 'white' }), rookCapturePosition(), busiestPosition()];

describe('the ONNX round trip', () => {
  it('gives the same move logits and values in Node as PyTorch did, position by position', async () => {
    const net = await loadNet(MODEL);
    for (let i = 0; i < positions.length; i++) {
      const out = await net.run([{ state: positions[i], moves: legalMoves(positions[i]) }]);
      expect(out.logits[0]).toHaveLength(expected[i].logits.length);
      out.logits[0].forEach((v, j) => expect(v).toBeCloseTo(expected[i].logits[j], 4));
      expect(out.values[0]).toBeCloseTo(expected[i].value, 4);
    }
  });

  it('gives the same answers for all three positions in one batch', async () => {
    const net = await loadNet(MODEL);
    const out = await net.run(positions.map((state) => ({ state, moves: legalMoves(state) })));
    expected.forEach((e, i) => {
      out.logits[i].forEach((v, j) => expect(v).toBeCloseTo(e.logits[j], 4));
      expect(out.values[i]).toBeCloseTo(e.value, 4);
    });
  });

  it('evaluates for the search: priors are the softmax of the logits, value a win probability', async () => {
    const net = await loadNet(MODEL);
    const s = positions[1];
    const { priors, value } = await net.evaluate(s, legalMoves(s));
    const exp = expected[1].logits.map(Math.exp);
    const total = exp.reduce((a, b) => a + b, 0);
    priors.forEach((p, j) => expect(p).toBeCloseTo(exp[j] / total, 5));
    expect(priors.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 5);
    expect(value).toBeCloseTo((expected[1].value + 1) / 2, 4);
  });

  it('refuses a model built for a different plane list, naming the mismatch', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'net-'));
    copyFileSync(MODEL, join(dir, 'other.onnx'));
    const meta = JSON.parse(readFileSync(MODEL.replace(/\.onnx$/, '.meta.json'), 'utf8'));
    writeFileSync(join(dir, 'other.meta.json'), JSON.stringify({ ...meta, planes: [...meta.planes].reverse() }));
    await expect(loadNet(join(dir, 'other.onnx'))).rejects.toThrow(/planes/);
  });
});
