export type Route = { name: 'lobby' } | { name: 'game'; id: string } | { name: 'practice' };

export function parseRoute(hash: string): Route {
  const h = hash.replace(/^#\/?/, '');
  if (h === 'practice') {
    return { name: 'practice' };
  }
  const m = /^game\/([A-Za-z0-9_-]+)$/.exec(h);
  if (m) {
    return { name: 'game', id: m[1] };
  }
  return { name: 'lobby' };
}

export const gameLink = (id: string) => `${location.origin}${location.pathname}#/game/${id}`;
