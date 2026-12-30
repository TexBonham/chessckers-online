import type { InferenceSession } from 'onnxruntime-common';
import { checkMeta, netFromSession, type Net, type NetMeta, type OrtModule } from './net-core';

/** What the browser loader needs from onnxruntime-web. */
export interface WebRuntime extends OrtModule {
  InferenceSession: { create(model: Uint8Array): Promise<InferenceSession> };
}

export interface WebNetDeps {
  fetch: typeof fetch;
  /** The runtime, set up for this page; imported only when it is first needed. */
  runtime: () => Promise<WebRuntime>;
}

/**
 * onnxruntime-web for this page: loaded on first use (it is large), single-threaded (GitHub Pages cannot send the
 * headers WASM threads need), with its .wasm file served from the build.
 */
async function pageRuntime(): Promise<WebRuntime> {
  const ort = await import('onnxruntime-web/wasm');
  const { default: wasm } = await import('onnxruntime-web/ort-wasm-simd-threaded.wasm?url');
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.wasmPaths = { wasm };
  return ort;
}

const pageDeps: WebNetDeps = { fetch: (input, init) => fetch(input, init), runtime: pageRuntime };

/** A Net over model bytes already in memory, refused if it was built for other rules or inputs. */
export async function webNetFromBytes(ort: WebRuntime, meta: NetMeta, bytes: Uint8Array, name: string): Promise<Net> {
  checkMeta(meta, name);
  const session = await ort.InferenceSession.create(bytes);
  return netFromSession(meta, ort, session);
}

async function download(f: typeof fetch, url: string): Promise<Response> {
  let res: Response;
  try {
    res = await f(url);
  } catch (e) {
    throw new Error(`Couldn't download the trained bot: ${(e as Error).message}. Check your connection and try again.`);
  }
  if (res.status === 404) {
    throw new Error("Couldn't download the trained bot (HTTP 404). The game may have been updated: reload the page.");
  }
  if (!res.ok) {
    throw new Error(`Couldn't download the trained bot (HTTP ${res.status}). Try again in a moment.`);
  }
  return res;
}

/** Downloads a model and its metadata and opens it with onnxruntime-web: the trained bot in the browser. */
export async function loadWebNet(modelUrl: string, metaUrl: string, deps: WebNetDeps = pageDeps): Promise<Net> {
  const [metaRes, modelRes] = await Promise.all([download(deps.fetch, metaUrl), download(deps.fetch, modelUrl)]);
  const meta = (await metaRes.json()) as NetMeta;
  const bytes = new Uint8Array(await modelRes.arrayBuffer());
  const ort = await deps.runtime();
  return webNetFromBytes(ort, meta, bytes, modelUrl);
}
