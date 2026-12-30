import { inGrid, sq } from '../engine/board';
import { chessPseudoMoves } from '../engine/chess';
import { checkersCaptureTargets } from '../engine/checkers';
import { encodePosition } from '../engine/position-code';
import { describeVariants } from '../engine/variants';
import { status as engineStatus } from '../engine/rules';
import type { GameState, PromotionChoice, Side, Sq, Move } from '../engine/types';
import { StaleMoveError, TimeExpiredError } from '../net/game-logic';
import { moveSlide, positionFromEvent, renderBoard } from './board-view';
import { SLIDE_MS, prefersReducedMotion, slideFor, type Slide } from './slide';
import { canUseWebGL, loadBoard3d } from './view3d/index';
import type { Board3d } from './view3d/scene';
import type { GameSource, GameView } from './game-source';
import { createController, type Pos } from './input';
import { header, resultText } from './lobby-screen';
import { openPositionDialog } from './position-dialog';
import { gameLink, lobbyLink, practiceLink, setupLink } from './router';
import { showToast } from './toast';

const LABEL: Record<Side, string> = { chess: 'Chess', checkers: 'Checkers' };
const other = (s: Side): Side => (s === 'chess' ? 'checkers' : 'chess');

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);
}

function formatClock(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

/** Squares of the viewer's own pieces that the opponent could capture next turn (shown as hints). */
function threatenedSquares(state: GameState, viewer: Side | null): Sq[] {
  if (viewer === null || state.result) {
    return [];
  }
  if (viewer === 'chess') {
    return [...checkersCaptureTargets(state.board)];
  }
  const asChess: GameState = { ...state, sideToMove: 'chess' };
  return [...new Set(chessPseudoMoves(asChess).map((m) => m.to).filter((t) => state.board[t]?.side === 'checkers'))];
}

const HINTS_KEY = 'chesskers.hints';
const VIEW3D_KEY = 'chesskers.view3d';

/** Hints and 3D start off; a player's choice is remembered for their next game. Storage can be unavailable. */
function readFlag(key: string): boolean {
  try {
    return localStorage.getItem(key) === 'on';
  } catch {
    return false;
  }
}

function saveFlag(key: string, on: boolean): void {
  try {
    let value = 'off';
    if (on) {
      value = 'on';
    }
    localStorage.setItem(key, value);
  } catch {
    // Not remembered this time; the switch still works for this game.
  }
}

export function mountGame(root: HTMLElement, source: GameSource): () => void {
  const practice = source.mode === 'practice';
  let screenLabel = '';
  if (practice) {
    screenLabel = 'Practice board';
  } else if (source.mode === 'computer') {
    screenLabel = 'Play vs computer';
  }
  root.innerHTML = `${header(`<span class="me">${screenLabel}</span>`)}
    <main class="game">
      <div class="board-wrap">
        <div class="player top"></div>
        <div class="board-row">
          <div class="count-picker" aria-live="polite"></div>
          <svg class="board" role="grid" aria-label="Chessckers board"></svg>
          <div class="board3d" hidden></div>
        </div>
        <div class="player bottom"></div>
        <div class="action-bar" aria-live="polite"></div>
      </div>
      <aside class="panel side">
        <p class="status" aria-live="polite"></p>
        <p class="rules" hidden></p>
        <div class="banner"></div>
        <div class="corners"></div>
        <h3>Moves</h3>
        <ol class="move-list"></ol>
        <div class="controls"></div>
      </aside>
    </main>`;

  const svg = root.querySelector('svg.board') as SVGSVGElement;
  const q = (sel: string) => root.querySelector(sel) as HTMLElement;
  let view: GameView | null = null;
  let hints = readFlag(HINTS_KEY);
  const webgl = canUseWebGL();
  let view3d = webgl && readFlag(VIEW3D_KEY);
  let board3d: Board3d | null = null;
  let loading3d = false;
  let unmounted = false;
  let flipped = false;
  let busy = false;
  let flipChoice: number[] = [];
  let lastNoticeKey = '';
  let timeoutClaimed = false;

  const inputSides = (): Side[] => {
    if (busy || !view || view.thinking || (source.mode === 'computer' && view.result)) {
      return [];
    }
    return view.mySides;
  };
  const controller = createController(() => (view as GameView).state, inputSides);

  const orientation = (): Side => {
    const v = view as GameView;
    let base: Side = 'chess';
    if (v.mySides.length === 1) {
      base = v.mySides[0];
    } else if (v.mySides.length === 2) {
      base = v.state.sideToMove;
    }
    return flipped ? other(base) : base;
  };

  const viewerSide = (): Side | null => {
    const v = view as GameView;
    if (v.mySides.length === 1) {
      return v.mySides[0];
    }
    return v.mySides.length === 2 ? v.state.sideToMove : null;
  };

  const clockText = (side: Side): string => {
    const c = view?.clock;
    if (!c) {
      return '';
    }
    let ms = c.remaining[side];
    if (c.runningSide === side) {
      ms -= Date.now() - c.sinceMs;
    }
    return `<span class="clock${c.runningSide === side ? ' running' : ''}" data-clock="${side}">${formatClock(ms)}</span>`;
  };

  const playerLine = (side: Side): string => {
    const v = view as GameView;
    const name = v.players[side];
    let you = '';
    if (source.mode === 'online' && v.mySides.includes(side) && v.mySides.length === 1) {
      you = ' (you)';
    }
    const turn = v.state.sideToMove === side && !v.result && v.status === 'active' ? ' to-move' : '';
    return `<span class="who${turn}"><span class="side-dot ${side}"></span>${name ? esc(name) : 'Open seat'}${you} <small>${LABEL[side]}</small></span>${clockText(side)}`;
  };

  const statusText = (): string => {
    const v = view as GameView;
    if (v.result) {
      return resultText(v.result);
    }
    if (v.status === 'waiting') {
      return 'Waiting for an opponent to join.';
    }
    if (v.thinking) {
      return v.thinkingNote ?? 'Computer is thinking…';
    }
    const st = engineStatus(v.state);
    const side = v.state.sideToMove;
    let text = v.mySides.length === 1 && v.mySides[0] === side ? 'Your move' : `${LABEL[side]} to move`;
    if (side === 'chess' && v.state.chessMovesLeft === 2) {
      text += ' (2 moves this turn)';
    }
    if (st.inCheck) {
      text += '. Check!';
    } else if (st.mustCapture) {
      text += '. Checkers must capture.';
    }
    return text;
  };

  const renderActionBar = () => {
    const bar = q('.action-bar');
    const sel = controller.selection();
    const t = controller.targets();
    const parts: string[] = [];
    const picker = q('.count-picker');
    picker.innerHTML = '';
    if (sel.phase === 'piece' && t.countChoices.length > 1) {
      const chips = t.countChoices.map((n) => {
        let cls = 'chip';
        if (sel.count === n) {
          cls += ' on';
        }
        return `<button class="${cls}" data-count="${n}" aria-pressed="${sel.count === n}">${n}</button>`;
      });
      picker.innerHTML = `<span class="count-label">Pieces to move</span>${chips.join('')}`;
    }
    if (sel.phase === 'chain') {
      parts.push(t.canEndChain
        ? '<button class="btn primary" data-action="end-chain">End turn</button><span>or keep jumping.</span>'
        : '<span>This capture must continue.</span>');
    }
    if (sel.phase === 'flips') {
      const cell = (view as GameView).state.board[sel.move.from];
      const group = cell?.side === 'checkers' ? cell.stack.slice(cell.stack.length - sel.move.count) : [];
      parts.push(`<span>Choose ${sel.move.dist} king${sel.move.dist > 1 ? 's' : ''} to turn into pawns:</span>`);
      parts.push(sel.kingIndices.map((i) => {
        const where = i === group.length - 1 ? 'top' : i === 0 ? 'bottom' : `${i + 1} from bottom`;
        return `<button class="chip${flipChoice.includes(i) ? ' on' : ''}" data-flip="${i}">King (${where})</button>`;
      }).join(''));
      parts.push(`<button class="btn primary" data-action="confirm-flips"${flipChoice.length === sel.move.dist ? '' : ' disabled'}>Move</button>`);
    }
    if (sel.phase === 'promotion') {
      const names: [PromotionChoice, string][] = [['Q', 'Queen'], ['R', 'Rook'], ['B', 'Bishop'], ['N', 'Knight'], ['P', 'Reversed pawn']];
      parts.push(`<span>Promote to:</span>${names.map(([p, n]) => `<button class="chip" data-promote="${p}">${n}</button>`).join('')}`);
    }
    if (sel.phase !== 'idle') {
      parts.push('<button class="btn quiet" data-action="cancel-selection">Cancel</button>');
    }
    bar.innerHTML = parts.join(' ');
  };

  const renderBanner = () => {
    const v = view as GameView;
    const parts: string[] = [];
    if (v.notice) {
      parts.push(`<p class="warn">${esc(v.notice)}</p>`);
    }
    if (!v.integrityOk) {
      parts.push('<p class="warn">This game\'s saved position doesn\'t match its move log, so it may have been edited outside the game.</p>');
    }
    if (v.status === 'waiting') {
      if (v.mySides.length > 0) {
        parts.push(`<p>Send this link to your opponent:</p><div class="share"><input readonly value="${esc(gameLink(v.gameId as string))}"><button class="btn" data-action="copy-link">Copy link</button></div>`);
      } else {
        for (const side of ['chess', 'checkers'] as const) {
          if (!v.players[side]) {
            parts.push(`<button class="btn primary" data-action="join-seat" data-seat="${side}">Join as ${LABEL[side]}</button>`);
          }
        }
      }
    }
    if (v.status === 'active' && v.mySides.length === 0 && !practice) {
      parts.push('<p class="muted">You\'re watching this game.</p>');
    }
    if (v.drawOffer && v.status === 'active' && v.mySides.length === 1) {
      if (v.mySides[0] === v.drawOffer) {
        parts.push('<p>You offered a draw.</p>');
      } else {
        parts.push(`<p>${esc(v.players[v.drawOffer] ?? LABEL[v.drawOffer])} offers a draw.</p><button class="btn primary" data-action="accept-draw">Accept draw</button> <button class="btn" data-action="decline-draw">Decline</button>`);
      }
    }
    q('.banner').innerHTML = parts.join('');
  };

  const renderControls = () => {
    const v = view as GameView;
    const active = v.status === 'active' && !v.result;
    const b: string[] = [];
    if (source.mode === 'online' && active && v.mySides.length === 1 && !v.drawOffer) {
      b.push('<button class="btn" data-action="offer-draw">Offer draw</button>');
    }
    if (!practice && active && v.mySides.length > 0) {
      b.push('<button class="btn" data-action="resign">Resign</button>');
    }
    if ((v.mySides.length === 2 && (v.moves.length > 0 || v.result)) || v.canUndo === true) {
      b.push('<button class="btn" data-action="undo">Undo</button>');
    }
    b.push('<button class="btn quiet" data-action="flip">Flip board</button>');
    b.push(`<button class="btn quiet" data-action="hints" aria-pressed="${hints}">Hints: ${hints ? 'on' : 'off'}</button>`);
    if (webgl) {
      let label = '3D: off';
      if (view3d) {
        label = '3D: on';
      }
      b.push(`<button class="btn quiet" data-action="view3d" aria-pressed="${view3d}">${label}</button>`);
    } else {
      b.push('<button class="btn quiet" data-action="view3d" disabled title="This browser cannot draw 3D (no WebGL)">3D: needs WebGL</button>');
    }
    b.push('<button class="btn quiet" data-action="copy-position">Copy position</button>');
    if (practice) {
      b.push('<button class="btn quiet" data-action="load-position">Load position</button>');
      b.push('<button class="btn quiet" data-action="setup-position">Set up position</button>');
    }
    if (source.mode !== 'online') {
      b.push('<button class="btn quiet" data-action="continue-online">Continue online</button>');
    }
    q('.controls').innerHTML = b.join(' ');
  };

  /** Goes to another screen; going to the address already shown reloads it. */
  const goTo = (hash: string) => {
    if (location.hash === hash) {
      window.dispatchEvent(new HashChangeEvent('hashchange'));
      return;
    }
    location.hash = hash;
  };

  let activeSlide: { slide: Slide; startedAt: number } | null = null;
  let lastSelected: Sq | null = null;

  const drawBoard = (v: GameView, selected: Sq | null, o: Side) => {
    lastSelected = selected;
    let slide: { slide: Slide; progress: number } | null = null;
    if (activeSlide !== null) {
      const progress = (performance.now() - activeSlide.startedAt) / SLIDE_MS;
      if (progress >= 1) {
        activeSlide = null;
      } else {
        slide = { slide: activeSlide.slide, progress: Math.max(0, progress) };
      }
    }
    let lastMove: Move | null = null;
    if (v.moves.length > 0) {
      lastMove = v.moves[v.moves.length - 1];
    }
    let threatened: Sq[] = [];
    if (hints) {
      threatened = threatenedSquares(v.state, viewerSide());
    }
    const options = { orientation: o, targets: controller.targets(), selected, lastMove, threatened, showHints: hints, slide };
    if (view3d && board3d !== null) {
      board3d.render(v.state, options);
      return;
    }
    renderBoard(svg, v.state, options);
  };

  const nextFrame = (cb: () => void) => {
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => cb());
    } else {
      setTimeout(cb, 16);
    }
  };

  const animateSlide = () => {
    if (activeSlide === null || view === null) {
      return;
    }
    const progress = (performance.now() - activeSlide.startedAt) / SLIDE_MS;
    // The 3D scene redraws whole frames; the flat board moves just the sliding piece and redraws once it lands.
    if (progress >= 1 || (view3d && board3d !== null)) {
      drawBoard(view, lastSelected, orientation());
    } else {
      moveSlide(svg, activeSlide.slide, Math.max(0, progress), orientation());
    }
    if (activeSlide !== null) {
      nextFrame(animateSlide);
    }
  };

  /** A view with exactly one new move slides that move; anything else (undo, a jump of several) just shows. */
  const noteMove = (previous: GameView | null, next: GameView) => {
    if (previous === null || next.moves.length !== previous.moves.length + 1) {
      if (previous === null || next.moves.length !== previous.moves.length) {
        activeSlide = null;
      }
      return;
    }
    if (prefersReducedMotion()) {
      activeSlide = null;
      return;
    }
    const startNew = activeSlide === null;
    activeSlide = { slide: slideFor(previous.state, next.moves[next.moves.length - 1]), startedAt: performance.now() };
    if (startNew) {
      nextFrame(animateSlide);
    }
  };

  const render = () => {
    if (!view) {
      return;
    }
    const v = view;
    const sel = controller.selection();
    let selected: Sq | null = null;
    if (sel.phase === 'piece') {
      selected = sel.from;
    } else if (sel.phase === 'chain' && inGrid(sel.at.f, sel.at.r)) {
      selected = sq(sel.at.f, sel.at.r);
    }
    const o = orientation();
    drawBoard(v, selected, o);
    q('.player.top').innerHTML = playerLine(other(o));
    q('.player.bottom').innerHTML = playerLine(o);
    q('.status').textContent = statusText();
    const rules = describeVariants(v.state.options.variants);
    const rulesLine = q('.rules');
    rulesLine.hidden = rules.length === 0;
    rulesLine.textContent = '';
    if (rules.length > 0) {
      rulesLine.textContent = `Variant rules: ${rules.join(', ')}.`;
    }
    const c = v.state.corners;
    q('.corners').innerHTML = `<span>Corners visited by the chess king:</span>${(['a1', 'h1', 'a8', 'h8'] as const).map((k) =>
      `<span class="corner${c[k] ? ' on' : ''}" title="${k}">${k}</span>`).join('')}`;
    q('.move-list').innerHTML = v.notation.map((n, i) => `<li><span class="side-dot ${v.moves[i].side}"></span>${esc(n)}</li>`).join('');
    const list = q('.move-list');
    list.scrollTop = list.scrollHeight;
    renderBanner();
    renderControls();
    renderActionBar();
  };

  const notices = () => {
    const v = view as GameView;
    const st = engineStatus(v.state);
    const key = `${v.moves.length}|${v.result?.reason ?? ''}|${v.status}`;
    if (key === lastNoticeKey) {
      return;
    }
    lastNoticeKey = key;
    if (v.result) {
      showToast(resultText(v.result), 'alert', 5000);
      return;
    }
    if (st.inCheck && v.mySides.includes('chess')) {
      showToast('Check!', 'alert');
    }
    if (st.mustCapture && v.mySides.includes('checkers')) {
      showToast('You must capture.', 'alert');
    }
  };

  const submit = async (move: Parameters<GameSource['submit']>[0]) => {
    const expected = (view as GameView).moves.length;
    busy = true;
    render();
    try {
      await source.submit(move, expected);
    } catch (e) {
      if (e instanceof StaleMoveError) {
        showToast('The game moved on before your move was sent. Make it again on the new position.', 'alert', 4000);
      } else if (e instanceof TimeExpiredError) {
        showToast('Your time ran out before the move was sent.', 'alert', 4000);
      } else {
        showToast(`That move wasn't sent: ${(e as Error).message}`, 'alert', 4000);
      }
    } finally {
      busy = false;
      render();
    }
  };

  /** Shows the 3D view or the flat board to match `view3d`; three.js loads the first time it is needed. */
  const apply3d = async () => {
    const host = q('.board3d');
    if (view3d) {
      if (board3d === null && !loading3d) {
        loading3d = true;
        const scene = await loadBoard3d();
        loading3d = false;
        if (!view3d || unmounted) {
          return;
        }
        board3d = scene.createBoard3d(host);
        board3d.onPick(handlePick);
      }
      host.hidden = false;
      svg.style.display = 'none';
    } else {
      if (board3d !== null) {
        board3d.dispose();
        board3d = null;
      }
      host.hidden = true;
      svg.style.display = '';
    }
    render();
  };

  svg.addEventListener('click', (e) => {
    const pos = positionFromEvent(e.target);
    if (pos) {
      handlePick(pos);
    }
  });

  /** A click on a square from either view: the flat board or the 3D scene. */
  function handlePick(pos: Pos): void {
    if (!view || busy) {
      return;
    }
    const move = controller.clickAt(pos.f, pos.r);
    flipChoice = [];
    const sel = controller.selection();
    if (sel.phase === 'flips') {
      flipChoice = sel.kingIndices.slice(0, sel.move.dist);
    }
    if (move) {
      void submit(move);
    } else {
      render();
    }
  }

  const run = async (fn: () => Promise<void>) => {
    try {
      await fn();
    } catch (err) {
      showToast((err as Error).message, 'alert', 4000);
    }
  };

  root.addEventListener('click', (e) => {
    const el = (e.target as Element).closest('button') as HTMLButtonElement | null;
    if (!el || el.disabled || !view) {
      return;
    }
    const v = view;
    const d = el.dataset;
    if (d.count) {
      controller.chooseCount(Number(d.count));
      render();
      return;
    }
    if (d.flip) {
      const i = Number(d.flip);
      flipChoice = flipChoice.includes(i) ? flipChoice.filter((x) => x !== i) : [...flipChoice, i];
      renderActionBar();
      return;
    }
    if (d.promote) {
      const m = controller.choosePromotion(d.promote as PromotionChoice);
      if (m) {
        void submit(m);
      }
      return;
    }
    const mySide = v.mySides.length === 1 ? v.mySides[0] : v.state.sideToMove;
    switch (d.action) {
      case 'end-chain': {
        const m = controller.endChain();
        if (m) {
          void submit(m);
        }
        break;
      }
      case 'confirm-flips': {
        const m = controller.chooseFlips(flipChoice);
        flipChoice = [];
        if (m) {
          void submit(m);
        }
        break;
      }
      case 'cancel-selection':
        controller.cancel();
        render();
        break;
      case 'flip':
        flipped = !flipped;
        render();
        break;
      case 'view3d':
        view3d = !view3d;
        saveFlag(VIEW3D_KEY, view3d);
        void apply3d();
        break;
      case 'hints':
        hints = !hints;
        saveFlag(HINTS_KEY, hints);
        render();
        break;
      case 'undo':
        void run(() => source.undo());
        break;
      case 'resign':
        if (window.confirm?.(`Resign as ${LABEL[mySide]}?`) ?? true) {
          void run(() => source.resign(mySide));
        }
        break;
      case 'offer-draw':
        void run(() => source.offerDraw(mySide));
        break;
      case 'accept-draw':
        void run(() => source.respondDraw(true));
        break;
      case 'decline-draw':
        void run(() => source.respondDraw(false));
        break;
      case 'join-seat':
        void run(() => source.join(d.seat as Side));
        break;
      case 'copy-position':
        void navigator.clipboard?.writeText(encodePosition(v.state)).then(() => showToast('Position copied.'));
        break;
      case 'load-position':
        openPositionDialog({
          title: 'Load a position',
          current: encodePosition(v.state),
          onLoad: (code) => {
            if (v.moves.length > 0 && !(window.confirm?.('Replace this game with the loaded position?') ?? true)) {
              return false;
            }
            goTo(practiceLink(code));
            return true;
          },
        });
        break;
      case 'setup-position':
        goTo(setupLink(encodePosition(v.state)));
        break;
      case 'continue-online':
        goTo(lobbyLink(encodePosition(v.state)));
        break;
      case 'copy-link':
        void navigator.clipboard?.writeText(gameLink(v.gameId as string)).then(() => showToast('Link copied.'));
        break;
      default:
        break;
    }
  });

  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      controller.cancel();
      render();
    }
  };
  document.addEventListener('keydown', onKey);

  const tick = window.setInterval(() => {
    const v = view;
    if (!v?.clock) {
      return;
    }
    for (const side of ['chess', 'checkers'] as const) {
      const el = root.querySelector(`[data-clock="${side}"]`);
      if (el) {
        let ms = v.clock.remaining[side];
        if (v.clock.runningSide === side) {
          ms -= Date.now() - v.clock.sinceMs;
        }
        el.textContent = formatClock(ms);
      }
    }
    const running = v.clock.runningSide;
    if (running && !timeoutClaimed && v.mySides.length > 0 && v.clock.remaining[running] - (Date.now() - v.clock.sinceMs) <= 0) {
      timeoutClaimed = true;
      void run(() => source.claimTimeout());
    }
  }, 500);

  const unsubscribe = source.subscribe((v) => {
    noteMove(view, v);
    view = v;
    timeoutClaimed = false;
    render();
    notices();
  });

  if (view3d) {
    void apply3d();
  }

  return () => {
    unmounted = true;
    if (board3d !== null) {
      board3d.dispose();
      board3d = null;
    }
    unsubscribe();
    window.clearInterval(tick);
    document.removeEventListener('keydown', onKey);
  };
}
