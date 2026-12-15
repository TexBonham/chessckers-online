/** Positions saved by name in this browser (design 2026-12-15 §3.4). */
export interface SavedPosition {
  id: string;
  name: string;
  code: string;
  savedAtMs: number;
}

const KEY = 'chesskers.positions';

function isSaved(x: unknown): x is SavedPosition {
  const p = x as SavedPosition;
  return typeof x === 'object' && x !== null && typeof p.id === 'string' && typeof p.name === 'string'
    && typeof p.code === 'string' && typeof p.savedAtMs === 'number';
}

function read(): SavedPosition[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed.filter(isSaved);
  } catch {
    return [];
  }
}

function write(list: SavedPosition[]): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
  } catch {
    // Storage refused (private browsing): the position still works for this visit, it just is not kept.
  }
}

export function listPositions(): SavedPosition[] {
  return read().sort((a, b) => b.savedAtMs - a.savedAtMs);
}

export function savePosition(name: string, code: string): SavedPosition {
  const now = Date.now();
  const entry: SavedPosition = {
    id: `${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    name: name.trim() || 'Untitled position',
    code,
    savedAtMs: now,
  };
  write([...read(), entry]);
  return entry;
}

export function renamePosition(id: string, name: string): void {
  write(read().map((p) => {
    if (p.id !== id) {
      return p;
    }
    return { ...p, name: name.trim() || p.name };
  }));
}

export function deletePosition(id: string): void {
  write(read().filter((p) => p.id !== id));
}
