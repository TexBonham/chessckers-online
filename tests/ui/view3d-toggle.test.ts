// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GameState } from '../../src/engine/types';
import type { BoardOptions } from '../../src/ui/board-view';
import type { Pos } from '../../src/ui/input';

interface FakeBoard {
  host: HTMLElement;
  renders: { s: GameState; o: BoardOptions }[];
  pick: ((p: Pos) => void) | null;
  disposed: boolean;
}

const fake = vi.hoisted(() => ({ webgl: true, boards: [] as FakeBoard[] }));

vi.mock('../../src/ui/view3d/index', () => ({
  canUseWebGL: () => fake.webgl,
  loadBoard3d: async () => ({
    createBoard3d: (host: HTMLElement) => {
      const board: FakeBoard = { host, renders: [], pick: null, disposed: false };
      fake.boards.push(board);
      return {
        render: (s: GameState, o: BoardOptions) => {
          board.renders.push({ s, o });
        },
        onPick: (cb: (p: Pos) => void) => {
          board.pick = cb;
        },
        dispose: () => {
          board.disposed = true;
        },
      };
    },
  }),
}));

import { at } from '../engine/helpers';
import { mountGame } from '../../src/ui/game-screen';
import { practiceSource } from '../../src/ui/game-source';

const flush = async () => {
  for (let i = 0; i < 5; i++) {
    await new Promise((r) => setTimeout(r, 0));
  }
};
const click = (el: Element | null) => el!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
const toggle = (root: Element) => root.querySelector('[data-action="view3d"]') as HTMLButtonElement;
const svgShown = (root: Element) => (root.querySelector('svg.board') as SVGElement).style.display !== 'none';
const pos = (name: string) => ({ f: at(name) % 10, r: Math.floor(at(name) / 10) });

function mount(): { root: HTMLElement; unmount: () => void } {
  const root = document.createElement('div');
  document.body.appendChild(root);
  const unmount = mountGame(root, practiceSource());
  return { root, unmount };
}

beforeEach(() => {
  fake.webgl = true;
  fake.boards.length = 0;
  localStorage.removeItem('chesskers.view3d');
});

afterEach(() => {
  document.body.innerHTML = '';
});

describe('3D toggle', () => {
  it('is off by default and shows the flat board', async () => {
    const { root } = mount();
    await flush();
    expect(toggle(root).textContent).toBe('3D: off');
    expect(svgShown(root)).toBe(true);
    expect(fake.boards).toHaveLength(0);
  });

  it('switches to the 3D view, which draws the current position', async () => {
    const { root } = mount();
    click(toggle(root));
    await flush();
    expect(fake.boards).toHaveLength(1);
    expect(svgShown(root)).toBe(false);
    expect((root.querySelector('.board3d') as HTMLElement).hidden).toBe(false);
    expect(toggle(root).textContent).toBe('3D: on');
    const last = fake.boards[0].renders[fake.boards[0].renders.length - 1];
    expect(last.s.sideToMove).toBe('chess');
    expect(last.o.orientation).toBe('chess');
  });

  it('plays moves picked in 3D through the same controller', async () => {
    const { root } = mount();
    click(toggle(root));
    await flush();
    const board = fake.boards[0];
    board.pick!(pos('e2'));
    board.pick!(pos('e4'));
    await flush();
    expect(root.querySelectorAll('.move-list li')).toHaveLength(1);
  });

  it('keeps a selection made on the flat board when switching to 3D', async () => {
    const { root } = mount();
    click(root.querySelector('rect.cell[data-sq="e2"]'));
    click(toggle(root));
    await flush();
    const renders = fake.boards[0].renders;
    expect(renders[renders.length - 1].o.selected).toBe(at('e2'));
  });

  it('switching off releases the 3D view and shows the flat board again', async () => {
    const { root } = mount();
    click(toggle(root));
    await flush();
    click(toggle(root));
    await flush();
    expect(fake.boards[0].disposed).toBe(true);
    expect(svgShown(root)).toBe(true);
    expect((root.querySelector('.board3d') as HTMLElement).hidden).toBe(true);
  });

  it('is remembered for the next game', async () => {
    const first = mount();
    click(toggle(first.root));
    await flush();
    first.unmount();
    const second = mount();
    await flush();
    expect(toggle(second.root).textContent).toBe('3D: on');
    expect(fake.boards).toHaveLength(2);
    expect(svgShown(second.root)).toBe(false);
  });

  it('explains when the browser cannot draw 3D and keeps the flat board (review focus 4)', async () => {
    fake.webgl = false;
    localStorage.setItem('chesskers.view3d', 'on');
    const { root } = mount();
    await flush();
    expect(toggle(root).disabled).toBe(true);
    expect(toggle(root).textContent).toBe('3D: needs WebGL');
    click(toggle(root));
    await flush();
    expect(fake.boards).toHaveLength(0);
    expect(svgShown(root)).toBe(true);
  });

  it('releases the 3D view when the game screen closes', async () => {
    const { root, unmount } = mount();
    click(toggle(root));
    await flush();
    unmount();
    expect(fake.boards[0].disposed).toBe(true);
  });
});
