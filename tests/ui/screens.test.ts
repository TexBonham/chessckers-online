// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { newGameDoc, type GameDoc } from '../../src/net/game-logic';
import { mountGame } from '../../src/ui/game-screen';
import { practiceSource } from '../../src/ui/game-source';
import { renderLobby, type LobbyNet } from '../../src/ui/lobby-screen';
import { position } from '../engine/helpers';
import { newGame } from '../../src/engine/board';
import { decodePosition, encodePosition } from '../../src/engine/position-code';
import { lobbyLink, practiceLink, setupLink } from '../../src/ui/router';
import { listPositions } from '../../src/ui/saved-positions';

const flush = () => new Promise((r) => setTimeout(r, 0));
const click = (el: Element | null) => el!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
const sqEl = (root: Element, name: string) => root.querySelector(`rect.cell[data-sq="${name}"]`);

afterEach(() => {
  document.body.innerHTML = '';
});

describe('lobby', () => {
  it('review focus #2: without Firebase config it says so and offers the practice board', () => {
    const root = document.createElement('div');
    renderLobby(root, { configured: false });
    expect(root.textContent).toContain("Online play isn't set up yet");
    expect(root.querySelector('a[href="#/practice"]')).not.toBeNull();
  });

  it('lists games by section with the right actions and creates games with the chosen options', async () => {
    const now = Date.now();
    const waiting: GameDoc = { id: 'w1', ...newGameDoc({ uid: 'ana', name: 'Ana', seat: 'chess', options: { chessColour: 'white' }, clock: null, nowMs: now }) };
    const mine: GameDoc = { id: 'm1', ...newGameDoc({ uid: 'me', name: 'Me', seat: 'checkers', options: { chessColour: 'white' }, clock: null, nowMs: now }) };
    const net: LobbyNet = {
      uid: 'me',
      name: 'Me',
      subscribeLobby: (cb) => { cb([waiting, mine]); return () => {}; },
      createGame: vi.fn(async () => 'new1'),
      joinGame: vi.fn(async () => {}),
      cancelGame: vi.fn(async () => {}),
      renameMe: vi.fn(),
    };
    const root = document.createElement('div');
    document.body.appendChild(root);
    renderLobby(root, { configured: true, net });
    expect(root.querySelector('[data-section="waiting"]')!.textContent).toContain('Ana');
    click(root.querySelector('[data-action="join"][data-game="w1"]'));
    await flush();
    expect(net.joinGame).toHaveBeenCalledWith('w1', 'checkers');
    expect(root.querySelector('[data-action="cancel"][data-game="m1"]')).not.toBeNull();

    (root.querySelector('input[name="seat"][value="both"]') as HTMLInputElement).click();
    (root.querySelector('select[name="clock"]') as HTMLSelectElement).value = '10+0';
    click(root.querySelector('[data-action="create"]'));
    await flush();
    expect(net.createGame).toHaveBeenCalledWith({ seat: 'both', chessColour: 'white', clock: { initialMs: 600_000, incrementMs: 0 } });
    expect(location.hash).toBe('#/game/new1');
  });
});

describe('rule variants in the lobby and the game screen (2026-12-22)', () => {
  const tick = (root: Element, form: string, key: string) =>
    (root.querySelector(`${form} input[name="rule"][value="${key}"]`) as HTMLInputElement).click();

  function lobbyWith(games: GameDoc[]) {
    const net: LobbyNet = {
      uid: 'me', name: 'Me', subscribeLobby: (cb) => { cb(games); return () => {}; },
      createGame: vi.fn(async () => 'new1'), joinGame: vi.fn(async () => {}), cancelGame: vi.fn(async () => {}), renameMe: vi.fn(),
    };
    const root = document.createElement('div');
    document.body.appendChild(root);
    renderLobby(root, { configured: true, net });
    return { root, net };
  }

  it('both forms offer the four rules, all off', () => {
    const { root } = lobbyWith([]);
    for (const form of ['.new-game', '.vs-computer']) {
      const boxes = [...root.querySelectorAll<HTMLInputElement>(`${form} input[name="rule"]`)];
      expect(boxes.map((b) => b.value)).toEqual(['singlePromotion', 'pawnMiddleKings', 'oneMoveOpening', 'noBackRankDouble']);
      expect(boxes.every((b) => !b.checked)).toBe(true);
      expect(root.querySelector(form)!.textContent).toContain('One crown per arrival');
    }
  });

  it('creates an online game with the ticked rules, and without any when none is ticked', async () => {
    const { root, net } = lobbyWith([]);
    click(root.querySelector('[data-action="create"]'));
    await flush();
    expect(net.createGame).toHaveBeenLastCalledWith(expect.objectContaining({ variants: undefined }));
    tick(root, '.new-game', 'pawnMiddleKings');
    tick(root, '.new-game', 'singlePromotion');
    root.querySelector('[data-action="create"]')!.removeAttribute('disabled');
    click(root.querySelector('[data-action="create"]'));
    await flush();
    expect(net.createGame).toHaveBeenLastCalledWith(expect.objectContaining({ variants: { singlePromotion: true, pawnMiddleKings: true } }));
  });

  it('starts a computer game with the ticked rules in its link', () => {
    const { root } = lobbyWith([]);
    tick(root, '.vs-computer', 'oneMoveOpening');
    tick(root, '.vs-computer', 'singlePromotion');
    click(root.querySelector('[data-action="play-computer"]'));
    expect(location.hash).toBe('#/computer?bot=search&level=medium&side=chess&rules=one-crown,one-move');
  });

  it('marks a listed game that plays under variants', () => {
    const variant: GameDoc = { id: 'v1', ...newGameDoc({ uid: 'ana', name: 'Ana', seat: 'chess', options: { chessColour: 'white', variants: { singlePromotion: true, oneMoveOpening: true } }, clock: null, nowMs: Date.now() }) };
    const standard: GameDoc = { id: 's1', ...newGameDoc({ uid: 'bo', name: 'Bo', seat: 'chess', options: { chessColour: 'white' }, clock: null, nowMs: Date.now() }) };
    const { root } = lobbyWith([variant, standard]);
    const rows = [...root.querySelectorAll('.game-row')];
    const text = (who: string) => rows.find((r) => r.textContent!.includes(who))!.querySelector('.meta')!.textContent;
    expect(text('Ana')).toContain('Variants: One crown per arrival, Chess opens with one move');
    expect(text('Bo')).not.toContain('Variants');
  });

  it('the game screen names the variants in play, and shows nothing for the standard rules', () => {
    const root = document.createElement('div');
    document.body.appendChild(root);
    mountGame(root, practiceSource(newGame({ chessColour: 'white', variants: { pawnMiddleKings: true } })));
    const line = root.querySelector('.rules') as HTMLElement;
    expect(line.hidden).toBe(false);
    expect(line.textContent).toBe('Variant rules: d7 and e7 start as pawns.');
    const plain = document.createElement('div');
    document.body.appendChild(plain);
    mountGame(plain, practiceSource());
    expect((plain.querySelector('.rules') as HTMLElement).hidden).toBe(true);
  });
});

describe('game screen (practice board)', () => {
  it('plays chess\'s two opening moves and a checkers reply by clicking squares', async () => {
    const root = document.createElement('div');
    document.body.appendChild(root);
    mountGame(root, practiceSource());
    for (const [a, b] of [['e2', 'e4'], ['d2', 'd4'], ['a6', 'b5']]) {
      click(sqEl(root, a));
      click(sqEl(root, b));
      await flush();
    }
    expect(root.querySelectorAll('.move-list li')).toHaveLength(3);
    expect(root.querySelector('.status')!.textContent).toContain('Chess to move');
  });

  it('Q33: pops up check for the side in check', async () => {
    const root = document.createElement('div');
    document.body.appendChild(root);
    mountGame(root, practiceSource(position({ e4: 'K', f5: 'p' }, { sideToMove: 'chess', chessMovesLeft: 1 })));
    await flush();
    expect([...document.querySelectorAll('.toast')].map((t) => t.textContent)).toContain('Check!');
  });

  it('Q33: pops up a forced capture for checkers', async () => {
    const root = document.createElement('div');
    document.body.appendChild(root);
    mountGame(root, practiceSource(position({ a1: 'K', d5: 'p', c4: 'P' }, { sideToMove: 'checkers', chessMovesLeft: 1 })));
    await flush();
    expect([...document.querySelectorAll('.toast')].map((t) => t.textContent)).toContain('You must capture.');
  });

  it('Q36: hints start off; the switch shows and hides move highlights', async () => {
    localStorage.removeItem('chesskers.hints');
    const root = document.createElement('div');
    document.body.appendChild(root);
    mountGame(root, practiceSource());
    click(sqEl(root, 'e2'));
    expect(root.querySelector('rect.cell.selected')).not.toBeNull();
    expect(root.querySelectorAll('.target.hint')).toHaveLength(0);
    expect(root.querySelector('[data-action="hints"]')!.textContent).toBe('Hints: off');
    click(root.querySelector('[data-action="hints"]'));
    expect(root.querySelectorAll('.target.hint').length).toBeGreaterThan(0);
    click(root.querySelector('[data-action="hints"]'));
    expect(root.querySelectorAll('.target.hint')).toHaveLength(0);
  });

  it('remembers the hints choice for the next game', async () => {
    localStorage.removeItem('chesskers.hints');
    const first = document.createElement('div');
    document.body.appendChild(first);
    mountGame(first, practiceSource());
    click(first.querySelector('[data-action="hints"]'));
    first.remove();
    const second = document.createElement('div');
    document.body.appendChild(second);
    mountGame(second, practiceSource());
    expect(second.querySelector('[data-action="hints"]')!.textContent).toBe('Hints: on');
    localStorage.removeItem('chesskers.hints');
  });

  it('shows the pieces-to-move choice in its own column left of the board, not under it', async () => {
    const root = document.createElement('div');
    document.body.appendChild(root);
    mountGame(root, practiceSource(position({ a1: 'K', d4: 'kkp' }, { sideToMove: 'checkers', chessMovesLeft: 1 })));
    click(sqEl(root, 'd4'));
    const row = root.querySelector('.board-row') as HTMLElement;
    const picker = row.querySelector('.count-picker') as HTMLElement;
    expect(row.firstElementChild).toBe(picker);
    expect([...picker.querySelectorAll('[data-count]')].map((b) => b.textContent)).toEqual(['1', '2', '3']);
    expect(root.querySelector('.action-bar [data-count]')).toBeNull();
    click(picker.querySelector('[data-count="1"]'));
    expect(picker.querySelector('.chip.on')!.textContent).toBe('1');
    click(sqEl(root, 'd4'));
    expect(picker.querySelectorAll('[data-count]')).toHaveLength(0);
  });

  it('slides the moved piece to its square, then shows it there', async () => {
    const root = document.createElement('div');
    document.body.appendChild(root);
    mountGame(root, practiceSource());
    click(sqEl(root, 'e2'));
    click(sqEl(root, 'e4'));
    await flush();
    expect(root.querySelectorAll('g.piece.sliding')).toHaveLength(1);
    expect(root.querySelector('g.piece[data-sq="e4"]')).toBeNull();
    await new Promise((r) => setTimeout(r, 450));
    expect(root.querySelectorAll('g.piece.sliding')).toHaveLength(0);
    expect(root.querySelector('g.piece[data-sq="e4"]')).not.toBeNull();
  });

  it('keeps the squares in place while a piece slides, so a click mid-slide still lands on its square', async () => {
    const root = document.createElement('div');
    document.body.appendChild(root);
    mountGame(root, practiceSource());
    click(sqEl(root, 'e2'));
    click(sqEl(root, 'e4'));
    await flush();
    const d2 = sqEl(root, 'd2');
    await new Promise((r) => setTimeout(r, 80));
    expect(root.querySelectorAll('g.piece.sliding')).toHaveLength(1);
    expect(d2!.isConnected).toBe(true);
    click(d2);
    expect(root.querySelector('rect.cell.selected[data-sq="d2"]')).not.toBeNull();
  });

  it('does not slide when the player prefers reduced motion', async () => {
    const original = window.matchMedia;
    window.matchMedia = ((query: string) => ({ matches: query.includes('reduce'), media: query })) as unknown as typeof window.matchMedia;
    try {
      const root = document.createElement('div');
      document.body.appendChild(root);
      mountGame(root, practiceSource());
      click(sqEl(root, 'e2'));
      click(sqEl(root, 'e4'));
      await flush();
      expect(root.querySelectorAll('g.piece.sliding')).toHaveLength(0);
      expect(root.querySelector('g.piece[data-sq="e4"]')).not.toBeNull();
    } finally {
      window.matchMedia = original;
    }
  });

  it('a second move straight after the first replaces its slide instead of stacking', async () => {
    const root = document.createElement('div');
    document.body.appendChild(root);
    mountGame(root, practiceSource());
    click(sqEl(root, 'e2'));
    click(sqEl(root, 'e4'));
    await flush();
    click(sqEl(root, 'd2'));
    click(sqEl(root, 'd4'));
    await flush();
    expect(root.querySelectorAll('g.piece.sliding')).toHaveLength(1);
    expect(root.querySelector('g.piece[data-sq="e4"]')).not.toBeNull();
    expect(root.querySelector('g.piece[data-sq="d4"]')).toBeNull();
    await new Promise((r) => setTimeout(r, 450));
    expect(root.querySelector('g.piece[data-sq="d4"]')).not.toBeNull();
  });

  it('undo takes back the last move on the practice board', async () => {
    const root = document.createElement('div');
    document.body.appendChild(root);
    mountGame(root, practiceSource());
    click(sqEl(root, 'e2'));
    click(sqEl(root, 'e4'));
    await flush();
    click(root.querySelector('[data-action="undo"]'));
    await flush();
    expect(root.querySelectorAll('.move-list li')).toHaveLength(0);
  });
});

describe('position tools on the game screen', () => {
  afterEach(() => {
    document.body.innerHTML = '';
    location.hash = '';
    localStorage.clear();
    vi.restoreAllMocks();
  });

  const setup = (start?: Parameters<typeof practiceSource>[0]) => {
    const root = document.createElement('div');
    document.body.appendChild(root);
    mountGame(root, practiceSource(start));
    return root;
  };
  const action = (root: Element, name: string) => root.querySelector(`[data-action="${name}"]`);
  const dialog = () => document.querySelector('.position-dialog');

  it('copies the code of the position on the board', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const root = setup();
    click(action(root, 'copy-position'));
    await flush();
    expect(writeText).toHaveBeenCalledWith(encodePosition(newGame({ chessColour: 'white' })));
  });

  it('loads a pasted code onto the practice board, and refuses a bad one with the reason', () => {
    const root = setup();
    click(action(root, 'load-position'));
    const box = dialog()!.querySelector('textarea[name="position-code"]') as HTMLTextAreaElement;
    box.value = 'nonsense';
    click(dialog()!.querySelector('[data-dialog="load-code"]'));
    expect(dialog()!.querySelector('.dialog-error')!.textContent).toMatch(/position code/i);
    expect(location.hash).toBe('');
    const code = encodePosition(position({ e1: 'K', c3: 'k' }, { sideToMove: 'checkers', chessMovesLeft: 1 }));
    box.value = `  ${code}\n`;
    click(dialog()!.querySelector('[data-dialog="load-code"]'));
    expect(location.hash).toBe(practiceLink(code));
    expect(dialog()).toBeNull();
  });

  it('saves the position on the board and loads it back from the list', () => {
    const root = setup();
    click(action(root, 'load-position'));
    (dialog()!.querySelector('input[name="position-name"]') as HTMLInputElement).value = 'Opening test';
    click(dialog()!.querySelector('[data-dialog="save-current"]'));
    expect(listPositions().map((p) => p.name)).toEqual(['Opening test']);
    expect((dialog()!.querySelector('input[name="position-name"]') as HTMLInputElement).value).toBe('');
    click(dialog()!.querySelector('[data-dialog="load-saved"]'));
    expect(location.hash).toBe(practiceLink(encodePosition(newGame({ chessColour: 'white' }))));
  });

  it('asks before replacing a game that has moves', async () => {
    const root = setup();
    click(sqEl(root, 'e2'));
    click(sqEl(root, 'e4'));
    await flush();
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    click(action(root, 'load-position'));
    (dialog()!.querySelector('textarea[name="position-code"]') as HTMLTextAreaElement).value = encodePosition(newGame({ chessColour: 'white' }));
    click(dialog()!.querySelector('[data-dialog="load-code"]'));
    expect(confirm).toHaveBeenCalled();
    expect(location.hash).toBe('');
  });

  it('undoes back to a loaded position and no further', async () => {
    const start = decodePosition(encodePosition(newGame({ chessColour: 'white' })));
    const root = setup({ ...start, turn: 5 });
    click(sqEl(root, 'e2'));
    click(sqEl(root, 'e4'));
    await flush();
    expect(root.querySelectorAll('.move-list li')).toHaveLength(1);
    click(action(root, 'undo'));
    await flush();
    expect(root.querySelectorAll('.move-list li')).toHaveLength(0);
    expect(action(root, 'undo')).toBeNull();
  });

  it('shows the result of a position that is already over', () => {
    const over = decodePosition(encodePosition(position({ e1: 'K' }, { sideToMove: 'checkers', chessMovesLeft: 1 })));
    const root = setup(over);
    expect(root.querySelector('.status')!.textContent).toMatch(/chess wins/i);
  });

  it('opens the editor and the online form with the position on the board', () => {
    const root = setup();
    const code = encodePosition(newGame({ chessColour: 'white' }));
    click(action(root, 'setup-position'));
    expect(location.hash).toBe(setupLink(code));
    click(action(root, 'continue-online'));
    expect(location.hash).toBe(lobbyLink(code));
  });
});

describe('lobby: online games from a position', () => {
  afterEach(() => {
    document.body.innerHTML = '';
    location.hash = '';
  });
  const code = encodePosition(position({ e1: 'K', c5: 'k' }, { sideToMove: 'checkers', chessMovesLeft: 1 }));
  const netWith = (games: GameDoc[]) => ({
    uid: 'me', name: 'Me',
    subscribeLobby: (cb: (g: GameDoc[]) => void) => { cb(games); return () => {}; },
    createGame: vi.fn(async () => 'new1'), joinGame: vi.fn(async () => {}), cancelGame: vi.fn(async () => {}), renameMe: vi.fn(),
  });

  it('keeps the standard start by default', async () => {
    const net = netWith([]);
    const root = document.createElement('div');
    document.body.appendChild(root);
    renderLobby(root, { configured: true, net });
    expect((root.querySelector('details.start-option') as HTMLDetailsElement).open).toBe(false);
    click(root.querySelector('[data-action="create"]'));
    await flush();
    expect(net.createGame).toHaveBeenCalledWith(expect.objectContaining({ startCode: undefined }));
  });

  it('creates the game from the position the lobby was opened with', async () => {
    const net = netWith([]);
    const root = document.createElement('div');
    document.body.appendChild(root);
    renderLobby(root, { configured: true, net, start: code });
    const option = root.querySelector('details.start-option') as HTMLDetailsElement;
    expect(option.open).toBe(true);
    expect(option.querySelector('.start-from')!.textContent).toMatch(/a position/i);
    click(root.querySelector('[data-action="create"]'));
    await flush();
    expect(net.createGame).toHaveBeenCalledWith(expect.objectContaining({ startCode: code }));
  });

  it('marks games that start from a position in the list', () => {
    const g: GameDoc = { id: 'c1', ...newGameDoc({ uid: 'ana', name: 'Ana', seat: 'chess', options: { chessColour: 'white' }, clock: null, nowMs: Date.now(), start: code }) };
    const root = document.createElement('div');
    document.body.appendChild(root);
    renderLobby(root, { configured: true, net: netWith([g]) });
    expect(root.querySelector('.games')!.textContent).toMatch(/custom start/i);
  });
});
