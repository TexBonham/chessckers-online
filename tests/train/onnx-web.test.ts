import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as ortWeb from 'onnxruntime-web/wasm';
import { describe, expect, it } from 'vitest';
import { newGame } from '../../src/engine/board';
import { legalMoves } from '../../src/engine/rules';
import { loadNet } from '../../src/train/net';
import type { NetMeta } from '../../src/train/net-core';
import { loadWebNet, webNetFromBytes, type WebNetDeps } from '../../src/train/net-web';
import { busiestPosition, rookCapturePosition } from './positions';

// One thread, as the page runs it: left to choose, the runtime tries threads on a machine with more cores, and
// those cannot start under Node.
ortWeb.env.wasm.numThreads = 1;

const expected: { logits: number[]; value: number }[] = JSON.parse(
  readFileSync(join('tests', 'train', 'fixtures', 'dummy-expected.json'), 'utf8'),
);
const positions = [newGame({ chessColour: 'white' }), rookCapturePosition(), busiestPosition()];
const bytesOf = (name: string) => new Uint8Array(readFileSync(join('models', `${name}.onnx`)));
const metaOf = (name: string): NetMeta => JSON.parse(readFileSync(join('models', `${name}.meta.json`), 'utf8'));

/** A fetch that serves files from models/, or the given status for every request. */
const serve = (status = 200): typeof fetch => (async (url: string | URL | Request) => {
  if (status !== 200) {
    return new Response(null, { status });
  }
  const file = String(url).split('/').pop()!;
  return new Response(readFileSync(join('models', file)));
}) as typeof fetch;
const nodeDeps = (status = 200): WebNetDeps => ({ fetch: serve(status), runtime: async () => ortWeb });

describe('the browser model loader (onnxruntime-web)', () => {
  it('gives the same move logits and values as PyTorch did on the fixture positions', async () => {
    const net = await webNetFromBytes(ortWeb, metaOf('dummy'), bytesOf('dummy'), 'dummy.onnx');
    const out = await net.run(positions.map((state) => ({ state, moves: legalMoves(state) })));
    expected.forEach((e, i) => {
      expect(out.logits[i]).toHaveLength(e.logits.length);
      out.logits[i].forEach((v, j) => expect(v).toBeCloseTo(e.logits[j], 4));
      expect(out.values[i]).toBeCloseTo(e.value, 4);
    });
  });

  it('gives the same answers as the Node loader for gen-037', async () => {
    const web = await webNetFromBytes(ortWeb, metaOf('gen-037'), bytesOf('gen-037'), 'gen-037.onnx');
    const node = await loadNet(join('models', 'gen-037.onnx'));
    for (const state of positions) {
      const moves = legalMoves(state);
      const a = await web.evaluate(state, moves);
      const b = await node.evaluate(state, moves);
      a.priors.forEach((p, j) => expect(p).toBeCloseTo(b.priors[j], 5));
      expect(a.value).toBeCloseTo(b.value, 5);
    }
  });

  it('refuses a model built for different rules, naming the mismatch', async () => {
    const meta = { ...metaOf('dummy'), engine_version: 1 };
    await expect(webNetFromBytes(ortWeb, meta, bytesOf('dummy'), 'dummy.onnx')).rejects.toThrow(/engine version 1/);
  });

  it('downloads the model and its metadata from URLs', async () => {
    const net = await loadWebNet('https://example.test/a/dummy.onnx', 'https://example.test/a/dummy.meta.json', nodeDeps());
    expect(net.meta.name).toBe(metaOf('dummy').name);
    const out = await net.run([{ state: positions[1], moves: legalMoves(positions[1]) }]);
    out.logits[0].forEach((v, j) => expect(v).toBeCloseTo(expected[1].logits[j], 4));
  });

  it('explains a failed download: a missing file means the page is out of date', async () => {
    await expect(loadWebNet('https://example.test/x.onnx', 'https://example.test/x.meta.json', nodeDeps(404)))
      .rejects.toThrow("Couldn't download the trained bot (HTTP 404). The game may have been updated: reload the page.");
    await expect(loadWebNet('https://example.test/x.onnx', 'https://example.test/x.meta.json', nodeDeps(500)))
      .rejects.toThrow("Couldn't download the trained bot (HTTP 500). Try again in a moment.");
    const offline: WebNetDeps = { fetch: (async () => { throw new TypeError('Failed to fetch'); }) as typeof fetch, runtime: async () => ortWeb };
    await expect(loadWebNet('https://example.test/x.onnx', 'https://example.test/x.meta.json', offline))
      .rejects.toThrow("Couldn't download the trained bot: Failed to fetch. Check your connection and try again.");
  });
});
