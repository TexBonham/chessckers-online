let host: HTMLElement | null = null;

/** Brief non-blocking pop-up (Q33). */
export function showToast(message: string, kind: 'info' | 'alert' = 'info', ms = 2600): void {
  if (!host || !document.body.contains(host)) {
    host = document.createElement('div');
    host.className = 'toasts';
    host.setAttribute('aria-live', 'polite');
    document.body.appendChild(host);
  }
  const t = document.createElement('div');
  t.className = `toast ${kind}`;
  t.textContent = message;
  host.appendChild(t);
  window.setTimeout(() => t.remove(), ms);
}
