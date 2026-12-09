// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { newGameDoc, type GameDoc } from '../../src/net/game-logic';
import { mountGame } from '../../src/ui/game-screen';
import { practiceSource } from '../../src/ui/game-source';
import { renderLobby, type LobbyNet } from '../../src/ui/lobby-screen';
import { position } from '../engine/helpers';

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
