import { readFile } from 'node:fs/promises';
import * as ort from 'onnxruntime-node';
import { checkMeta, netFromSession, type Net, type NetMeta } from './net-core';

export { checkMeta, packBatch, type Net, type NetItem, type NetMeta } from './net-core';

/** Loads `<model>.onnx` and its `<model>.meta.json` from disk with onnxruntime-node: training and the arena. */
export async function loadNet(path: string): Promise<Net> {
  const meta = JSON.parse(await readFile(path.replace(/\.onnx$/, '.meta.json'), 'utf8')) as NetMeta;
  checkMeta(meta, path);
  const session = await ort.InferenceSession.create(path);
  return netFromSession(meta, ort, session);
}
