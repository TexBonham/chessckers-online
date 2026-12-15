import { decodePosition, encodePosition } from '../engine/position-code';
import { deletePosition, listPositions, savePosition } from './saved-positions';

export interface PositionDialogOptions {
  title: string;
  /** Code of the position on the board, offered for saving; absent where there is nothing to save. */
  current?: string;
  /** Called with a checked, tidied code. Return false to keep the dialog open. */
  onLoad: (code: string) => boolean | void;
}

const esc = (t: string) => t.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string);

/** Pick a position: paste a code or choose a saved one; optionally save the current one. Returns a closer. */
export function openPositionDialog(o: PositionDialogOptions): () => void {
  const wrap = document.createElement('div');
  wrap.className = 'modal-backdrop';
  const close = () => {
    wrap.remove();
    document.removeEventListener('keydown', onKey);
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      close();
    }
  };

  let saveRow = '';
  if (o.current !== undefined) {
    saveRow = `<div class="save-row"><input name="position-name" maxlength="60" placeholder="Name this position" />
      <button class="btn" type="button" data-dialog="save-current">Save this position</button></div>`;
  }
  wrap.innerHTML = `
    <div class="panel modal position-dialog" role="dialog" aria-label="${esc(o.title)}">
      <h2>${esc(o.title)}</h2>
      <textarea name="position-code" rows="3" spellcheck="false" placeholder="Paste a position code"></textarea>
      <p class="dialog-error" role="alert" hidden></p>
      <div class="dialog-buttons"><button class="btn primary" type="button" data-dialog="load-code">Load code</button>
        <button class="btn quiet" type="button" data-dialog="close">Cancel</button></div>
      <h3>Saved positions</h3>
      <div class="saved-list"></div>
      ${saveRow}
    </div>`;
  const box = wrap.querySelector('textarea') as HTMLTextAreaElement;
  const errorLine = wrap.querySelector('.dialog-error') as HTMLElement;

  // Only the list is redrawn, so a half-typed code and the caret stay where they are.
  const renderSaved = () => {
    const saved = listPositions().map((p) => `
      <li><span class="saved-name">${esc(p.name)}</span>
        <button class="btn quiet" type="button" data-dialog="load-saved" data-id="${p.id}">Load</button>
        <button class="btn quiet" type="button" data-dialog="delete-saved" data-id="${p.id}" aria-label="Delete ${esc(p.name)}">Delete</button></li>`).join('');
    let html = '<p class="muted">No saved positions yet.</p>';
    if (saved) {
      html = `<ul class="saved-positions">${saved}</ul>`;
    }
    (wrap.querySelector('.saved-list') as HTMLElement).innerHTML = html;
  };

  const load = (raw: string) => {
    let code: string;
    try {
      code = encodePosition(decodePosition(raw));
    } catch (e) {
      errorLine.textContent = `That position code didn't load: ${(e as Error).message}`;
      errorLine.hidden = false;
      return;
    }
    if (o.onLoad(code) !== false) {
      close();
    }
  };

  wrap.addEventListener('click', (e) => {
    const el = (e.target as Element).closest<HTMLElement>('[data-dialog]');
    if (!el) {
      if (e.target === wrap) {
        close();
      }
      return;
    }
    const id = el.dataset.id ?? '';
    switch (el.dataset.dialog) {
      case 'load-code':
        load(box.value);
        break;
      case 'load-saved': {
        const p = listPositions().find((x) => x.id === id);
        if (p) {
          load(p.code);
        }
        break;
      }
      case 'delete-saved':
        deletePosition(id);
        renderSaved();
        break;
      case 'save-current': {
        const nameBox = wrap.querySelector('input[name="position-name"]') as HTMLInputElement;
        savePosition(nameBox.value, o.current as string);
        nameBox.value = '';
        renderSaved();
        break;
      }
      case 'close':
        close();
        break;
      default:
        break;
    }
  });
  document.addEventListener('keydown', onKey);
  renderSaved();
  document.body.appendChild(wrap);
  box.focus();
  return close;
}
