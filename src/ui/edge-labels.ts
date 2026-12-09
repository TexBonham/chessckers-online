const FILES = 'zabcdefghi';

/**
 * The edge label for a file or rank. The rules doc marks the transient ring T1, T8, TA and TH after the square each
 * sits beside; move notation still writes those squares as z, i, 0 and 9.
 */
export function fileLabel(f: number): string {
  if (f === 0) {
    return 'TA';
  }
  if (f === 9) {
    return 'TH';
  }
  return FILES[f];
}

export function rankLabel(r: number): string {
  if (r === 0) {
    return 'T1';
  }
  if (r === 9) {
    return 'T8';
  }
  return String(r);
}
