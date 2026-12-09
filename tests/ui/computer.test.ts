// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { handleThink } from '../../src/bot/worker';
import { newGame } from '../../src/engine/board';
import { legalMoves, movesEqual } from '../../src/engine/rules';
import type { GameState, Move } from '../../src/engine/types';
import { computerSource } from '../../src/ui/computer-source';
import { mountGame } from '../../src/ui/game-screen';
import type { GameView } from '../../src/ui/game-source';
import { renderLobby, type LobbyNet } from '../../src/ui/lobby-screen';
import { parseRoute } from '../../src/ui/router';

const flush = () => new Promise((r) => setTimeout(r, 0));
const click = (el: Element | null) => el!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
const sqEl = (root: Element, name: string) => root.querySelector(`rect.cell[data-sq="${name}"]`);

/** A bot that plays the first legal move, replying only when the test releases it. */
function heldBot() {
  const pending: (() => void)[] = [];
  const think = vi.fn((s: GameState) => new Promise<Move>((resolve) => {
    pending.push(() => resolve(legalMoves(s)[0]));
  }));
  const release = async () => {
    while (pending.length > 0) {
      (pending.shift() as () => void)();
      await flush();
      await flush();
    }
  };
  return { think, release };
}

const instantThink = async (s: GameState) => legalMoves(s)[0];

function watch(source: ReturnType<typeof computerSource>): { latest: () => GameView } {
  let v: GameView | null = null;
  source.subscribe((next) => {
    v = next;
  });
  return { latest: () => v as GameView };
}

afterEach(() => {
  document.body.innerHTML = '';
  location.hash = '';
});

describe('lobby: Play vs computer', () => {
  const net: LobbyNet = {
    uid: 'me', name: 'Me', subscribeLobby: () => () => {}, createGame: async () => 'x',
    joinGame: async () => {}, cancelGame: async () => {}, renameMe: () => {},
  };

  for (const deps of [{ configured: false as const }, { configured: true as const, net }]) {
    it(`offers the panel and starts the chosen game (Firebase ${deps.configured ? 'set up' : 'not set up'})`, () => {
      const root = document.createElement('div');
      document.body.appendChild(root);
      renderLobby(root, deps);
      const panel = root.querySelector('.vs-computer') as HTMLElement;
      expect(panel.textContent).toContain('Play vs computer');
      (panel.querySelector('select[name="bot"]') as HTMLSelectElement).value = 'mcts';
      (panel.querySelector('input[name="level"][value="hard"]') as HTMLInputElement).click();
      (panel.querySelector('input[name="vs-side"][value="checkers"]') as HTMLInputElement).click();
      click(panel.querySelector('[data-action="play-computer"]'));
      expect(location.hash).toBe('#/computer?bot=mcts&level=hard&side=checkers');
    });
  }
});

describe('route', () => {
  it('parses the computer route and falls back to Search, Medium, Chess for anything unknown', () => {
    expect(parseRoute('#/computer?bot=mcts&level=hard&side=checkers')).toEqual({ name: 'computer', bot: 'mcts', level: 'hard', side: 'checkers' });
    expect(parseRoute('#/computer')).toEqual({ name: 'computer', bot: 'search', level: 'medium', side: 'chess' });
    expect(parseRoute('#/computer?bot=x&level=y&side=z')).toEqual({ name: 'computer', bot: 'search', level: 'medium', side: 'chess' });
  });
});

describe('computerSource', () => {
  it('replies after the human finishes the turn — chess moves twice first', async () => {
    const think = vi.fn(instantThink);
    const source = computerSource({ bot: 'search', level: 'easy', human: 'chess', think, minThinkMs: 0 });
    const { latest } = watch(source);
    const s0 = latest().state;
    await source.submit(legalMoves(s0)[0], 0);
    expect(think).not.toHaveBeenCalled();
    await source.submit(legalMoves(latest().state)[0], 1);
    await flush();
    expect(think).toHaveBeenCalledTimes(1);
    expect(latest().moves.map((m) => m.side)).toEqual(['chess', 'chess', 'checkers']);
    expect(latest().state.sideToMove).toBe('chess');
    expect(latest().thinking).toBe(false);
  });

  it('plays first, both opening chess moves, when the human is checkers', async () => {
    const think = vi.fn(instantThink);
    const source = computerSource({ bot: 'mcts', level: 'easy', human: 'checkers', think, minThinkMs: 0 });
    const { latest } = watch(source);
    await flush();
    await flush();
    expect(think).toHaveBeenCalledTimes(2);
    expect(latest().moves.map((m) => m.side)).toEqual(['chess', 'chess']);
    expect(latest().state.sideToMove).toBe('checkers');
    expect(latest().players).toEqual({ chess: 'Computer (Monte Carlo, Easy)', checkers: 'You' });
  });

  it('only plays legal moves it is given and ignores a reply that arrives after resigning', async () => {
    const { think, release } = heldBot();
    const source = computerSource({ bot: 'search', level: 'easy', human: 'checkers', think, minThinkMs: 0 });
    const { latest } = watch(source);
    await flush();
    expect(latest().thinking).toBe(true);
    await source.resign('checkers');
    await release();
    expect(latest().moves).toHaveLength(0);
    expect(latest().result).toEqual({ winner: 'chess', reason: 'resign' });
    expect(latest().thinking).toBe(false);
  });

  it('undo takes back the human’s move and the computer’s reply', async () => {
    const source = computerSource({ bot: 'search', level: 'easy', human: 'checkers', think: instantThink, minThinkMs: 0 });
    const { latest } = watch(source);
    await flush();
    await flush();
    const before = latest().state;
    expect(latest().canUndo).toBe(false);
    await source.submit(legalMoves(before)[0], 2);
    await flush();
    expect(latest().moves).toHaveLength(4);
    expect(latest().canUndo).toBe(true);
    await source.undo();
    expect(latest().moves).toHaveLength(2);
    expect(latest().state).toEqual(before);
    expect(latest().canUndo).toBe(false);
  });

  it('says so when the computer cannot move', async () => {
    const think = vi.fn(async () => {
      throw new Error('worker crashed');
    });
    const source = computerSource({ bot: 'search', level: 'easy', human: 'checkers', think, minThinkMs: 0 });
    const { latest } = watch(source);
    await flush();
    await flush();
    expect(latest().thinking).toBe(false);
    expect(latest().notice).toContain('worker crashed');
  });
});

describe('game screen against the computer (review focus 5)', () => {
  it('locks input and shows "Computer is thinking…" until the reply, with Undo hidden meanwhile', async () => {
    const { think, release } = heldBot();
    const root = document.createElement('div');
    document.body.appendChild(root);
    mountGame(root, computerSource({ bot: 'search', level: 'medium', human: 'checkers', think, minThinkMs: 0 }));
    await flush();
    expect(root.querySelector('.status')!.textContent).toBe('Computer is thinking…');
    expect(root.querySelector('[data-action="undo"]')).toBeNull();
    expect(root.querySelector('[data-action="offer-draw"]')).toBeNull();
    click(sqEl(root, 'b6'));
    expect(root.querySelector('rect.cell.selected')).toBeNull();
    await release();
    expect(root.querySelector('.status')!.textContent).toBe('Your move');
    expect(root.textContent).toContain('Play vs computer');
    expect(root.querySelector('.player.bottom .who')!.textContent).not.toContain('(you)');
    click(sqEl(root, 'b6'));
    expect(root.querySelector('rect.cell.selected')).not.toBeNull();
  });
});

describe('worker', () => {
  it('answers a think request with a legal move for the named bot', () => {
    const state = newGame({ chessColour: 'white' });
    for (const spec of ['search:easy', 'mcts:easy']) {
      const reply = handleThink({ id: 7, state, spec, timeMs: 50, seed: 1 });
      expect(reply.id).toBe(7);
      expect(legalMoves(state).some((l) => movesEqual(l, reply.move as Move))).toBe(true);
    }
  });

  it('reports an unknown bot instead of throwing', () => {
    const reply = handleThink({ id: 1, state: newGame({ chessColour: 'white' }), spec: 'nope:easy', timeMs: 50, seed: 1 });
    expect(reply.move).toBeUndefined();
    expect(reply.error).toContain('nope:easy');
  });
});
