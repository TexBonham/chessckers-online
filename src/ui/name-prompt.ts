const KEY = 'chesskers.name';

export function getName(): string | null {
  try {
    const n = localStorage.getItem(KEY);
    return n && n.trim() ? n.trim() : null;
  } catch {
    return null;
  }
}

export function setName(name: string): void {
  try {
    localStorage.setItem(KEY, name.trim().slice(0, 40));
  } catch {
    // Private browsing: the name just isn't remembered.
  }
}

/** Asks for a display name; resolves once one is entered. */
export function promptName(root: HTMLElement, current = ''): Promise<string> {
  return new Promise((resolve) => {
    const wrap = document.createElement('div');
    wrap.className = 'modal-backdrop';
    wrap.innerHTML = `
      <form class="panel modal name-form">
        <h2>What should other players call you?</h2>
        <input name="name" maxlength="40" autocomplete="nickname" required />
        <button class="btn primary" type="submit">Save name</button>
      </form>`;
    const input = wrap.querySelector('input') as HTMLInputElement;
    input.value = current;
    wrap.querySelector('form')!.addEventListener('submit', (e) => {
      e.preventDefault();
      const name = input.value.trim();
      if (!name) {
        return;
      }
      setName(name);
      wrap.remove();
      resolve(name.slice(0, 40));
    });
    root.appendChild(wrap);
    input.focus();
  });
}
