# Position Tools Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Position codes, copy/load on every game screen, a board editor, saved positions, computer games from a
position, and online games from a position as an option.

**Architecture:** The engine owns one text format (`encodePosition` / `decodePosition`); every feature reads and writes
it. Screens pass positions to each other through a `start` parameter on the route, so a position can also be shared
as a link. Online games store the start as `startCode` in the game document; every replay starts from it.

**Tech Stack:** TypeScript, Vite, Vitest + jsdom, Firebase (Firestore rules tested in CI against the emulator).

**Spec:** `docs/superpowers/specs/2026-12-15-position-tools-design.md`

## Global Constraints
- The standard opening stays the default everywhere; a game without a start position behaves exactly as today.
- One format: no screen keeps its own description of a position; everything goes through the position code.
- Codes are one line with no spaces or quotes, versioned with the prefix `ck1/`, and survive URL encoding.
- Decoding is strict: a malformed or impossible code is rejected with a message saying where and what, never loaded
  half-way.
- Repetition history is not carried; it starts at the loaded position.
- Editor checks: exactly one chess king; chess pieces only on the 8×8 board.

## Review Focus
1. **A code pasted with surrounding whitespace or line breaks** (copied from chat or email) loads. Test in Task 1.
2. **Every reachable state round-trips**, including mid-turn of chess's two-move opening, a pending di passaggio,
   reversed pawns and mixed-colour stacks. Test in Task 1 with random playouts.
3. **An online game's start cannot change after creation**, and a game without `startCode` replays as before. Test
   in Task 7 (rules tests run in CI).
4. **A finished position loaded or set up** shows the result at once instead of waiting for a move. Test in Task 4.
5. **Undo on a game started from a code** stops at the loaded position. Test in Task 4.

---

### Task 1: The position code

**Files:** Create `src/engine/position-code.ts`; test `tests/engine/position-code.test.ts`.

**Interfaces — produces:**
- `encodePosition(s: GameState): string`
- `decodePosition(code: string): GameState` (throws `PositionCodeError`, whose message names the field or square)
- `positionProblems(s: GameState): string[]` (the editor checks: one chess king, chess pieces on the 8×8)
- Format: `ck1/<board>/<side>/<chess moves left>/<castling>/<corners>/<quiet>/<turn>/<di passaggio>/<colour>/<reset>`.
  Board: ranks 9→0 separated by `.`, files z→i; digits = empty run; chess `K Q R B N P`, `p` for a reversed pawn;
  a checkers stack in parentheses, bottom first, `r`/`b` colour then `p`/`k`. Side `c`/`x`; castling `K`, `Q`, `KQ`
  or `-`; corners as the visited names (`a1h8`) or `-`; di passaggio as `passed-checker` square names or `-`;
  colour `w`/`b`; reset `0`/`1`. `repetition` is set to `{ [positionKey(s)]: 1 }` on decode.

- [ ] **Step 1: Failing tests.** Opening round-trip; 300 random-playout states (seeded, from `src/bot/random.ts`)
  round-trip (compare with `repetition` excluded); a hand-built state with a reversed pawn, a mixed-colour stack,
  di passaggio pending and chess on its second opening move round-trips; a code with spaces and a trailing newline
  decodes; rejections with messages: wrong prefix, 9 ranks, an unknown piece letter, a rank of 11 squares, a missing
  field, two chess kings, a chess piece on the ring.
- [ ] **Step 2:** `npx vitest run tests/engine/position-code.test.ts` → FAIL (module missing).
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Same command → PASS.
- [ ] **Step 5:** Commit `feat(engine): position codes`.

### Task 2: Routes carry a start position

**Files:** Modify `src/ui/router.ts`, `src/main.ts`; test `tests/ui/router.test.ts` (create if absent).

**Interfaces — produces:** `Route` gains `start?: string` on `practice`, `computer` and `lobby`, and a new
`{ name: 'setup'; start?: string }` (`#/setup`); `practiceLink(start?: string)`, `setupLink(start?: string)`,
`lobbyLink(start?: string)`, and `computerLink(bot, level, side, start?)`. `start` is the raw code, URL-encoded in
the link.

- [ ] **Step 1: Failing tests.** `#/practice?start=<encoded>` parses to the code; `#/practice` has no start;
  `#/setup` parses; links round-trip through `parseRoute`; a code containing `/`, `(` and `.` survives.
- [ ] **Step 2:** `npx vitest run tests/ui/router.test.ts` → FAIL.
- [ ] **Step 3:** Implement; in `main.ts` decode the start (an invalid code shows a toast and falls back to the
  opening) and pass it to the sources; mount the setup screen (Task 6) for `setup`.
- [ ] **Step 4:** Same command → PASS.
- [ ] **Step 5:** Commit `feat(ui): routes carry a start position`.

### Task 3: Saved positions

**Files:** Create `src/ui/saved-positions.ts`; test `tests/ui/saved-positions.test.ts`.

**Interfaces — produces:** `interface SavedPosition { id: string; name: string; code: string; savedAtMs: number }`;
`listPositions(): SavedPosition[]` (newest first), `savePosition(name: string, code: string): SavedPosition`,
`renamePosition(id: string, name: string): void`, `deletePosition(id: string): void`. Stored under
`chesskers.positions`; a corrupt or missing store reads as empty.

- [ ] **Step 1: Failing tests** (jsdom): save then list; newest first; rename; delete; corrupt JSON in storage reads
  as `[]`; storage that throws (private mode) reads as `[]` and save still returns the entry.
- [ ] **Step 2:** `npx vitest run tests/ui/saved-positions.test.ts` → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Same command → PASS.
- [ ] **Step 5:** Commit `feat(ui): saved positions in the browser`.

### Task 4: Copy, load and continue on the game screen

**Files:** Modify `src/ui/game-screen.ts`, `src/style.css`; test `tests/ui/screens.test.ts`.

**Interfaces — consumes:** Tasks 1–3. **Produces:** buttons `data-action="copy-position"` (every mode),
`load-position` and `setup-position` (practice), `continue-online` (practice and computer). Load opens a dialog with
a code box and the saved list; it asks before replacing a game with moves, then navigates to `practiceLink(code)`.
Copy shows a toast ("Position copied"). Save (in the load dialog) names and stores the current position.

- [ ] **Step 1: Failing tests.** Copy writes `encodePosition` of the shown state to the clipboard (stub
  `navigator.clipboard`); load with a pasted code navigates to the practice link; a bad code shows the decoder's
  message and stays; a practice game started from a code undoes back to it and no further; a finished position
  shows its result on mount; continue-online navigates to `lobbyLink(code)`.
- [ ] **Step 2:** `npx vitest run tests/ui/screens.test.ts` → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Same command → PASS.
- [ ] **Step 5:** Commit `feat(ui): copy, load and continue positions from the game screen`.

### Task 5: Computer games from a position

**Files:** Modify `src/ui/computer-source.ts`, `src/ui/lobby-screen.ts`; tests `tests/ui/computer.test.ts`,
`tests/ui/screens.test.ts`.

**Interfaces — produces:** `ComputerOptions.start?: GameState`; the lobby's computer panel gains "Start from":
the opening (default), a saved position, or a pasted code; starting builds `computerLink(..., start)`. When the
position has the computer to move, it moves first. The chess colour comes from the code.

- [ ] **Step 1: Failing tests.** A computer game from a code shows that position; with the computer to move it moves
  first; undo stops at the start; the lobby panel with a pasted code navigates to the link with `start`; an invalid
  pasted code shows the message and does not navigate.
- [ ] **Step 2:** `npx vitest run tests/ui/computer.test.ts tests/ui/screens.test.ts` → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Same command → PASS.
- [ ] **Step 5:** Commit `feat(ui): play the computer from a position`.

### Task 6: The board editor

**Files:** Create `src/ui/setup-screen.ts`; modify `src/style.css`; test `tests/ui/setup-screen.test.ts`.

**Interfaces — produces:** `mountSetup(root: HTMLElement, start: GameState | null): () => void`. Palette
(`data-piece`: `K Q R B N P p!` for chess incl. reversed pawn, `rp rk bp bk` for checkers, `erase`); clicking a
square with a checker selected puts it on top of a stack (or replaces a chess piece); erase removes the top checker
or the chess piece; settings for side to move, chess's two-move opening, castling (two boxes), corners (four
boxes), chess colour; `positionProblems` shown live and blocking "Play from here"; buttons Play from here
(`practiceLink`), Play the computer (to the lobby panel with the code), Copy code, Save, Clear board, Opening.
Reuses `renderBoard` for the board.

- [ ] **Step 1: Failing tests.** Placing a king then a rook gives the expected code; a red pawn then a black king on
  the same square gives the stack `(rpbk)`; erase takes the top checker; two kings show the problem and disable
  Play; Play navigates to the practice link with the code; side-to-move and corner settings change the code; a
  start passed in is shown and editable.
- [ ] **Step 2:** `npx vitest run tests/ui/setup-screen.test.ts` → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Same command → PASS.
- [ ] **Step 5:** Commit `feat(ui): board editor for setting up positions`.

### Task 7: Online games from a position (option)

**Files:** Modify `src/net/game-logic.ts`, `src/net/games.ts`, `src/ui/game-source.ts`, `src/ui/lobby-screen.ts`,
`firestore.rules`; tests `tests/net/game-logic.test.ts` (or the existing net test file), `tests/rules/firestore.rules.test.ts`.

**Interfaces — produces:** `GameDoc.startCode?: string`; `newGameDoc({ ..., start?: string })` stores it and sets
`stateJson` and `sideToMove` from it; `startState(doc): GameState` (the decoded code, or the opening); every replay
(`verifyReplay`, `afterUndo`, the online source's notation) starts from `startState`. `createGame` takes
`startCode?`. The lobby create form gains a closed `<details>` "Start from a position" (code box + saved list),
opened and filled when the route carries `start`; the open-games list marks such games "custom start". Rules: create
accepts `startCode` (string, at most 1,000 characters) and then allows `sideToMove == 'checkers'`; no update path
lists `startCode`, so it can never change.

- [ ] **Step 1: Failing tests.** `newGameDoc` with a start stores the code, state and side; `verifyReplay` and
  `afterUndo` replay from the start; a doc without `startCode` behaves as before. Rules: create with `startCode` and
  checkers to move is allowed; checkers to move without `startCode` is refused; an update that changes `startCode`
  is refused.
- [ ] **Step 2:** `npx vitest run tests/net` → FAIL (rules tests run in CI via `npm run test:rules`).
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Same command → PASS.
- [ ] **Step 5:** Commit `feat(online): start an online game from a position`.

### Task 8: Check it in the browser and open the PR

- [ ] Full suite `npx vitest run` and `npx tsc --noEmit -p .` green.
- [ ] In Chrome (headless, dev server): set up a position in the editor, play it on the practice board, copy its
  code, load it again, save and reload it, start a computer game from it, and see the create form prefilled by
  Continue online.
- [ ] Push, open the PR (base `main`, built on #6 and #7), and confirm CI, including the rules tests and the online
  end-to-end run.
