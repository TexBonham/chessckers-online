import { cloneState, emptyGame, newGame, sq } from '../engine/board';
import { decodePosition, encodePosition, positionProblems } from '../engine/position-code';
import type { Cell, CheckerPiece, ChessKind, GameState, Side } from '../engine/types';
import { positionFromEvent, renderBoard } from './board-view';
import { header, resultText } from './lobby-screen';
import { CHESS_GLYPH, CHESS_NAME } from './pieces';
import { lobbyLink, practiceLink } from './router';
import { savePosition } from './saved-positions';
import { showToast } from './toast';

type Tool = ChessKind | 'p!' | 'rp' | 'rk' | 'bp' | 'bk' | 'erase';

const CHESS_TOOLS: ChessKind[] = ['K', 'Q', 'R', 'B', 'N', 'P'];
const CHECKER_TOOLS: Record<'rp' | 'rk' | 'bp' | 'bk', { piece: CheckerPiece; label: string }> = {
  rp: { piece: { colour: 'red', king: false }, label: 'Red pawn' },
  rk: { piece: { colour: 'red', king: true }, label: 'Red king' },
  bp: { piece: { colour: 'black', king: false }, label: 'Black pawn' },
  bk: { piece: { colour: 'black', king: true }, label: 'Black king' },
};
const CORNERS = ['a1', 'h1', 'a8', 'h8'] as const;

/** What a tool does to a square: chess pieces replace, checkers stack on top, the eraser takes the top piece. */
function applyTool(cell: Cell, tool: Tool): Cell {
  if (tool === 'erase') {
    if (cell?.side === 'checkers' && cell.stack.length > 1) {
      return { side: 'checkers', stack: cell.stack.slice(0, -1) };
    }
    return null;
  }
  if (tool === 'p!') {
    return { side: 'chess', kind: 'P', reversed: true };
  }
  if (tool === 'rp' || tool === 'rk' || tool === 'bp' || tool === 'bk') {
    const piece = { ...CHECKER_TOOLS[tool].piece };
    if (cell?.side === 'checkers') {
      return { side: 'checkers', stack: [...cell.stack, piece] };
    }
    return { side: 'checkers', stack: [piece] };
  }
  return { side: 'chess', kind: tool, reversed: false };
}

/** The board editor (design 2026-12-15 §3.3). */
export function mountSetup(root: HTMLElement, start: GameState | null): () => void {
  let s: GameState = cloneState(start ?? newGame({ chessColour: 'white' }));
  s.repetition = {};
  let tool: Tool = 'rp';
  let orientation: Side = 'chess';

  const chessButtons = CHESS_TOOLS.map((k) =>
    `<button class="tool" type="button" data-piece="${k}" title="${CHESS_NAME[k]}"><span class="chess-glyph">${CHESS_GLYPH[k]}</span></button>`).join('');
  const checkerButtons = (Object.keys(CHECKER_TOOLS) as (keyof typeof CHECKER_TOOLS)[]).map((k) =>
    `<button class="tool" type="button" data-piece="${k}" title="${CHECKER_TOOLS[k].label}"><span class="checker-swatch ${k}"></span></button>`).join('');
  root.innerHTML = `${header()}
    <main class="setup">
      <section class="setup-board-wrap"><svg class="board setup-board" aria-label="Board editor"></svg></section>
      <section class="panel setup-panel">
        <h2>Set up a position</h2>
        <p class="hint">Pick a piece, then click squares. A checker dropped on checkers goes on top of the stack; the eraser takes the top piece off.</p>
        <div class="palette" role="toolbar" aria-label="Pieces">
          ${chessButtons}
          <button class="tool" type="button" data-piece="p!" title="Reversed pawn (moves toward rank 1)"><span class="chess-glyph reversed">${CHESS_GLYPH.P}</span></button>
          ${checkerButtons}
          <button class="tool" type="button" data-piece="erase" title="Eraser">Erase</button>
        </div>
        <fieldset><legend>To move</legend>
          <label><input type="radio" name="side" value="chess"> Chess</label>
          <label><input type="radio" name="side" value="checkers"> Checkers</label>
          <label><input type="checkbox" name="two-moves"> Chess's opening turn (two moves)</label>
        </fieldset>
        <fieldset><legend>Castling still allowed</legend>
          <label><input type="checkbox" name="castle" value="king"> King side</label>
          <label><input type="checkbox" name="castle" value="queen"> Queen side</label>
        </fieldset>
        <fieldset><legend>Corners already visited by the chess king</legend>
          ${CORNERS.map((c) => `<label><input type="checkbox" name="corner" value="${c}"> ${c}</label>`).join('')}
        </fieldset>
        <fieldset><legend>Chess plays</legend>
          <label><input type="radio" name="colour" value="white"> White</label>
          <label><input type="radio" name="colour" value="black"> Black</label>
        </fieldset>
        <ul class="setup-problems" aria-live="polite"></ul>
        <p class="setup-result muted"></p>
        <label class="field">Position code <input class="setup-code" readonly spellcheck="false" /></label>
        <div class="setup-actions">
          <button class="btn primary" type="button" data-action="play-practice">Play from here</button>
          <button class="btn" type="button" data-action="play-computer">Play the computer</button>
          <button class="btn quiet" type="button" data-action="copy-code">Copy code</button>
        </div>
        <div class="save-row"><input name="save-name" maxlength="60" placeholder="Name this position" />
          <button class="btn" type="button" data-action="save">Save</button></div>
        <div class="setup-actions">
          <button class="btn quiet" type="button" data-action="clear">Clear board</button>
          <button class="btn quiet" type="button" data-action="opening">Opening</button>
          <button class="btn quiet" type="button" data-action="flip">Flip board</button>
          <a class="btn quiet" href="#/practice">Back to practice</a>
        </div>
      </section>
    </main>`;

  const q = <T extends Element>(sel: string) => root.querySelector(sel) as T;
  const svg = q<SVGSVGElement>('.setup-board');
  const input = (name: string, value?: string) => {
    let sel = `input[name="${name}"]`;
    if (value !== undefined) {
      sel += `[value="${value}"]`;
    }
    return q<HTMLInputElement>(sel);
  };

  const draw = () => {
    renderBoard(svg, s, { orientation, targets: null, selected: null, lastMove: null, threatened: [], showHints: false });
    root.querySelectorAll<HTMLElement>('[data-piece]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.piece === tool)));
    input('side', s.sideToMove).checked = true;
    const two = input('two-moves');
    two.checked = s.chessMovesLeft === 2;
    two.disabled = s.sideToMove !== 'chess';
    input('castle', 'king').checked = s.castling.kingSide;
    input('castle', 'queen').checked = s.castling.queenSide;
    for (const c of CORNERS) {
      input('corner', c).checked = s.corners[c];
    }
    input('colour', s.options.chessColour).checked = true;

    const problems = positionProblems(s);
    q<HTMLElement>('.setup-problems').innerHTML = problems.map((p) => `<li>${p}</li>`).join('');
    const code = encodePosition(s);
    q<HTMLInputElement>('.setup-code').value = code;
    let resultLine = '';
    if (problems.length === 0) {
      const result = decodePosition(code).result;
      if (result !== null) {
        resultLine = `This position is already over: ${resultText(result)}`;
      }
    }
    q<HTMLElement>('.setup-result').textContent = resultLine;
    for (const name of ['play-practice', 'play-computer', 'copy-code', 'save']) {
      q<HTMLButtonElement>(`[data-action="${name}"]`).disabled = problems.length > 0;
    }
  };

  svg.addEventListener('click', (e) => {
    const p = positionFromEvent(e.target);
    if (p === null) {
      return;
    }
    const i = sq(p.f, p.r);
    s.board[i] = applyTool(s.board[i], tool);
    // A pending di passaggio refers to the last move played, which no longer matches an edited board.
    s.diPassaggio = null;
    draw();
  });

  root.addEventListener('change', (e) => {
    const el = e.target as HTMLInputElement;
    if (el.name === 'side') {
      s.sideToMove = el.value as Side;
      if (s.sideToMove !== 'chess') {
        s.chessMovesLeft = 1;
      }
    } else if (el.name === 'two-moves') {
      s.chessMovesLeft = 1;
      if (el.checked) {
        s.chessMovesLeft = 2;
      }
    } else if (el.name === 'castle') {
      if (el.value === 'king') {
        s.castling = { ...s.castling, kingSide: el.checked };
      } else {
        s.castling = { ...s.castling, queenSide: el.checked };
      }
    } else if (el.name === 'corner') {
      s.corners = { ...s.corners, [el.value]: el.checked };
    } else if (el.name === 'colour') {
      s.options = { chessColour: el.value as 'white' | 'black' };
    } else {
      return;
    }
    draw();
  });

  root.addEventListener('click', (e) => {
    const el = (e.target as Element).closest<HTMLElement>('[data-piece], [data-action]');
    if (!el) {
      return;
    }
    if (el.dataset.piece) {
      tool = el.dataset.piece as Tool;
      draw();
      return;
    }
    const code = encodePosition(s);
    switch (el.dataset.action) {
      case 'play-practice':
        location.hash = practiceLink(code);
        break;
      case 'play-computer':
        location.hash = lobbyLink(code);
        break;
      case 'copy-code':
        void navigator.clipboard?.writeText(code).then(() => showToast('Position copied.'));
        break;
      case 'save': {
        const name = q<HTMLInputElement>('input[name="save-name"]').value;
        const saved = savePosition(name, code);
        showToast(`Saved as "${saved.name}".`);
        break;
      }
      case 'clear': {
        const empty = emptyGame(s.options);
        // An empty board has no king or rooks left to castle with; whose turn it is and the corners stay.
        s = { ...empty, sideToMove: s.sideToMove, chessMovesLeft: s.chessMovesLeft, corners: s.corners, castling: { kingSide: false, queenSide: false } };
        draw();
        break;
      }
      case 'opening':
        s = newGame(s.options);
        draw();
        break;
      case 'flip':
        if (orientation === 'chess') {
          orientation = 'checkers';
        } else {
          orientation = 'chess';
        }
        draw();
        break;
      default:
        break;
    }
  });

  draw();
  return () => {
    root.innerHTML = '';
  };
}
