import type { InferenceSession, Tensor } from 'onnxruntime-common';
import type { Evaluation } from '../bot/mcts';
import type { GameState, Move } from '../engine/types';
import { ENGINE_VERSION } from '../net/game-logic';
import { MOVE_KINDS, MOVE_SCALARS, encodeMoves } from './move-features';
import { PLANES, encodePlanes } from './planes';

/** A model's metadata, kept beside it as `<model>.meta.json` (train/CONTRACT.md). */
export interface NetMeta {
  engine_version: number;
  planes: string[];
  move_kinds: string[];
  move_scalars: string[];
  width: number;
  blocks: number;
  name: string;
}

export interface NetItem {
  state: GameState;
  moves: Move[];
}

export interface Net {
  meta: NetMeta;
  /** Raw outputs per position: one logit per move (same order) and a value in [-1, 1] for the side to move. */
  run(items: NetItem[]): Promise<{ logits: Float32Array[]; values: number[] }>;
  /** The search's view: priors are the softmax of the logits, value the side to move's win probability. */
  evaluate(s: GameState, moves: Move[]): Promise<Evaluation>;
}

/** The contract's inputs for a batch of positions, as typed arrays with their shapes. */
export function packBatch(items: NetItem[]) {
  const counts = items.map((it) => it.moves.length);
  const total = counts.reduce((a, b) => a + b, 0);
  const planes = new Float32Array(items.length * PLANES.length * 100);
  const from = new BigInt64Array(total);
  const to = new BigInt64Array(total);
  const captured = new Float32Array(total * 100);
  const kind = new Float32Array(total * MOVE_KINDS.length);
  const scalars = new Float32Array(total * MOVE_SCALARS.length);
  const position = new BigInt64Array(total);
  let row = 0;
  items.forEach((it, b) => {
    planes.set(encodePlanes(it.state), b * PLANES.length * 100);
    const m = encodeMoves(it.state, it.moves);
    for (let i = 0; i < m.count; i++) {
      from[row + i] = BigInt(m.from[i]);
      to[row + i] = BigInt(m.to[i]);
      position[row + i] = BigInt(b);
    }
    captured.set(m.captured, row * 100);
    kind.set(m.kind, row * MOVE_KINDS.length);
    scalars.set(m.scalars, row * MOVE_SCALARS.length);
    row += m.count;
  });
  return { counts, total, planes, from, to, captured, kind, scalars, position };
}

function sameList(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

/** Refuses a model whose inputs or rules differ from this build's. */
export function checkMeta(meta: NetMeta, path: string): void {
  const problems: string[] = [];
  if (meta.engine_version !== ENGINE_VERSION) {
    problems.push(`engine version ${meta.engine_version}, this build is ${ENGINE_VERSION}`);
  }
  if (!sameList(meta.planes, PLANES)) {
    problems.push('different planes');
  }
  if (!sameList(meta.move_kinds, MOVE_KINDS)) {
    problems.push('different move kinds');
  }
  if (!sameList(meta.move_scalars, MOVE_SCALARS)) {
    problems.push('different move scalars');
  }
  if (problems.length > 0) {
    throw new Error(`The model ${path} does not match this build: ${problems.join('; ')}.`);
  }
}

function softmax(logits: Float32Array): number[] {
  const top = Math.max(...logits);
  const exp = Array.from(logits, (x) => Math.exp(x - top));
  const total = exp.reduce((a, b) => a + b, 0);
  return exp.map((x) => x / total);
}

/** What the net needs from an ONNX runtime module: the same in onnxruntime-node and onnxruntime-web. */
export interface OrtModule {
  Tensor: typeof Tensor;
}

/** A Net over an open session of either runtime: inputs and outputs as train/CONTRACT.md fixes them. */
export function netFromSession(meta: NetMeta, ort: OrtModule, session: InferenceSession): Net {
  const run: Net['run'] = async (items) => {
    const p = packBatch(items);
    const feeds = {
      planes: new ort.Tensor('float32', p.planes, [items.length, PLANES.length, 10, 10]),
      move_from: new ort.Tensor('int64', p.from, [p.total]),
      move_to: new ort.Tensor('int64', p.to, [p.total]),
      move_captured: new ort.Tensor('float32', p.captured, [p.total, 100]),
      move_kind: new ort.Tensor('float32', p.kind, [p.total, MOVE_KINDS.length]),
      move_scalars: new ort.Tensor('float32', p.scalars, [p.total, MOVE_SCALARS.length]),
      move_position: new ort.Tensor('int64', p.position, [p.total]),
    };
    const out = await session.run(feeds);
    const allLogits = out.move_logits.data as Float32Array;
    const values = Array.from(out.value.data as Float32Array);
    const logits: Float32Array[] = [];
    let row = 0;
    for (const c of p.counts) {
      logits.push(allLogits.slice(row, row + c));
      row += c;
    }
    return { logits, values };
  };

  return {
    meta,
    run,
    async evaluate(s, moves) {
      const out = await run([{ state: s, moves }]);
      return { priors: softmax(out.logits[0]), value: (out.values[0] + 1) / 2 };
    },
  };
}
