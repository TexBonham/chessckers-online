// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { applyMove, legalMoves } from '../../src/engine/rules';
import type { GameState, Move } from '../../src/engine/types';
import { OUTDATED_PAGE, computerSource, describeWorkerError } from '../../src/ui/computer-source';
import type { Ponderer } from '../../src/ui/computer-source';
import { mountGame } from '../../src/ui/game-screen';
import type { GameView } from '../../src/ui/game-source';
import { renderLobby, type LobbyNet } from '../../src/ui/lobby-screen';
import { computerLink, parseRoute } from '../../src/ui/router';
import { decodePosition, encodePosition } from '../../src/engine/position-code';
import { newGame as newGameForTest } from '../../src/engine/board';
import { position } from '../engine/helpers';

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
  it('starts from the variants it is given: one opening move for chess, then the computer replies (2026-12-22)', async () => {
    const think = vi.fn(instantThink);
    const source = computerSource({ bot: 'search', level: 'easy', human: 'chess', think, minThinkMs: 0, variants: { oneMoveOpening: true, pawnMiddleKings: true } });
    const { latest } = watch(source);
    expect(latest().state.options.variants).toEqual({ oneMoveOpening: true, pawnMiddleKings: true });
    await source.submit(legalMoves(latest().state)[0], 0);
    await flush();
    expect(think).toHaveBeenCalledTimes(1);
    expect(latest().moves.map((m) => m.side)).toEqual(['chess', 'checkers']);
  });

  it('plays a start position under the variants it is given (2026-12-22)', () => {
    const start = decodePosition(encodePosition(newGameForTest({ chessColour: 'white' })));
    const source = computerSource({ bot: 'search', level: 'easy', human: 'chess', think: instantThink, minThinkMs: 0, start, variants: { singlePromotion: true } });
    expect(watch(source).latest().state.options).toEqual({ chessColour: 'white', variants: { singlePromotion: true } });
  });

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

describe('Hard thinks on the player\'s time (2026-12-15)', () => {
  function fakePonder() {
    const calls: { kind: 'start' | 'stop'; state?: GameState }[] = [];
    const ponder: Ponderer = {
      start: (s) => {
        calls.push({ kind: 'start', state: s });
      },
      stop: () => {
        calls.push({ kind: 'stop' });
      },
    };
    return { calls, ponder };
  }

  function setVisibility(v: 'hidden' | 'visible') {
    Object.defineProperty(document, 'visibilityState', { value: v, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  }

  afterEach(() => {
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
  });

  it('ponders on the player\'s turn and stops before replying', async () => {
    const { calls, ponder } = fakePonder();
    const source = computerSource({ bot: 'search', level: 'hard', human: 'checkers', think: instantThink, minThinkMs: 0, ponder });
    const { latest } = watch(source);
    await flush();
    await flush();
    expect(calls[calls.length - 1]).toEqual({ kind: 'start', state: latest().state });
    expect(latest().state.sideToMove).toBe('checkers');
    const mark = calls.length;
    await source.submit(legalMoves(latest().state)[0], 2);
    await flush();
    const after = calls.slice(mark);
    expect(after[0].kind).toBe('stop');
    expect(after[after.length - 1]).toEqual({ kind: 'start', state: latest().state });
    expect(latest().state.sideToMove).toBe('checkers');
  });

  it('ponders again after the player\'s first opening chess move', async () => {
    const { calls, ponder } = fakePonder();
    const source = computerSource({ bot: 'mcts', level: 'hard', human: 'chess', think: instantThink, minThinkMs: 0, ponder });
    const { latest } = watch(source);
    await flush();
    expect(calls[calls.length - 1]).toEqual({ kind: 'start', state: latest().state });
    await source.submit(legalMoves(latest().state)[0], 0);
    await flush();
    const last = calls[calls.length - 1];
    expect(last.kind).toBe('start');
    expect(last.state?.sideToMove).toBe('chess');
    expect(last.state?.chessMovesLeft).toBe(1);
  });

  it('never ponders below Hard', async () => {
    const { calls, ponder } = fakePonder();
    const source = computerSource({ bot: 'search', level: 'medium', human: 'checkers', think: instantThink, minThinkMs: 0, ponder });
    const { latest } = watch(source);
    await flush();
    await flush();
    await source.submit(legalMoves(latest().state)[0], 2);
    await flush();
    expect(calls).toHaveLength(0);
  });

  it('pauses while the page is hidden and resumes when it shows', async () => {
    const { calls, ponder } = fakePonder();
    const source = computerSource({ bot: 'search', level: 'hard', human: 'checkers', think: instantThink, minThinkMs: 0, ponder });
    const { latest } = watch(source);
    await flush();
    await flush();
    setVisibility('hidden');
    expect(calls[calls.length - 1].kind).toBe('stop');
    setVisibility('visible');
    expect(calls[calls.length - 1]).toEqual({ kind: 'start', state: latest().state });
  });

  it('starts no ponder while the computer is still thinking, even when the page shows again', async () => {
    const { calls, ponder } = fakePonder();
    const { think, release } = heldBot();
    const source = computerSource({ bot: 'search', level: 'hard', human: 'checkers', think, minThinkMs: 0, ponder });
    const { latest } = watch(source);
    await flush();
    expect(latest().thinking).toBe(true);
    setVisibility('hidden');
    setVisibility('visible');
    expect(calls.some((c) => c.kind === 'start')).toBe(false);
    await release();
    expect(calls[calls.length - 1]).toEqual({ kind: 'start', state: latest().state });
  });

  it('stops on resign and on leaving', async () => {
    const { calls, ponder } = fakePonder();
    const source = computerSource({ bot: 'search', level: 'hard', human: 'checkers', think: instantThink, minThinkMs: 0, ponder });
    const leave = source.subscribe(() => {});
    await flush();
    await flush();
    await source.resign('checkers');
    expect(calls[calls.length - 1].kind).toBe('stop');
    calls.length = 0;
    leave();
    expect(calls).toEqual([{ kind: 'stop' }]);
    setVisibility('hidden');
    setVisibility('visible');
    expect(calls).toEqual([{ kind: 'stop' }]);
  });

  it('undo ponders the position taken back to', async () => {
    const { calls, ponder } = fakePonder();
    const source = computerSource({ bot: 'search', level: 'hard', human: 'checkers', think: instantThink, minThinkMs: 0, ponder });
    const { latest } = watch(source);
    await flush();
    await flush();
    const before = latest().state;
    await source.submit(legalMoves(before)[0], 2);
    await flush();
    await source.undo();
    expect(calls[calls.length - 1]).toEqual({ kind: 'start', state: before });
  });

  it('a move that ends the game stops pondering and starts no more', async () => {
    const { calls, ponder } = fakePonder();
    const mate = position({ h1: 'K', f3: 'p', f2: 'p', g3: 'k', h3: 'p' }, { sideToMove: 'checkers', chessMovesLeft: 1 });
    const source = computerSource({ bot: 'search', level: 'hard', human: 'checkers', think: instantThink, minThinkMs: 0, ponder, start: mate });
    const { latest } = watch(source);
    await flush();
    expect(calls[calls.length - 1].kind).toBe('start');
    const mark = calls.length;
    const mating = legalMoves(mate).find((m) => applyMove(mate, m).result?.reason === 'checkmate') as Move;
    await source.submit(mating, 0);
    await flush();
    expect(latest().result?.reason).toBe('checkmate');
    expect(calls.slice(mark).map((c) => c.kind)).toEqual(['stop']);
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

describe('computer games from a position', () => {
  const code = encodePosition(position({ e1: 'K', d2: 'P', c5: 'k', h8: 'p' }, { sideToMove: 'checkers', chessMovesLeft: 1, turn: 9 }));
  const start = decodePosition(code);
  const net: LobbyNet = {
    uid: 'me', name: 'Me', subscribeLobby: () => () => {}, createGame: async () => 'x',
    joinGame: async () => {}, cancelGame: async () => {}, renameMe: () => {},
  };

  it('starts from the position, and the computer moves first when it is its turn', async () => {
    const think = vi.fn(instantThink);
    const source = computerSource({ bot: 'search', level: 'easy', human: 'chess', think, minThinkMs: 0, start });
    const { latest } = watch(source);
    await flush();
    expect(think).toHaveBeenCalledTimes(1);
    expect(think.mock.calls[0][0]).toEqual(start);
    expect(latest().moves).toHaveLength(1);
    expect(latest().moves[0].side).toBe('checkers');
  });

  it('takes back to the position and no further', async () => {
    const source = computerSource({ bot: 'search', level: 'easy', human: 'checkers', think: instantThink, minThinkMs: 0, start });
    const { latest } = watch(source);
    await source.submit(legalMoves(start)[0], 0);
    await flush();
    await source.undo();
    await flush();
    expect(latest().state).toEqual(start);
    expect(latest().canUndo).toBe(false);
  });

  it('starts the chosen game from a position the lobby was opened with', () => {
    const root = document.createElement('div');
    document.body.appendChild(root);
    renderLobby(root, { configured: true, net, start: code });
    const panel = root.querySelector('.vs-computer') as HTMLElement;
    expect(panel.querySelector('.start-from')!.textContent).toMatch(/a position/i);
    click(panel.querySelector('[data-action="play-computer"]'));
    expect(location.hash).toBe(computerLink('search', 'medium', 'chess', code));
  });

  it('starts from a position chosen in the panel, or from the opening again', () => {
    const root = document.createElement('div');
    document.body.appendChild(root);
    renderLobby(root, { configured: false });
    const panel = root.querySelector('.vs-computer') as HTMLElement;
    expect(panel.querySelector('.start-from')!.textContent).toMatch(/the opening/i);
    click(panel.querySelector('[data-action="choose-start"]'));
    (document.querySelector('.position-dialog textarea') as HTMLTextAreaElement).value = code;
    click(document.querySelector('[data-dialog="load-code"]'));
    click(panel.querySelector('[data-action="play-computer"]'));
    expect(location.hash).toBe(computerLink('search', 'medium', 'chess', code));
    click(panel.querySelector('[data-action="clear-start"]'));
    click(panel.querySelector('[data-action="play-computer"]'));
    expect(location.hash).toBe(computerLink('search', 'medium', 'chess'));
  });
});

describe('worker errors (2026-12-17)', () => {
  it('explains a worker that could not load: the page is older than the site', () => {
    expect(describeWorkerError(new Event('error'))).toBe(OUTDATED_PAGE);
    expect(OUTDATED_PAGE).toBe('The game was updated after this page was opened. Reload the page to play the computer; copy the position first to keep this game.');
  });

  it('passes on the message of an error inside the worker', () => {
    expect(describeWorkerError(new ErrorEvent('error', { message: 'boom' }))).toBe('boom');
  });

  it('gives a plain reason when an error inside the worker has no message', () => {
    expect(describeWorkerError(new ErrorEvent('error'))).toBe('The computer stopped unexpectedly.');
  });
});

describe('the trained bot (2026-12-29)', () => {
  it('is offered as an opponent, and the lobby starts it from a link', () => {
    const root = document.createElement('div');
    document.body.appendChild(root);
    renderLobby(root, { configured: false });
    const panel = root.querySelector('.vs-computer') as HTMLElement;
    const select = panel.querySelector('select[name="bot"]') as HTMLSelectElement;
    expect([...select.options].map((o) => [o.value, o.textContent])).toContainEqual(['trained', 'Trained bot']);
    expect(panel.textContent).toContain('The trained bot');
    select.value = 'trained';
    (panel.querySelector('input[name="level"][value="easy"]') as HTMLInputElement).click();
    click(panel.querySelector('[data-action="play-computer"]'));
    expect(location.hash).toBe('#/computer?bot=trained&level=easy&side=chess');
  });

  it('reads and writes the trained bot in the link', () => {
    expect(computerLink('trained', 'hard', 'checkers')).toBe('#/computer?bot=trained&level=hard&side=checkers');
    expect(parseRoute('#/computer?bot=trained&level=hard&side=checkers')).toEqual({ name: 'computer', bot: 'trained', level: 'hard', side: 'checkers' });
  });

  it('says it is loading until its first move, then thinks as usual, and is named on the board', async () => {
    const { think, release } = heldBot();
    const root = document.createElement('div');
    document.body.appendChild(root);
    mountGame(root, computerSource({ bot: 'trained', level: 'hard', human: 'checkers', think, minThinkMs: 0 }));
    await flush();
    expect(root.querySelector('.status')!.textContent).toBe('Loading the trained bot… the first move takes a little longer.');
    expect(root.textContent).toContain('Computer (Trained bot, Hard)');
    await release();
    expect(root.querySelector('.status')!.textContent).toBe('Your move');
    const s = computerSource({ bot: 'trained', level: 'hard', human: 'chess', think: instantThink, minThinkMs: 0 });
    expect(watch(s).latest().thinkingNote).toBeUndefined();
  });

  it('shows the plain thinking message once the bot has moved', async () => {
    const { think, release } = heldBot();
    const source = computerSource({ bot: 'trained', level: 'medium', human: 'checkers', think, minThinkMs: 0 });
    const { latest } = watch(source);
    await flush();
    expect(latest().thinkingNote).toBe('Loading the trained bot… the first move takes a little longer.');
    await release();
    const s = latest().state;
    const submitted = source.submit(legalMoves(s)[0], 0);
    await flush();
    expect(latest().thinking).toBe(true);
    expect(latest().thinkingNote).toBeUndefined();
    await release();
    await submitted;
  });

  it('shows a failed load as the computer failing to move', async () => {
    const think = async () => { throw new Error("Couldn't download the trained bot (HTTP 404). The game may have been updated: reload the page."); };
    const source = computerSource({ bot: 'trained', level: 'easy', human: 'checkers', think, minThinkMs: 0 });
    const { latest } = watch(source);
    await flush();
    await flush();
    expect(latest().notice).toBe("The computer couldn't move: Couldn't download the trained bot (HTTP 404). The game may have been updated: reload the page.");
    expect(latest().thinking).toBe(false);
  });

  it('never ponders, even on Hard', async () => {
    const calls: string[] = [];
    const ponder: Ponderer = { start: () => { calls.push('start'); }, stop: () => { calls.push('stop'); } };
    const source = computerSource({ bot: 'trained', level: 'hard', human: 'chess', think: instantThink, minThinkMs: 0, ponder });
    const { latest } = watch(source);
    await source.submit(legalMoves(latest().state)[0], 0);
    await flush();
    await flush();
    expect(calls.filter((c) => c === 'start')).toEqual([]);
  });
});
