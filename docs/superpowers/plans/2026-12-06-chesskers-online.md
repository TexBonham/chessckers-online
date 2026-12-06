# Chesskers Online Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A static website where anyone with the link can create, join, play and watch live games of Chessckers, with a rules engine that applies the website ruleset plus the Q&A rulings exactly.

**Architecture:** A pure TypeScript rules engine (`src/engine`) is the only place rules live. A thin Firebase layer (`src/net`) stores games (Firestore) and identifies browsers (anonymous auth); pure helpers there compute document updates so they can be unit-tested. A vanilla-DOM UI (`src/ui`) renders an SVG board and drives input through a pure controller over the engine's legal-move list. Vite builds a static bundle deployed to GitHub Pages by GitHub Actions.

**Tech Stack:** TypeScript 5, Vite, Vitest, Firebase JS SDK (modular: app, auth, firestore), firebase-tools emulator + `@firebase/rules-unit-testing` for security rules (if the emulator can run), GitHub Actions + GitHub Pages.

**Spec:** `docs/superpowers/specs/2026-12-06-chessckers-online-design.md` (§9 holds the rules rulings; every engine task must honour them).

**Execution:** Tex approved the design and asked to be pinged when it is ready to test, so this runs natively (one session, task by task), with a whole-branch review pass before handing over.

## Global Constraints

- Repo: `TexBonham/chessckers-online` (public). Site served at `https://texbonham.github.io/chessckers-online/` → Vite `base: '/chessckers-online/'`.
- The engine imports nothing from DOM or Firebase. The UI never decides a rule; it only offers what `legalMoves` returns.
- Engine refuses illegal input (throws `IllegalMoveError`); it never repairs.
- Every ruling in spec §9 (Q1–Q41) has at least one engine test (or, for Q33–Q41, a UI/net test) naming the Q in the test title, e.g. `it('Q16: a stack's suicide capture kills the whole stack')`.
- Pure logic (engine, input controller, net helpers) gets tests for every case including edges. Comments only for a non-obvious WHY.
- Board: 10×10 grid, index `sq = r * 10 + f`, `f, r ∈ 0..9`; files 1..8 = a..h, ranks 1..8 = 1..8; ring (f or r ∈ {0, 9}) = transient. Chess starts on ranks 1–2 (bottom); checkers on ranks 6–8. Checkers "forward" = rank decreasing; normal chess pawns forward = rank increasing; reversed pawns forward = rank decreasing.
- The checkers back rank (home) is rank 8; chess's back rank (checkers promotion rank) is rank 1.
- Firestore stores `stateJson` / `moveJson` as JSON strings (Firestore forbids nested arrays).
- Lobby "abandoned" cut-off: 7 days since `updatedAt`. Clock presets: none, 5+0, 10+0, 15+10, 30+0 (minutes + increment seconds).
- No accounts; name stored in `localStorage['chesskers.name']`.

## Review Focus

1. **A stale tab moves after the opponent already moved** — expect the transaction to fail and the screen to re-render on the new state, never a forked game. Test in Task 9 (`submitMove rejects a stale moveCount`).
2. **Firebase not configured yet (placeholder config)** — expect the site to load, show "Online play isn't set up yet" in the lobby and still offer the offline practice board. Test in Task 11 (`lobby shows not-configured message`).
3. **Long chains with stacks near the edge** (locked distance overshooting the board, transient continuation then ending) — expect only legal continuations and a correct return square. Tests in Task 4.
4. **Check from an indirect checkers threat** (king captured on the second jump of a chain, or by a sideways capture) — expect chess moves that allow it to be refused. Tests in Task 6.
5. **A player opens the same game in two tabs / reloads mid-chain** — expect the half-built chain to be discarded (nothing is written until the move is complete) and both tabs to agree. Test in Task 10 (`partial selection is never submitted`).

---

### Task 1: Scaffold, CI and deploy pipeline

**Files:**
- Create: `package.json`, `tsconfig.json`, `vite.config.ts`, `vitest.config.ts`, `index.html`, `src/main.ts`, `src/style.css`, `.gitignore`, `.github/workflows/deploy.yml`, `README.md`, `tests/smoke.test.ts`
- Move: the spec into `docs/superpowers/specs/`

- [ ] **Step 1:** `npm init`; dev deps `typescript vite vitest jsdom`; dep `firebase`. Scripts: `dev`, `build` (`tsc --noEmit && vite build`), `test` (`vitest run`), `preview`.
- [ ] **Step 2:** `vite.config.ts` with `base: '/chessckers-online/'`; `vitest.config.ts` with `environment: 'node'` (UI tests opt into `jsdom` per file).
- [ ] **Step 3:** Smoke test `tests/smoke.test.ts`: `expect(1 + 1).toBe(2)`; run `npm test` → PASS; `npm run build` → `dist/index.html` exists.
- [ ] **Step 4:** `deploy.yml`: on push to `main` and `workflow_dispatch`; jobs `test` (checkout, setup-node 22, `npm ci`, `npm test`, `npm run build`, `actions/upload-pages-artifact` path `dist`) then `deploy` (`actions/deploy-pages`, permissions `pages: write`, `id-token: write`, environment `github-pages`).
- [ ] **Step 5:** Commit `chore: scaffold vite + vitest + pages deploy`.

### Task 2: Engine types, geometry and the starting position

**Files:**
- Create: `src/engine/types.ts`, `src/engine/board.ts`
- Test: `tests/engine/board.test.ts`

**Interfaces — Produces:**
```ts
type Side = 'chess' | 'checkers';
type Sq = number;                                  // r*10+f, 0..99
type ChessKind = 'K' | 'Q' | 'R' | 'B' | 'N' | 'P';
interface ChessCell { side: 'chess'; kind: ChessKind; reversed: boolean }   // reversed only meaningful for 'P'
interface CheckerPiece { king: boolean; colour: 'red' | 'black' }           // colour cosmetic (Q4)
interface CheckersCell { side: 'checkers'; stack: CheckerPiece[] }          // bottom → top; top = last
type Cell = ChessCell | CheckersCell | null;
interface GameOptions { chessColour: 'white' | 'black' }
type ResultReason = 'checkmate' | 'four-corners' | 'no-checkers-moves' | 'stalemate' | 'fifty-move' | 'repetition'
                  | 'resign' | 'agreement' | 'time';
interface Result { winner: Side | null; reason: ResultReason }
interface GameState {
  board: Cell[]; sideToMove: Side; chessMovesLeft: 1 | 2;
  castling: { kingSide: boolean; queenSide: boolean };
  diPassaggio: { passed: Sq; checker: Sq } | null;
  corners: { a1: boolean; h1: boolean; a8: boolean; h8: boolean };
  quietTurns: number; repetition: Record<string, number>; turn: number;
  result: Result | null; options: GameOptions;
}
type DiagDir = 0 | 1 | 2 | 3;   // DIAG[i] = [df, dr]: 0:(+1,+1) 1:(-1,+1) 2:(-1,-1) 3:(+1,-1)
type OrthoDir = 0 | 1 | 2 | 3;  // ORTHO[i]: 0:(0,+1) 1:(-1,0) 2:(0,-1) 3:(+1,0)
type ChessMove = { side: 'chess'; from: Sq; to: Sq; promotion?: 'Q' | 'R' | 'B' | 'N' | 'P' };   // 'P' = opposite-orientation pawn
type CheckersMove =
  | { side: 'checkers'; kind: 'step'; from: Sq; count: number; to: Sq }
  | { side: 'checkers'; kind: 'double'; from: Sq; to: Sq }
  | { side: 'checkers'; kind: 'jump'; from: Sq; dist: number; dirs: DiagDir[] }
  | { side: 'checkers'; kind: 'ortho'; from: Sq; count: number; dir: OrthoDir; dist: number; flips: number[] };
type Move = ChessMove | CheckersMove;
class IllegalMoveError extends Error {}
```
`board.ts`: `sq(f, r)`, `fileOf`, `rankOf`, `inGrid(f, r)`, `onBoard(f, r)` (1..8 both), `isTransient(f, r)`, `DIAG`, `ORTHO`, `squareName(sq)` (files `z a b c d e f g h i` for 0..9, ranks `0..9`, so `e1`, `z5`, `a0`), `parseSquare(name)`, `newGame(options): GameState`, `cloneState(s)`.

- [ ] **Step 1: Failing tests** — `newGame` puts K on e1 and Q on d1 for both colours (Q5); pawns a2–h2; checkers fill every square of ranks 6–8 (24 pieces), red on red squares and black on black squares (a1 is black/dark); kings exactly on b7–g7 (Q6); `sideToMove 'chess'`, `chessMovesLeft 2`, castling both true, corners all false, `quietTurns 0`; `squareName(sq(0,5)) === 'z5'`, `parseSquare('e4') === sq(5,4)`; `onBoard(0,5) === false`, `isTransient(9,9) === true`.
- [ ] **Step 2:** Run `npx vitest run tests/engine/board.test.ts` → FAIL.
- [ ] **Step 3:** Implement. Square colour: `(f + r) % 2 === 0` → black (a1 = (1,1) black).
- [ ] **Step 4:** Run → PASS. **Step 5:** Commit `feat(engine): types, geometry, starting position`.

### Task 3: Chess pseudo-legal moves

**Files:** Create `src/engine/chess.ts`; Test `tests/engine/chess.test.ts`

**Interfaces — Produces:** `chessPseudoMoves(s: GameState): ChessMove[]` (ignores own-king safety; includes castling only when rights + empty squares hold; attack conditions are applied in Task 6).

- [ ] **Step 1: Failing tests** — knight/bishop/rook/queen/king geometry on an open board; pieces never land on transient squares; a chess piece may land on any checkers stack (capture, Q11) but not on its own pieces; normal pawn: 1 forward, 2 from rank 2, diagonal captures forward; reversed pawn moves and captures toward rank 1, no 2-step; normal pawn reaching rank 8 → 5 moves (`Q R B N P`); reversed reaching rank 1 → 5 moves; castling e1→g1 / e1→c1 offered only with rights and empty f1,g1 / b1,c1,d1; di passaggio: with `diPassaggio {passed: d7, checker: c6}`-style state, a chess pawn able to capture onto `passed` gets a move to `passed`.
- [ ] **Step 2–4:** Run → FAIL; implement; run → PASS.
- [ ] **Step 5:** Commit `feat(engine): chess pseudo-legal moves`.

### Task 4: Checkers moves (non-captures, jump chains, sideways moves, forcing)

**Files:** Create `src/engine/checkers.ts`; Test `tests/engine/checkers-moves.test.ts`, `tests/engine/checkers-captures.test.ts`

**Interfaces — Produces:**
```ts
checkersMoves(s: GameState): CheckersMove[]       // all legal checkers moves, forcing applied
hasStandardCapture(board: Cell[]): boolean        // the turn-level forcing test (Q8)
interface JumpTrace { landings: { f: number; r: number }[]; captured: Sq[]; end: 'landed' | 'suicide' | 'returned'; finalSq: Sq | null; promoted: boolean }
traceJump(board: Cell[], m: Extract<CheckersMove, {kind:'jump'}>): JumpTrace
interface OrthoTrace { path: { f: number; r: number }[]; captured: Sq[]; end: 'landed' | 'suicide' | 'returned'; finalSq: Sq | null }
traceOrtho(board: Cell[], m: Extract<CheckersMove, {kind:'ortho'}>): OrthoTrace
checkersCaptureTargets(board: Cell[]): Set<Sq>    // every chess-occupied square some legal checkers capture would remove
```
Rules the generator must encode (each is a test, Q-number in the title):
- **step:** lift top `count` (1..H); top piece of the lifted group is captain (king: 4 diagonals, pawn: 2 forward); move 1..count squares; path squares empty; land on-board on empty or friendly (stacking, Q19); never pass or land on an enemy; landing on rank 1 promotes the lifted group's pawns only (Q28 for the stack beneath).
- **double:** a lifted group of exactly one pawn on rank 8 moves 2 squares diagonally forward; first square empty; may land on a friendly piece (Q22); sets `diPassaggio` only when it lands on an empty square (Claude's call).
- **jump:** whole stack only; first jump `dist` 1..H in a captain direction; a jump passes `dist` squares and lands on the next; passed squares hold ≥1 enemy and no friendly (Q18); landing: on-board empty → lands; enemy → suicide (passed enemies and the whole stack die, landing piece survives, chain ends — Q16, Q17); friendly → illegal (Q17); transient → lands, continuation optional (Q13), else returns; beyond the ring → returns at once (Q14). Return square = last on-board square on or passed in the final jump (Q15). Pieces are removed as they are jumped (Q12). Continuations keep `dist` (Q21), use the current captain's directions, never reverse 180° (Q12). Passing or landing on a rank-1 square promotes every pawn in the stack immediately and the chain continues with the new captain (Q26, website clarification B). A continuation is **forced** when the stack is on-board and its top piece alone has a standard capture (adjacent enemy, empty on-board square beyond, non-reversal direction) — then ending is not offered unless no legal continuation at `dist` exists (Q21, clarification G).
- **ortho:** lift top `count`; `k` kings in the group; direction from the captain *before* flipping (Q23) — king: 4 orthogonal, pawn: straight forward only; `dist` 1..k, exactly `dist` kings flipped (default flips = bottom-most kings in the group; any valid set accepted); no friendly piece on passed squares; no capture → land on-board empty or friendly; with captures (enemies on passed squares, Q25) the whole stack must move (`count === H`) and landing is on-board empty, enemy (suicide, Q24) or off-board (return, Q24); enemy landing with no capture is illegal (clarification D); never chains; flipped kings become pawns and nothing promotes that turn (Q27).
- **forcing:** if `hasStandardCapture(board)` (top-piece test, Q8), only capturing moves (jumps and capturing orthos) are legal, any of them (Q9). Pawns and pawn-topped stacks capture forward only (Q10).

- [ ] **Step 1:** Failing tests for every bullet above, with the exact Q in each title, plus: the website's suicide example (only the jumped pawn dies); the "pushed back after promoting over the rook" example; a 2-stack forced jump that may also suicide-jump 2; the knight-is-safe example (capture onto own piece refused); clarification G's forced continuation into a rook; Q27 stranding; Review Focus #3 (stack near the edge, transient continuation then ending, correct return square).
- [ ] **Step 2:** Run `npx vitest run tests/engine/checkers-*.test.ts` → FAIL.
- [ ] **Step 3:** Implement with a DFS that mutates a scratch board and undoes; `checkersCaptureTargets` reuses the same DFS ignoring forcing/ending rules.
- [ ] **Step 4:** Run → PASS. **Step 5:** Commit `feat(engine): checkers moves, chains, sideways moves, forcing`.

### Task 5: Applying moves

**Files:** Create `src/engine/apply.ts`; Test `tests/engine/apply.test.ts`

**Interfaces — Produces:** `applyRaw(s: GameState, m: Move): { state: GameState; resetsQuiet: boolean }` — applies a move already known to be legal: board changes (captures, stack moves, promotions, flips, return squares, castling rook, di passaggio capture, chess promotion incl. `'P'` flipping `reversed`), castling-rights updates, corner visits (king landing on a1/h1/a8/h8), `diPassaggio` set/cleared. Does not switch turns.

- [ ] **Step 1:** Failing tests: each move kind's board effect; `resetsQuiet` true for any chess pawn move (normal or reversed) and any death incl. suicide (Q2), false for checkers promotions/stacking/flips; corner visit recorded (Q1); di passaggio removes the checker; promotion to `'P'` sets `reversed: true` (Q34).
- [ ] **Step 2–4:** FAIL → implement → PASS. **Step 5:** Commit `feat(engine): apply moves`.

### Task 6: Check, legal chess moves

**Files:** Create `src/engine/check.ts`; Test `tests/engine/check.test.ts`

**Interfaces — Produces:** `isKingAttacked(board: Cell[]): boolean`, `squareAttacked(board: Cell[], sq: Sq): boolean` (a king placed there could be captured), `chessLegalMoves(s: GameState): ChessMove[]`.

- [ ] **Step 1:** Failing tests: Q29 — king attacked by a plain jump, a suicide jump, an off-board jump, a long stack jump, a sideways capture, and only on the second jump of a chain (Review Focus #4); Q30 — putting a piece on the landing square does not end check; a chess move into check is refused; castling refused while in check or through an attacked square; checkmate position from the website ("king can't capture the attacker because he'd move into check").
- [ ] **Step 2–4:** FAIL → implement (pseudo-move, apply on a copy, reject if `isKingAttacked`) → PASS. **Step 5:** Commit `feat(engine): check detection and legal chess moves`.

### Task 7: Turn flow, results, notation — the public engine API

**Files:** Create `src/engine/rules.ts`, `src/engine/notation.ts`, `src/engine/index.ts`; Test `tests/engine/rules.test.ts`, `tests/engine/notation.test.ts`

**Interfaces — Produces:**
```ts
legalMoves(s: GameState): Move[]                 // [] when s.result
applyMove(s: GameState, m: Move): GameState      // throws IllegalMoveError; ortho flips validated separately
movesEqual(a: Move, b: Move): boolean            // ortho compares flips as sets
status(s: GameState): { toMove: Side; inCheck: boolean; mustCapture: boolean; result: Result | null;
                        cornersVisited: number; quietTurns: number }
notate(s: GameState, m: Move): string            // computed against the position before the move
replay(options: GameOptions, moves: Move[]): GameState
```
Turn flow: chess's first turn has two moves (`chessMovesLeft 2 → 1`, still chess); a turn completes when the side changes. At turn completion: `quietTurns = resetThisTurn ? 0 : quietTurns + 1`; repetition key (board without colours — stacks as `p/k` strings — side to move, castling, corners, diPassaggio) counted. Result order after each move: four corners (Q1) → side to move has no legal moves (chess: in check → checkers wins `checkmate`, else draw `stalemate`; checkers → chess wins `no-checkers-moves`) → `quietTurns >= 100` draw `fifty-move` (Q2) → repetition count 3 draw (Q32). No insufficient-material draw (Q31).
Notation (Q3): chess `Ng1-f3`, `e2-e4`, `Bc4xf7`, `O-O`, `O-O-O`, `e7-e8=Q`, `=P↓`; checkers `c6-d5`, stacks prefixed with count `3:c6-e4`, `c8-a6` for double, jumps `c6xe4xg6` with `†` for suicide and `→a0`/`→off` for transient/off-board ends and `(↩d1)` for the return square, ortho `2:c6⇒c4 (flip 2)`.

- [ ] **Step 1:** Failing tests: opening turn takes two chess moves, same piece allowed (Q7); after the opening the side alternates; four-corners win the moment the fourth corner is reached (Q1); 50-move draw at 100 quiet turns with the reset rules (Q2); threefold repetition including stack composition and corners (Q32); no auto draw for king vs two checkers kings (Q31); checkmate and stalemate results; checkers with no legal move loses (incl. Q27 stranded-only); `replay` of a scripted 20-move game equals step-by-step application; `applyMove` throws on an illegal move and on `result` set; notation examples above.
- [ ] **Step 2–4:** FAIL → implement → PASS. **Step 5:** Commit `feat(engine): turn flow, results, notation`.

### Task 8: Board view and input controller

**Files:** Create `src/ui/board-view.ts`, `src/ui/input.ts`, `src/ui/pieces.ts`; Test `tests/ui/input.test.ts`, `tests/ui/board-view.test.ts` (jsdom)

**Interfaces — Produces:**
```ts
// input.ts — pure, no DOM
type Selection =
  | { phase: 'idle' }
  | { phase: 'piece'; from: Sq; count: number | null; candidates: Move[] }
  | { phase: 'chain'; from: Sq; dist: number; dirs: DiagDir[]; candidates: Move[] }   // jump in progress
  | { phase: 'flips'; move: Extract<CheckersMove,{kind:'ortho'}>; kingIndices: number[] }
  | { phase: 'promotion'; from: Sq; to: Sq; options: ChessMove[] };
interface Targets { moveTo: Sq[]; captureTo: Sq[]; orthoTo: Sq[]; offBoard: { edge: Sq; dir: DiagDir | OrthoDir; kind: 'jump' | 'ortho' }[]; canEndChain: boolean; countChoices: number[] }
createController(getState: () => GameState, mySides: Side[]): {
  selection(): Selection; targets(): Targets;
  clickSquare(sq: Sq): Move | null;     // returns a complete move when one is chosen
  chooseCount(n: number): void; endChain(): Move; chooseFlips(idx: number[]): Move;
  choosePromotion(p: 'Q'|'R'|'B'|'N'|'P'): Move; cancel(): void;
}
// board-view.ts
renderBoard(el: SVGSVGElement, s: GameState, opts: { orientation: Side; targets: Targets | null;
  selected: Sq | null; lastMove: Move | null; threatened: Sq[]; showHints: boolean }): void
```
Off-board jump/ortho landings (beyond the ring) are offered as an arrow marker on the ring square where the line leaves the grid. Orientation: `'chess'` = rank 1 at bottom; `'checkers'` = board rotated 180°.

- [ ] **Step 1:** Failing tests: clicking an opponent piece or an empty square does nothing; selecting a stack offers counts; a two-jump chain is built one click at a time and `canEndChain` is true only where ending is legal (forced continuation → false); choosing an ortho target with more kings than needed opens `flips`; promotion opens a picker with 5 options; Review Focus #5 — nothing returns a `Move` until it is complete, and `cancel()` returns to idle; `renderBoard` draws 100 cells, flips orientation, marks targets.
- [ ] **Step 2–4:** FAIL → implement → PASS. **Step 5:** Commit `feat(ui): board view and input controller`.

### Task 9: Firebase layer

**Files:** Create `src/net/firebase-config.ts` (placeholder until Tex pastes his), `src/net/firebase.ts`, `src/net/game-logic.ts`, `src/net/games.ts`; Test `tests/net/game-logic.test.ts`

**Interfaces — Produces:**
```ts
// firebase.ts
isConfigured(): boolean; ensureSignedIn(): Promise<string /* uid */>;
// game-logic.ts — pure
interface Seat { uid: string; name: string }
interface ClockSpec { initialMs: number; incrementMs: number }
interface GameDoc { id: string; status: 'waiting' | 'active' | 'finished'; createdBy: string; createdAtMs: number; updatedAtMs: number;
  seats: { chess: Seat | null; checkers: Seat | null }; options: GameOptions & { clock: ClockSpec | null };
  engineVersion: number; moveCount: number; sideToMove: Side; stateJson: string;
  clock: { remainingMs: { chess: number; checkers: number }; turnStartedAtMs: number | null } | null;
  drawOffer: Side | null; result: Result | null }
newGameDoc(args: { uid: string; name: string; seat: Side | 'both'; options: GameOptions; clock: ClockSpec | null; nowMs: number }): Omit<GameDoc, 'id'>
afterMove(doc: GameDoc, move: Move, nowMs: number): Partial<GameDoc>     // engine apply, clock, status/result
afterJoin(doc: GameDoc, seat: Side, s: Seat, nowMs: number): Partial<GameDoc>
lobbySections(docs: GameDoc[], nowMs: number): { waiting: GameDoc[]; active: GameDoc[]; finished: GameDoc[]; abandoned: GameDoc[] }
remainingNow(doc: GameDoc, nowMs: number): { chess: number; checkers: number } | null
seatsOf(doc: GameDoc, uid: string): Side[]
verifyReplay(doc: GameDoc, moves: Move[]): boolean
// games.ts — thin Firestore wrappers (transactions)
subscribeLobby, subscribeGame, createGame, joinGame, cancelGame, submitMove(id, expectedMoveCount, move),
resign, offerDraw, respondDraw, claimTimeout, undoLast
```
- [ ] **Step 1:** Failing tests for the pure helpers: new doc for each seat choice (`'both'` → `active`); `afterMove` increments `moveCount`, flips `sideToMove`, charges elapsed time only to the mover and adds the increment, keeps chess's opening two moves on one clock turn, sets `finished` + `result` when the engine ends the game; `afterJoin` activates the game and starts the clock; `lobbySections` puts a game with no move in 7 days under abandoned; `verifyReplay` detects a tampered snapshot; Review Focus #1 — `submitMove` rejects a stale `moveCount` (test the guard function `checkExpected(doc, expected)`).
- [ ] **Step 2–4:** FAIL → implement → PASS. **Step 5:** Commit `feat(net): firebase layer and pure game-doc logic`.

### Task 10: Security rules

**Files:** Create `firestore.rules`, `firebase.json`, `tests/rules/firestore.rules.test.ts` (skipped unless `FIRESTORE_EMULATOR_HOST` is set)

Rules (spec §5.4): signed-in read of everything; create only with own uid in a seat, `moveCount 0`, no result; join only an empty seat with own uid; move only by the uid on `sideToMove`, `moveCount + 1`, matching `moves/{moveCount}` created in the same write (`existsAfter`), only state/clock/status/result/drawOffer/updatedAt keys change; meta (resign/draw/timeout) only by seated uids, result only set once; undo only when both seats are the caller, `moveCount - 1` and the move doc deleted; delete only by creator while `waiting`; move docs immutable otherwise.

- [ ] **Step 1:** Tests for each allow and each deny path (stranger cannot move, wrong side cannot move, cannot overwrite a result, cannot take a filled seat, cannot delete an active game).
- [ ] **Step 2:** Try `npx firebase emulators:exec --only firestore "npx vitest run tests/rules"`; if the emulator cannot be downloaded or run here, record that in the README's manual checklist and keep the tests for Tex to run.
- [ ] **Step 3:** Commit `feat: firestore security rules`.

### Task 11: Screens — lobby, game, practice board

**Files:** Create `src/ui/lobby-screen.ts`, `src/ui/game-screen.ts`, `src/ui/name-prompt.ts`, `src/ui/toast.ts`, `src/ui/router.ts`; Modify `src/main.ts`, `src/style.css`; Test `tests/ui/screens.test.ts` (jsdom, light)

Behaviour (spec §4, §6): name prompt on first visit; lobby with New game (Chess / Checkers / Both seats, chess colour, clock preset), sections Waiting / In progress / Finished / Abandoned, Join / Watch / View / Cancel; game screen with board oriented to the viewer (spectators chess-at-bottom + Flip; both-seats flips to side to move), status line (turn, "Chess: 2 moves this turn", check), corner tracker, move list (`notate`), clocks, Offer draw / Accept / Decline, Resign, Undo (both seats only), Hints toggle, toasts for Check / You must capture / game over, an integrity warning when `verifyReplay` fails; `#/practice` runs the same game screen offline against the local engine (both sides, undo) — usable before Firebase is configured.

- [ ] **Step 1:** Tests: Review Focus #2 — with placeholder config the lobby shows "Online play isn't set up yet" and a Practice board link; the game screen in practice mode completes chess's opening two moves and a checkers reply through the controller; Q33 pop-ups appear for check and must-capture; hints toggle hides targets.
- [ ] **Step 2–4:** FAIL → implement → PASS; `npm run build` succeeds.
- [ ] **Step 5:** Commit `feat(ui): lobby, game screen, practice board`.

### Task 12: End-to-end check, README, deploy

**Files:** Modify `README.md`; Create `tests/e2e/two-players.mjs` (optional script: headless Chrome via `playwright-core` with `/usr/bin/google-chrome`, two pages against the Firestore/Auth emulators)

- [ ] **Step 1:** If the emulators run: two browsers create/join a game and play a scripted game covering a chess move, a stack move, a chain, a sideways move; spectator page sees the moves. Otherwise run the practice board in headless Chrome and play the same script.
- [ ] **Step 2:** README: what it is, play link, Firebase setup steps (spec §8), paste-in-rules step, local dev commands, manual security-rules checklist.
- [ ] **Step 3:** Full `npm test` and `npm run build` green; whole-branch review against the spec (every §9 ruling has a named test: `grep -c "Q[0-9]" tests -r`).
- [ ] **Step 4:** Commit, push `main`, confirm the Pages workflow run; ping Tex with what to test.
