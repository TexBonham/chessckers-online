// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { deletePosition, listPositions, renamePosition, savePosition } from '../../src/ui/saved-positions';

describe('saved positions', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.restoreAllMocks());

  it('saves positions and lists them newest first', () => {
    vi.spyOn(Date, 'now').mockReturnValueOnce(1000).mockReturnValueOnce(2000);
    const a = savePosition('Rook capture', 'ck1/a');
    const b = savePosition('Stranded pawn', 'ck1/b');
    expect(a.id).not.toBe(b.id);
    expect(listPositions().map((p) => p.name)).toEqual(['Stranded pawn', 'Rook capture']);
    expect(listPositions()[1]).toEqual({ id: a.id, name: 'Rook capture', code: 'ck1/a', savedAtMs: 1000 });
  });

  it('renames and deletes', () => {
    const a = savePosition('One', 'ck1/a');
    const b = savePosition('Two', 'ck1/b');
    renamePosition(a.id, 'First');
    deletePosition(b.id);
    expect(listPositions().map((p) => p.name)).toEqual(['First']);
  });

  it('reads a damaged store as empty', () => {
    localStorage.setItem('chesskers.positions', '{not json');
    expect(listPositions()).toEqual([]);
    localStorage.setItem('chesskers.positions', JSON.stringify([{ name: 'no code' }, 7]));
    expect(listPositions()).toEqual([]);
  });

  it('still answers when the browser refuses storage', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(listPositions()).toEqual([]);
    expect(savePosition('Kept', 'ck1/a')).toMatchObject({ name: 'Kept', code: 'ck1/a' });
  });
});
