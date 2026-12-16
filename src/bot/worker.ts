import type { GameState, Move } from '../engine/types';
import type { NamedBot } from './registry';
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
}

export interface BotHost {
  /** Every request first stops any pondering. Answers a think request; ponder and stop requests get no reply. */
  handle(r: WorkerRequest): ThinkReply | null;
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
  const bots = new Map<string, NamedBot>();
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

  return {
    handle(r) {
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
    const reply = host.handle(e.data);
    if (reply !== null) {
      scope.postMessage(reply);
    }
  };
}
