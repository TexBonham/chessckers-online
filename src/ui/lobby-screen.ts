import type { RuleVariants, Side } from '../engine/types';
import { activeVariants, describeVariants, variantChoices } from '../engine/variants';
import type { ClockSpec, GameDoc } from '../net/game-logic';
import { lobbySections, seatsOf } from '../net/game-logic';
import type { BotKind, BotLevel } from './router';
import { computerLink } from './router';
import { openPositionDialog } from './position-dialog';
import { showToast } from './toast';

export interface LobbyNet {
  uid: string;
  name: string;
  subscribeLobby(cb: (games: GameDoc[]) => void, onError: (e: Error) => void): () => void;
  createGame(args: { seat: Side | 'both'; chessColour: 'white' | 'black'; clock: ClockSpec | null; startCode: string | undefined; variants: RuleVariants | undefined }): Promise<string>;
  joinGame(id: string, seat: Side): Promise<void>;
  cancelGame(id: string): Promise<void>;
  renameMe(): void;
}

/** `start`: a position code the lobby was opened with (Continue online, the editor); the forms offer it. */
export type LobbyDeps = ({ configured: false } | { configured: true; net: LobbyNet }) & { start?: string };

export const CLOCKS: Record<string, ClockSpec | null> = {
  none: null,
  '5+0': { initialMs: 5 * 60_000, incrementMs: 0 },
  '10+0': { initialMs: 10 * 60_000, incrementMs: 0 },
  '15+10': { initialMs: 15 * 60_000, incrementMs: 10_000 },
  '30+0': { initialMs: 30 * 60_000, incrementMs: 0 },
};

const CLOCK_LABEL: Record<string, string> = {
  none: 'No clock', '5+0': '5 minutes', '10+0': '10 minutes', '15+10': '15 minutes + 10 s a move', '30+0': '30 minutes',
};

const SIDE_LABEL: Record<Side, string> = { chess: 'Chess', checkers: 'Checkers' };

export function header(right = ''): string {
  return `<header class="topbar"><a class="wordmark" href="#/">Chessckers</a><span class="tagline">Chess v. checkers, online prototype</span>${right}</header>`;
}

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);
}

function clockText(g: GameDoc): string {
  const c = g.options.clock;
  if (!c) {
    return 'No clock';
  }
  const key = Object.keys(CLOCKS).find((k) => CLOCKS[k]?.initialMs === c.initialMs && CLOCKS[k]?.incrementMs === c.incrementMs);
  return key ? CLOCK_LABEL[key] : `${Math.round(c.initialMs / 60_000)} minutes`;
}

export function resultText(r: NonNullable<GameDoc['result']>): string {
  const w = r.winner ? SIDE_LABEL[r.winner] : '';
  switch (r.reason) {
    case 'checkmate': return 'Checkers wins by checkmate.';
    case 'four-corners': return 'Chess wins: the king visited all four corners.';
    case 'no-checkers-moves': return 'Chess wins: checkers has no legal move.';
    case 'stalemate': return 'Draw by stalemate.';
    case 'fifty-move': return 'Draw by the 50-move rule.';
    case 'repetition': return 'Draw by threefold repetition.';
    case 'resign': return `${w} wins by resignation.`;
    case 'agreement': return 'Draw by agreement.';
    case 'time': return `${w} wins on time.`;
  }
}

function row(g: GameDoc, uid: string, section: string): string {
  const name = (side: Side) => (g.seats[side] ? `${esc(g.seats[side]!.name)} (${SIDE_LABEL[side]})` : `open seat (${SIDE_LABEL[side]})`);
  const mine = seatsOf(g, uid);
  const buttons: string[] = [];
  const open = (label: string) => buttons.push(`<a class="btn" href="#/game/${g.id}">${label}</a>`);
  if (section === 'waiting') {
    if (mine.length > 0) {
      open('Open');
      if (g.createdBy === uid) {
        buttons.push(`<button class="btn quiet" data-action="cancel" data-game="${g.id}">Cancel</button>`);
      }
    } else {
      for (const side of ['chess', 'checkers'] as const) {
        if (!g.seats[side]) {
          buttons.push(`<button class="btn primary" data-action="join" data-game="${g.id}" data-seat="${side}">Join as ${SIDE_LABEL[side]}</button>`);
        }
      }
    }
  } else if (section === 'active') {
    open(mine.length > 0 ? 'Resume' : 'Watch');
  } else {
    open('View');
  }
  let meta = clockText(g);
  if (g.startCode !== undefined) {
    meta = `Custom start · ${meta}`;
  }
  const variants = describeVariants(g.options.variants);
  if (variants.length > 0) {
    meta = `Variants: ${variants.join(', ')} · ${meta}`;
  }
  if (section === 'active' || section === 'abandoned') {
    meta = `Move ${g.moveCount} · ${meta}`;
  }
  if (g.result) {
    meta = resultText(g.result);
  }
  return `<li class="game-row"><div><div class="who">${name('chess')} v. ${name('checkers')}</div><div class="meta">${meta}</div></div><div class="row-actions">${buttons.join('')}</div></li>`;
}

/** The rule variants under test, all off: off is the standard rules. */
function rulesFieldset(): string {
  const boxes = variantChoices().map(({ key, label }) => `<label><input type="checkbox" name="rule" value="${key}"> ${label}</label>`).join('');
  return `<fieldset class="rules"><legend>Rules</legend>${boxes}
    <p class="hint">Variants being tested. Leave them all off for the standard rules.</p></fieldset>`;
}

/** The variants ticked in a form, or undefined for the standard rules. */
function readVariants(form: Element): RuleVariants | undefined {
  const v: RuleVariants = {};
  for (const box of form.querySelectorAll<HTMLInputElement>('input[name="rule"]:checked')) {
    v[box.value as keyof RuleVariants] = true;
  }
  return activeVariants(v);
}

function computerPanel(): string {
  return `<section class="panel vs-computer">
    <h2>Play vs computer</h2>
    <label class="field">Opponent <select name="bot">
      <option value="search">Search bot</option>
      <option value="mcts">Monte Carlo bot</option>
      <option value="trained">Trained bot</option>
    </select></label>
    <p class="hint">The Search bot looks several moves ahead; the Monte Carlo bot plays out many quick games. The trained bot learned from its own games and is the strongest; its first move waits for a 2 MB download.</p>
    <fieldset><legend>Difficulty</legend>
      <label><input type="radio" name="level" value="easy"> Easy</label>
      <label><input type="radio" name="level" value="medium" checked> Medium</label>
      <label><input type="radio" name="level" value="hard"> Hard</label>
    </fieldset>
    <fieldset><legend>Play as</legend>
      <label><input type="radio" name="vs-side" value="chess" checked> Chess</label>
      <label><input type="radio" name="vs-side" value="checkers"> Checkers</label>
    </fieldset>
    ${rulesFieldset()}
    <p class="start-from"></p>
    <button class="btn primary big" data-action="play-computer">Start game</button>
  </section>`;
}

/** The "Start from" line of a form: the opening, or a chosen position with a way back to the opening. */
function startFromHtml(code: string | undefined): string {
  if (code === undefined) {
    return 'Start from: the opening. <button class="link" type="button" data-action="choose-start">Choose a position…</button>';
  }
  return 'Start from: a position. <button class="link" type="button" data-action="choose-start">Change…</button> '
    + '<button class="link" type="button" data-action="clear-start">Use the opening</button>';
}

/** Wires a form's "Start from" line; returns the chosen code (undefined = the opening). */
function wireStartFrom(line: HTMLElement, initial: string | undefined): () => string | undefined {
  let chosen = initial;
  const draw = () => {
    line.innerHTML = startFromHtml(chosen);
  };
  line.addEventListener('click', (e) => {
    const action = (e.target as HTMLElement).closest<HTMLElement>('[data-action]')?.dataset.action;
    if (action === 'choose-start') {
      openPositionDialog({ title: 'Start from a position', onLoad: (code) => {
        chosen = code;
        draw();
      } });
    } else if (action === 'clear-start') {
      chosen = undefined;
      draw();
    }
  });
  draw();
  return () => chosen;
}

function wireComputerPanel(root: HTMLElement, startCode: string | undefined): void {
  const panel = root.querySelector('.vs-computer') as HTMLElement;
  const chosen = wireStartFrom(panel.querySelector('.start-from') as HTMLElement, startCode);
  const start = panel.querySelector('[data-action="play-computer"]') as HTMLElement;
  start.addEventListener('click', () => {
    const bot = (panel.querySelector('select[name="bot"]') as HTMLSelectElement).value as BotKind;
    const level = (panel.querySelector('input[name="level"]:checked') as HTMLInputElement).value as BotLevel;
    const side = (panel.querySelector('input[name="vs-side"]:checked') as HTMLInputElement).value as Side;
    location.hash = computerLink(bot, level, side, chosen(), readVariants(panel));
  });
}

const SECTIONS: [keyof ReturnType<typeof lobbySections>, string][] = [
  ['waiting', 'Waiting for an opponent'],
  ['active', 'In progress'],
  ['finished', 'Finished'],
  ['abandoned', 'Abandoned (no move in 7 days)'],
];

export function renderLobby(root: HTMLElement, deps: LobbyDeps): () => void {
  if (!deps.configured) {
    root.innerHTML = `${header()}<main class="lobby"><section class="panel notice">
      <h2>Online play isn't set up yet</h2>
      <p>This site isn't connected to its Firebase database yet, so games can't be saved or shared. You can still try every rule on the practice board.</p>
      <a class="btn primary" href="#/practice">Open the practice board</a></section>${computerPanel()}</main>`;
    wireComputerPanel(root, deps.start);
    return () => {};
  }
  const { net } = deps;
  let startOpen = '';
  if (deps.start !== undefined) {
    startOpen = ' open';
  }
  root.innerHTML = `${header(`<span class="me">Playing as <b>${esc(net.name)}</b> <button class="link" data-action="rename">Change name</button></span>`)}
    <main class="lobby">
      <div class="lobby-start">
      <section class="panel new-game">
        <h2>New game</h2>
        <fieldset><legend>Play as</legend>
          <label><input type="radio" name="seat" value="chess" checked> Chess</label>
          <label><input type="radio" name="seat" value="checkers"> Checkers</label>
          <label><input type="radio" name="seat" value="both"> Both sides (solo test)</label>
        </fieldset>
        <fieldset><legend>Chess pieces</legend>
          <label><input type="radio" name="colour" value="white" checked> White</label>
          <label><input type="radio" name="colour" value="black"> Black</label>
        </fieldset>
        <label class="field">Clock <select name="clock">${Object.keys(CLOCKS).map((k) => `<option value="${k}">${CLOCK_LABEL[k]}</option>`).join('')}</select></label>
        ${rulesFieldset()}
        <details class="start-option"${startOpen}><summary>Start from a position</summary>
          <p class="start-from"></p>
          <p class="hint">Games normally start from the opening. A game from a position is marked "custom start" in the list, and its chess colour comes from the position.</p>
        </details>
        <button class="btn primary big" data-action="create">Create game</button>
        <p class="hint">Want to try the rules alone first? <a href="#/practice">Open the practice board</a>.</p>
      </section>
      ${computerPanel()}
      </div>
      <section class="panel games"><p class="empty">Loading games…</p></section>
    </main>`;

  wireComputerPanel(root, deps.start);
  const onlineStart = wireStartFrom(root.querySelector('.new-game .start-from') as HTMLElement, deps.start);
  const list = root.querySelector('.games') as HTMLElement;
  const stop = net.subscribeLobby((games) => {
    const sections = lobbySections(games, Date.now());
    const html = SECTIONS.filter(([key]) => sections[key].length > 0).map(([key, title]) =>
      `<div class="game-section" data-section="${key}"><h2>${title}</h2><ul>${sections[key].map((g) => row(g, net.uid, key)).join('')}</ul></div>`);
    list.innerHTML = html.length > 0 ? html.join('') : '<h2>Games</h2><p class="empty">No games yet. Create one and send the link to an opponent.</p>';
  }, (e) => {
    list.innerHTML = `<p class="empty">Couldn't load games: ${esc(e.message)}</p>`;
  });

  root.addEventListener('click', async (e) => {
    const btn = (e.target as Element).closest('[data-action]') as HTMLElement | null;
    if (!btn) {
      return;
    }
    const action = btn.dataset.action;
    try {
      if (action === 'rename') {
        net.renameMe();
      } else if (action === 'join') {
        await net.joinGame(btn.dataset.game as string, btn.dataset.seat as Side);
        location.hash = `#/game/${btn.dataset.game}`;
      } else if (action === 'cancel') {
        await net.cancelGame(btn.dataset.game as string);
      } else if (action === 'create') {
        const seat = (root.querySelector('input[name="seat"]:checked') as HTMLInputElement).value as Side | 'both';
        const chessColour = (root.querySelector('input[name="colour"]:checked') as HTMLInputElement).value as 'white' | 'black';
        const clock = CLOCKS[(root.querySelector('select[name="clock"]') as HTMLSelectElement).value] ?? null;
        btn.setAttribute('disabled', '');
        const variants = readVariants(root.querySelector('.new-game') as HTMLElement);
        const id = await net.createGame({ seat, chessColour, clock, startCode: onlineStart(), variants });
        location.hash = `#/game/${id}`;
      }
    } catch (err) {
      btn.removeAttribute('disabled');
      showToast((err as Error).message, 'alert');
    }
  });
  return stop;
}
