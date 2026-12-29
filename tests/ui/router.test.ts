import { describe, expect, it } from 'vitest';
import { newGame } from '../../src/engine/board';
import { encodePosition } from '../../src/engine/position-code';
import { computerLink, lobbyLink, parseRoute, practiceLink, setupLink } from '../../src/ui/router';

const code = encodePosition(newGame({ chessColour: 'white' }));

describe('routes with a start position', () => {
  it('parses a start position on the practice board, the editor, the lobby and computer games', () => {
    expect(parseRoute(practiceLink(code))).toEqual({ name: 'practice', start: code });
    expect(parseRoute(setupLink(code))).toEqual({ name: 'setup', start: code });
    expect(parseRoute(lobbyLink(code))).toEqual({ name: 'lobby', start: code });
    expect(parseRoute(computerLink('mcts', 'hard', 'checkers', code))).toEqual({
      name: 'computer', bot: 'mcts', level: 'hard', side: 'checkers', start: code,
    });
  });

  it('has no start position when none is given', () => {
    expect(parseRoute('#/practice')).toEqual({ name: 'practice' });
    expect(parseRoute(practiceLink())).toEqual({ name: 'practice' });
    expect(parseRoute('#/setup')).toEqual({ name: 'setup' });
    expect(parseRoute(lobbyLink())).toEqual({ name: 'lobby' });
    expect(parseRoute(computerLink('search', 'easy', 'chess'))).toEqual({ name: 'computer', bot: 'search', level: 'easy', side: 'chess' });
  });

  it('keeps a code with slashes, dots and brackets intact in the link', () => {
    const tricky = 'ck1/10.(rprk)9/c/2/KQ/a1h8/0/0/-/w/0';
    expect(practiceLink(tricky)).not.toContain('/c/');
    expect(parseRoute(practiceLink(tricky))).toEqual({ name: 'practice', start: tricky });
  });
});

describe('computer games with rule variants (2026-12-22)', () => {
  it('carries the variants in the link and reads them back', () => {
    const variants = { singlePromotion: true, oneMoveOpening: true };
    const link = computerLink('search', 'hard', 'chess', undefined, variants);
    expect(link).toBe('#/computer?bot=search&level=hard&side=chess&rules=one-crown,one-move');
    expect(parseRoute(link)).toEqual({ name: 'computer', bot: 'search', level: 'hard', side: 'chess', variants });
    expect(parseRoute(computerLink('mcts', 'easy', 'checkers', code, { pawnMiddleKings: true }))).toEqual({
      name: 'computer', bot: 'mcts', level: 'easy', side: 'checkers', start: code, variants: { pawnMiddleKings: true },
    });
  });

  it('carries the no back-rank double variant in the link (2026-12-28)', () => {
    const link = computerLink('search', 'easy', 'checkers', undefined, { noBackRankDouble: true });
    expect(link).toBe('#/computer?bot=search&level=easy&side=checkers&rules=no-double');
    expect(parseRoute(link)).toEqual({ name: 'computer', bot: 'search', level: 'easy', side: 'checkers', variants: { noBackRankDouble: true } });
  });

  it('leaves the link and the route as before for the standard rules', () => {
    expect(computerLink('search', 'easy', 'chess', undefined, { singlePromotion: false })).toBe('#/computer?bot=search&level=easy&side=chess');
    expect(parseRoute('#/computer?bot=search&level=easy&side=chess&rules=')).toEqual({ name: 'computer', bot: 'search', level: 'easy', side: 'chess' });
    expect(parseRoute('#/computer?bot=search&level=easy&side=chess&rules=bogus')).toEqual({ name: 'computer', bot: 'search', level: 'easy', side: 'chess' });
  });
});
