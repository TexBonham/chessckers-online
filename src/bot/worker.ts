import type { GameState, Move } from '../engine/types';
import type { AsyncBot } from './bot';
import type { Level, NamedBot } from './registry';
import { makeBot } from './registry';

export interface ThinkRequest {
  type: 'think';
  id: number;
  state: GameState;
  /** A bot name for makeBot, such as "search:medium". */
  spec: string;
  timeMs: number;
  seed: number;
}

/** Think about `state`, the player to move, until the next message (Hard bots only). */
export interface PonderRequest {
  type: 'ponder';
  state: GameState;
  spec: string;
}

export interface StopRequest {
  type: 'stop';
}

export type WorkerRequest = ThinkRequest | PonderRequest | StopRequest;

export interface ThinkReply {
  id: number;
  move?: Move;
  error?: string;
}

/** A ponder slice: the longest the next message waits. */
export const PONDER_SLICE_MS = 100;
/** Pondering stops after this long on one player turn (battery, heat). */
export const PONDER_LIMIT_MS = 20_000;

export interface HostOptions {
  sliceMs?: number;
  limitMs?: number;
  yieldNow?: () => Promise<void>;
  now?: () => number;
  /** Builds an async bot such as "trained:hard"; default: the trained bot, loaded on first use. */
  makeAsync?: (spec: string) => Promise<AsyncBot>;
}

const ASYNC_PREFIX = 'trained:';

/** The trained bot for a "trained:<level>" spec: its code and onnxruntime-web load only when it is first picked. */
async function makeTrainedFromSpec(spec: string): Promise<AsyncBot> {
  const level = spec.slice(ASYNC_PREFIX.length);
  if (level !== 'easy' && level !== 'medium' && level !== 'hard') {
    throw new Error(`Unknown trained bot level "${level}"`);
  }
  const { makeWebTrainedBot } = await import('./trained-web');
  return makeWebTrainedBot(level as Level);
}

export interface BotHost {
  /** Every request first stops any pondering. Answers a think request; ponder and stop requests get no reply. */
  handle(r: WorkerRequest): ThinkReply | null;
  /**
   * As handle, for every bot: an async bot's answer comes when its move is ready, and none comes if a later request
   * superseded the think. The worker answers through this.
   */
  respond(r: WorkerRequest): Promise<ThinkReply | null>;
  /** The bot for `spec`, built once and kept, with whatever it has learned this game. */
  bot(spec: string): NamedBot;
  pondering(): boolean;
  /** Settles when the latest pondering has stopped. */
  ponderDone(): Promise<void>;
}

const yieldToEvents = () => new Promise<void>((resolve) => {
  setTimeout(resolve, 0);
});

export function createBotHost(o: HostOptions = {}): BotHost {
  const sliceMs = o.sliceMs ?? PONDER_SLICE_MS;
  const limitMs = o.limitMs ?? PONDER_LIMIT_MS;
  const yieldNow = o.yieldNow ?? yieldToEvents;
  const now = o.now ?? (() => performance.now());
  const makeAsync = o.makeAsync ?? makeTrainedFromSpec;
  const bots = new Map<string, NamedBot>();
  const asyncBots = new Map<string, Promise<AsyncBot>>();
  /** Bumped by every request, so a running ponder loop sees it has been superseded. */
  let generation = 0;
  /** The generation of the ponder loop still running, if any. */
  let active: number | null = null;
  let done: Promise<void> = Promise.resolve();

  const bot = (spec: string): NamedBot => {
    let b = bots.get(spec);
    if (b === undefined) {
      b = makeBot(spec);
      bots.set(spec, b);
    }
    return b;
  };

  const ponderLoop = async (b: NamedBot, state: GameState, mine: number): Promise<void> => {
    const start = now();
    try {
      // Yield first, so the request that started pondering returns at once.
      await yieldNow();
      while (mine === generation && now() - start < limitMs) {
        b.ponder?.(state, sliceMs);
        await yieldNow();
      }
    } catch {
      // A failed ponder only ends the pondering; the next think starts as usual.
    }
    if (active === mine) {
      active = null;
    }
  };

  /** Built once per spec; a failed build is forgotten, so the next think tries again. */
  const asyncBot = (spec: string): Promise<AsyncBot> => {
    let b = asyncBots.get(spec);
    if (b === undefined) {
      b = makeAsync(spec);
      asyncBots.set(spec, b);
      b.catch(() => asyncBots.delete(spec));
    }
    return b;
  };

  const thinkAsync = async (r: ThinkRequest, mine: number): Promise<ThinkReply | null> => {
    let reply: ThinkReply;
    try {
      const b = await asyncBot(r.spec);
      reply = { id: r.id, move: await b.chooseMove(r.state, { timeMs: r.timeMs, seed: r.seed }) };
    } catch (e) {
      reply = { id: r.id, error: (e as Error).message };
    }
    if (mine !== generation) {
      return null;
    }
    return reply;
  };

  const handle = (r: WorkerRequest): ThinkReply | null => {
    generation++;
    if (r.type === 'stop') {
      return null;
    }
    if (r.type === 'ponder') {
      let b: NamedBot;
      try {
        b = bot(r.spec);
      } catch {
        return null;
      }
      if (b.ponder === undefined) {
        return null;
      }
      active = generation;
      done = ponderLoop(b, r.state, generation);
      return null;
    }
    try {
      return { id: r.id, move: bot(r.spec).chooseMove(r.state, { timeMs: r.timeMs, seed: r.seed }) };
    } catch (e) {
      return { id: r.id, error: (e as Error).message };
    }
  };

  return {
    handle,
    async respond(r) {
      if (r.type === 'think' && r.spec.startsWith(ASYNC_PREFIX)) {
        generation++;
        return thinkAsync(r, generation);
      }
      return handle(r);
    },
    bot,
    pondering: () => active !== null,
    ponderDone: () => done,
  };
}

interface WorkerScope {
  onmessage: ((e: MessageEvent<WorkerRequest>) => void) | null;
  postMessage(reply: ThinkReply): void;
}

// Imported by tests outside a worker too, where there is nothing to listen on.
if (typeof (globalThis as Record<string, unknown>).WorkerGlobalScope !== 'undefined') {
  const scope = globalThis as unknown as WorkerScope;
  const host = createBotHost();
  scope.onmessage = (e) => {
    void host.respond(e.data).then((reply) => {
      if (reply !== null) {
        scope.postMessage(reply);
      }
    });
  };
}
