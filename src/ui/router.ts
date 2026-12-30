import type { RuleVariants, Side } from '../engine/types';
import { variantsFromQuery, variantsToQuery } from '../engine/variants';

export type BotKind = 'search' | 'mcts' | 'trained';
export type BotLevel = 'easy' | 'medium' | 'hard';

/** `start` is a position code (engine/position-code) to begin from instead of the opening. */
export type Route =
  | { name: 'lobby'; start?: string }
  | { name: 'game'; id: string }
  | { name: 'practice'; start?: string }
  | { name: 'setup'; start?: string }
  | { name: 'computer'; bot: BotKind; level: BotLevel; side: Side; start?: string; variants?: RuleVariants };

function pick<T extends string>(value: string | null, allowed: readonly T[], fallback: T): T {
  const found = allowed.find((a) => a === value);
  if (found === undefined) {
    return fallback;
  }
  return found;
}

/** Adds `start` to a route when the address carries one. */
function withStart<T extends object>(route: T, q: URLSearchParams): T & { start?: string } {
  const start = q.get('start');
  if (start === null || start === '') {
    return route;
  }
  return { ...route, start };
}

export function parseRoute(hash: string): Route {
  const h = hash.replace(/^#\/?/, '');
  const [path, query] = h.split('?', 2);
  const q = new URLSearchParams(query ?? '');
  if (path === 'practice') {
    return withStart({ name: 'practice' as const }, q);
  }
  if (path === 'setup') {
    return withStart({ name: 'setup' as const }, q);
  }
  if (path === 'computer') {
    const route: Extract<Route, { name: 'computer' }> = withStart({
      name: 'computer' as const,
      bot: pick(q.get('bot'), ['search', 'mcts', 'trained'] as const, 'search'),
      level: pick(q.get('level'), ['easy', 'medium', 'hard'] as const, 'medium'),
      side: pick(q.get('side'), ['chess', 'checkers'] as const, 'chess'),
    }, q);
    const variants = variantsFromQuery(q.get('rules'));
    if (variants !== undefined) {
      route.variants = variants;
    }
    return route;
  }
  const m = /^game\/([A-Za-z0-9_-]+)$/.exec(h);
  if (m) {
    return { name: 'game', id: m[1] };
  }
  return withStart({ name: 'lobby' as const }, q);
}

export const gameLink = (id: string) => `${location.origin}${location.pathname}#/game/${id}`;

function startQuery(start: string | undefined, joiner: '?' | '&'): string {
  if (start === undefined) {
    return '';
  }
  return `${joiner}start=${encodeURIComponent(start)}`;
}

export function computerLink(bot: BotKind, level: BotLevel, side: Side, start?: string, variants?: RuleVariants): string {
  let link = `#/computer?bot=${bot}&level=${level}&side=${side}${startQuery(start, '&')}`;
  const rules = variantsToQuery(variants);
  if (rules !== '') {
    link += `&rules=${rules}`;
  }
  return link;
}

export const practiceLink = (start?: string) => `#/practice${startQuery(start, '?')}`;

export const setupLink = (start?: string) => `#/setup${startQuery(start, '?')}`;

export const lobbyLink = (start?: string) => `#/lobby${startQuery(start, '?')}`;
