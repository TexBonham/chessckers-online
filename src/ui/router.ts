import type { Side } from '../engine/types';

export type BotKind = 'search' | 'mcts';
export type BotLevel = 'easy' | 'medium' | 'hard';

export type Route =
  | { name: 'lobby' }
  | { name: 'game'; id: string }
  | { name: 'practice' }
  | { name: 'computer'; bot: BotKind; level: BotLevel; side: Side };

function pick<T extends string>(value: string | null, allowed: readonly T[], fallback: T): T {
  const found = allowed.find((a) => a === value);
  if (found === undefined) {
    return fallback;
  }
  return found;
}

export function parseRoute(hash: string): Route {
  const h = hash.replace(/^#\/?/, '');
  if (h === 'practice') {
    return { name: 'practice' };
  }
  const computer = /^computer(?:\?(.*))?$/.exec(h);
  if (computer) {
    const q = new URLSearchParams(computer[1] ?? '');
    return {
      name: 'computer',
      bot: pick(q.get('bot'), ['search', 'mcts'] as const, 'search'),
      level: pick(q.get('level'), ['easy', 'medium', 'hard'] as const, 'medium'),
      side: pick(q.get('side'), ['chess', 'checkers'] as const, 'chess'),
    };
  }
  const m = /^game\/([A-Za-z0-9_-]+)$/.exec(h);
  if (m) {
    return { name: 'game', id: m[1] };
  }
  return { name: 'lobby' };
}

export const gameLink = (id: string) => `${location.origin}${location.pathname}#/game/${id}`;

export const computerLink = (bot: BotKind, level: BotLevel, side: Side) => `#/computer?bot=${bot}&level=${level}&side=${side}`;
