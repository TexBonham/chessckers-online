import type { GameState, Move } from '../engine/types';
import { makeBot } from './registry';

export interface ThinkRequest {
  id: number;
  state: GameState;
  /** A bot name for makeBot, such as "search:medium". */
  spec: string;
  timeMs: number;
  seed: number;
}

export interface ThinkReply {
  id: number;
  move?: Move;
  error?: string;
}

export function handleThink(r: ThinkRequest): ThinkReply {
  try {
    const bot = makeBot(r.spec);
    return { id: r.id, move: bot.chooseMove(r.state, { timeMs: r.timeMs, seed: r.seed }) };
  } catch (e) {
    return { id: r.id, error: (e as Error).message };
  }
}

interface WorkerScope {
  onmessage: ((e: MessageEvent<ThinkRequest>) => void) | null;
  postMessage(reply: ThinkReply): void;
}

// Imported by tests outside a worker too, where there is nothing to listen on.
if (typeof (globalThis as Record<string, unknown>).WorkerGlobalScope !== 'undefined') {
  const scope = globalThis as unknown as WorkerScope;
  scope.onmessage = (e) => {
    scope.postMessage(handleThink(e.data));
  };
}
