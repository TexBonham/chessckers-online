// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { newGame } from '../../src/engine/board';
import { decodePosition, encodePosition } from '../../src/engine/position-code';
import { lobbyLink, practiceLink } from '../../src/ui/router';
import { listPositions } from '../../src/ui/saved-positions';
import { mountSetup } from '../../src/ui/setup-screen';
import { position, stackAt } from '../engine/helpers';

const click = (el: Element | null) => el!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
const sqEl = (root: Element, name: string) => root.querySelector(`rect.cell[data-sq="${name}"]`);
const tool = (root: Element, piece: string) => click(root.querySelector(`[data-piece="${piece}"]`));
const action = (root: Element, name: string) => root.querySelector<HTMLButtonElement>(`[data-action="${name}"]`);
const code = (root: Element) => (root.querySelector('.setup-code') as HTMLInputElement).value;
const change = (el: Element | null) => el!.dispatchEvent(new Event('change', { bubbles: true }));

function mount(start: Parameters<typeof mountSetup>[1] = null) {
  const root = document.createElement('div');
  document.body.appendChild(root);
  mountSetup(root, start);
  return root;
}

describe('board editor', () => {
  afterEach(() => {
    document.body.innerHTML = '';
    location.hash = '';
    localStorage.clear();
  });

  it('starts from the opening and shows its code', () => {
    const root = mount();
    expect(code(root)).toBe(encodePosition(newGame({ chessColour: 'white' })));
  });

  it('places chess pieces, replacing whatever stood there', () => {
    const root = mount();
    click(action(root, 'clear'));
    tool(root, 'K');
    click(sqEl(root, 'e1'));
    tool(root, 'R');
    click(sqEl(root, 'a1'));
    tool(root, 'p!');
    click(sqEl(root, 'a1'));
    const s = decodePosition(code(root));
    expect([stackAt(s, 'e1'), stackAt(s, 'a1')]).toEqual(['K', 'P!']);
    expect(s.castling).toEqual({ kingSide: false, queenSide: false });
  });

  it('stacks checkers bottom first and erases from the top', () => {
    const root = mount();
    click(action(root, 'clear'));
    tool(root, 'K');
    click(sqEl(root, 'e1'));
    tool(root, 'rp');
    click(sqEl(root, 'c3'));
    tool(root, 'bk');
    click(sqEl(root, 'c3'));
    expect(code(root)).toContain('(rpbk)');
    tool(root, 'erase');
    click(sqEl(root, 'c3'));
    expect(stackAt(decodePosition(code(root)), 'c3')).toBe('p');
    click(sqEl(root, 'c3'));
    expect(stackAt(decodePosition(code(root)), 'c3')).toBe('');
  });

  it('blocks play while the position breaks a rule, and says why', () => {
    const root = mount();
    tool(root, 'K');
    click(sqEl(root, 'e8'));
    expect(root.querySelector('.setup-problems')!.textContent).toMatch(/one chess king/i);
    expect(action(root, 'play-practice')!.disabled).toBe(true);
    expect(action(root, 'save')!.disabled).toBe(true);
    tool(root, 'erase');
    click(sqEl(root, 'e8'));
    expect(root.querySelector('.setup-problems')!.textContent).toBe('');
    expect(action(root, 'play-practice')!.disabled).toBe(false);
  });

  it('changes whose turn it is, chess\'s opening turn and the corners visited', () => {
    const root = mount();
    const side = root.querySelector('input[name="side"][value="checkers"]') as HTMLInputElement;
    side.checked = true;
    change(side);
    let s = decodePosition(code(root));
    expect([s.sideToMove, s.chessMovesLeft]).toEqual(['checkers', 1]);
    expect((root.querySelector('input[name="two-moves"]') as HTMLInputElement).disabled).toBe(true);
    const a1 = root.querySelector('input[name="corner"][value="a1"]') as HTMLInputElement;
    a1.checked = true;
    change(a1);
    s = decodePosition(code(root));
    expect(s.corners).toEqual({ a1: true, h1: false, a8: false, h8: false });
  });

  it('plays the position on the practice board or against the computer, and saves it', () => {
    const root = mount();
    const c = code(root);
    click(action(root, 'play-practice'));
    expect(location.hash).toBe(practiceLink(c));
    click(action(root, 'play-computer'));
    expect(location.hash).toBe(lobbyLink(c));
    (root.querySelector('input[name="save-name"]') as HTMLInputElement).value = 'From the editor';
    click(action(root, 'save'));
    expect(listPositions()).toMatchObject([{ name: 'From the editor', code: c }]);
  });

  it('edits a position it was opened with', () => {
    const start = decodePosition(encodePosition(position({ e1: 'K', c3: 'k' }, { sideToMove: 'checkers', chessMovesLeft: 1, turn: 7 })));
    const root = mount(start);
    expect(code(root)).toBe(encodePosition(start));
    tool(root, 'erase');
    click(sqEl(root, 'c3'));
    expect(decodePosition(code(root)).turn).toBe(7);
  });
});
