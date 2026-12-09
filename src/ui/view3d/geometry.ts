import type { Cell, CheckerPiece, Side } from '../../engine/types';
import { fileLabel, rankLabel } from '../edge-labels';
import type { Pos } from '../input';

/** One world unit per square; the 10x10 grid (board plus transient ring) is centred on the origin. */
const HALF = 4.5;
export const DISC_HEIGHT = 0.12;

export type ModelKey = 'K' | 'Q' | 'R' | 'B' | 'N' | 'P' | 'checker';

/** Centre of a grid cell on the board plane (y up). The viewer's side is toward +z. */
export function cellCenter(p: Pos, orientation: Side): { x: number; z: number } {
  if (orientation === 'chess') {
    return { x: p.f - HALF, z: HALF - p.r };
  }
  return { x: HALF - p.f, z: p.r - HALF };
}

/** The grid cell under a point on the board plane, margin cells (-1 and 10) included; null beyond them. */
export function cellAt(x: number, z: number, orientation: Side): Pos | null {
  // `+ 0` turns Math.round's -0 into 0, so a cell compares equal however it was reached.
  let f = Math.round(HALF - x) + 0;
  let r = Math.round(z + HALF) + 0;
  if (orientation === 'chess') {
    f = Math.round(x + HALF) + 0;
    r = Math.round(HALF - z) + 0;
  }
  if (f < -1 || f > 10 || r < -1 || r > 10) {
    return null;
  }
  return { f, r };
}

/** Labels sit beyond the margin cells (which end at 6), on the near and left edges of the table. */
const LABEL_EDGE = 6.1;

/** Every file and rank, the transient ring included, with where its label lies on the table. */
export function boardLabels(orientation: Side): { text: string; x: number; z: number }[] {
  const out: { text: string; x: number; z: number }[] = [];
  for (let i = 0; i <= 9; i++) {
    out.push({ text: fileLabel(i), x: cellCenter({ f: i, r: 0 }, orientation).x, z: LABEL_EDGE });
    out.push({ text: rankLabel(i), x: -LABEL_EDGE, z: cellCenter({ f: 0, r: i }, orientation).z });
  }
  return out;
}

export function stackLevels(stack: CheckerPiece[]): { y: number; king: boolean; colour: string }[] {
  return stack.map((p, i) => ({ y: i * DISC_HEIGHT, king: p.king, colour: p.colour }));
}

export function modelKey(cell: Exclude<Cell, null>): ModelKey {
  if (cell.side === 'chess') {
    return cell.kind;
  }
  return 'checker';
}

export function upsideDown(cell: Exclude<Cell, null>): boolean {
  return cell.side === 'chess' && cell.reversed;
}
