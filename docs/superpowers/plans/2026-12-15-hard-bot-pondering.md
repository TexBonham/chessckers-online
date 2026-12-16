# Hard Bots Think on Your Time — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Hard Search and Hard Monte Carlo bots keep their memory between moves and keep thinking on the
player's time, proven in the arena.

**Architecture:** Search gets a keepable table and Monte Carlo a keepable tree session; `makeBot` gives only the two
Hard specs that state plus `ponder`/`reset`. The game's worker becomes a host that keeps its bot and ponders in
100 ms slices between messages; the computer game starts and stops pondering around the player's turn. The arena
simulates player think time to measure it.

**Tech Stack:** TypeScript, Vitest (UI tests in jsdom), Web Workers, tsx for the arena script.

**Spec:** `docs/superpowers/specs/2026-12-15-hard-bot-pondering-design.md`

## Global Constraints

- Curly braces on all control flow; no `var`; no ternary `?:` in new or changed code.
- Easy and Medium bots, and `keepState: false` Hard bots, behave exactly as today (existing tests stay green).
- `LEVEL_TIME_MS` stays `{ easy: 300, medium: 1000, hard: 3000 }`.
- Pondering only for `search:hard` and `mcts:hard`.
- Limits: `PONDER_SLICE_MS = 100`, `PONDER_LIMIT_MS = 20_000` per player turn, `PONDER_VISIT_CAP = 20_000`.
- Search table limit stays 400,000 entries; when full, drop the oldest half.
- While iterating, run only the task's test file; end each task with `npx vitest run`, `npx tsc --noEmit -p .` and
  `npm run build`.
- Commit as Tex Bonham, no AI attribution lines.

## Review Focus

1. The player's move ends the game: pondering must stop and no new ponder starts (Task 5).
2. A ponder request for a finished position, or one that throws, must not break the next think (Task 4).
3. The computer plays chess's opening pair: two `move` calls in a row must reuse one tree (Task 2).
4. The page becomes visible while the computer is thinking: no ponder may start until the player's turn (Task 5).
5. Undo back past the kept tree: the next move starts a fresh tree and stays legal (Task 2).

---

### Task 1: Search keeps a table

**Files:** Modify `src/bot/search.ts`; Test `tests/bot/search.test.ts`

**Interfaces:**
- Produces: `export interface TableEntry { depth: number; score: number; flag: number; best: number }` (today's
  `Entry`, renamed); `export class SearchTable { constructor(limit?: number); readonly limit: number; get size(): number;
  get(key: string): TableEntry | undefined; set(key: string, e: TableEntry): void; clear(): void }` (default limit
  `TT_LIMIT` = 400,000; `set` of a new key when `size >= limit` first deletes the oldest `limit / 2` keys in insertion
  order); `SearchOptions.table?: SearchTable` (absent: a fresh table per call, as today). `Searcher` takes the table
  instead of owning a `Map`.

- [ ] **Step 1: Write the failing tests** in a new `describe('kept table')`. `P` is the arena test's position: the
  opening with `legalMoves(s)[3]` then `legalMoves(s)[5]` applied (checkers to move).

```ts
it('lets the search after the reply go deeper on the same node budget', () => {
  const table = new SearchTable();
  const first = searchMove(P, { timeMs: 60_000, seed: 1, maxNodes: 60_000, table });
  const Q = applyMove(P, first.move);
  const kept = searchMove(Q, { timeMs: 60_000, seed: 2, maxNodes: 20_000, table });
  const fresh = searchMove(Q, { timeMs: 60_000, seed: 2, maxNodes: 20_000 });
  expect(kept.depth).toBeGreaterThan(fresh.depth);
});

it('drops its oldest half when full, never everything', () => {
  const table = new SearchTable(1000);
  for (let i = 0; i <= 1000; i++) {
    table.set(`k${i}`, { depth: 1, score: 0, flag: 0, best: 0 });
  }
  expect(table.size).toBe(501);
  expect(table.get('k0')).toBeUndefined();
  expect(table.get('k999')).toBeDefined();
  searchMove(P, { timeMs: 60_000, seed: 1, maxNodes: 20_000, table });
  expect(table.size).toBeGreaterThanOrEqual(500);
  expect(table.size).toBeLessThanOrEqual(1000);
});
```

- [ ] **Step 2:** `npx vitest run tests/bot/search.test.ts` — Expected: FAIL, `SearchTable` is not exported.
- [ ] **Step 3:** Implement `SearchTable`, the `table` option and the eviction in `src/bot/search.ts`.
- [ ] **Step 4:** Same command — Expected: PASS, every older search test included.
- [ ] **Step 5:** Commit `feat(bot): search can keep its table between searches`.

### Task 2: Monte Carlo session

**Files:** Modify `src/bot/mcts.ts`; Test `tests/bot/mcts.test.ts`

**Interfaces:**
- Produces: `export const PONDER_VISIT_CAP = 20_000`; `export interface MctsSession { move(s: GameState, o:
  MctsOptions): MctsResult; ponder(s: GameState, ms: number): void; reset(): void; visitsFor(s: GameState): number }`;
  `export function createMctsSession(o?: { visitCap?: number }): MctsSession`. `mctsMove` is unchanged.
- Rules: a kept node *matches* `s` when its state's `zobrist` equals `zobrist(s)`; look at the kept root and its
  materialised children and grandchildren. `move`: run `planRoot`; if decided, keep the matching child of that move
  (or nothing) and return it. Otherwise reuse the matching node as root (`parent = null`, `move = null`,
  `state = s`, `children` filtered to the candidates with `movesEqual`, `legal = candidates`) or make a fresh
  `rootNode`; iterate exactly as `mctsMove`; keep the chosen child (materialised) as the new root. `ponder`: nothing
  when `s.result !== null`; root = matching node or a fresh root with all legal moves; iterate until `ms` pass or
  the root reaches the visit cap; seeds come from an internal counter. `visitsFor`: the matching node's visits, else 0.

- [ ] **Step 1: Write the failing tests** in a new `describe('session')`, `P` as in Task 1.
  - `'keeps the tree: after a ponder, a reply's position is already visited, and its move continues the tree'`:
    `move(P, { timeMs: 60_000, seed: 1, maxIterations: 200 })`, `s1 = applyMove(P, that move)`,
    `ponder(s1, 300)`; expect `visitsFor(s1) > 0`; find a legal reply `r` with `visitsFor(applyMove(s1, r)) > 0`
    (expect one); `move(s2, { timeMs: 60_000, seed: 2, maxIterations: 50 })` returns 50 iterations and a legal move,
    and `visitsFor(applyMove(s2, thatMove)) > 0`.
  - `'plays chess's opening pair from one tree'` (Review Focus 3): from `newGame`, `move` then `move` again on the
    position after it; before the second call `visitsFor` of that position is `> 0`; both moves legal.
  - `'starts fresh when the tree does not reach the position'` (Review Focus 5): after the moves above,
    `visitsFor(P) === 0` and `move(P, { timeMs: 60_000, seed: 3, maxIterations: 20 })` is legal.
  - `'stops pondering at the visit cap'`: `createMctsSession({ visitCap: 100 })`, `ponder(s1, 60_000)` returns and
    `visitsFor(s1) === 100`.
  - `'still drops moves that let the opponent win at once'`: the `allowsMate` position from the existing test; for
    seeds 0–7 a fresh session runs `ponder(s, 200)` then `move(s, { timeMs: 60_000, seed, maxIterations: 3 })` and
    never returns a move that allows mate.
  - `'reset forgets the tree'`: after a ponder, `reset()` makes `visitsFor(s1) === 0`.
- [ ] **Step 2:** `npx vitest run tests/bot/mcts.test.ts` — Expected: FAIL, `createMctsSession` is not exported.
- [ ] **Step 3:** Implement the session in `src/bot/mcts.ts`.
- [ ] **Step 4:** Same command — Expected: PASS.
- [ ] **Step 5:** Commit `feat(bot): Monte Carlo session keeps its tree and ponders`.

### Task 3: Hard bots and the arena

**Files:** Modify `src/bot/bot.ts`, `src/bot/registry.ts`, `scripts/arena.ts`; Test `tests/bot/arena.test.ts`

**Interfaces:**
- Consumes: `SearchTable`, `SearchOptions.table` (Task 1); `createMctsSession` (Task 2).
- Produces: on `Bot`, `ponder?(s: GameState, ms: number): void` and `reset?(): void`;
  `makeBot(spec: string, o?: { keepState?: boolean }): NamedBot` — `search:hard` and `mcts:hard` with
  `keepState !== false` keep a table or session (search's `ponder` = `searchMove(s, { timeMs: ms, seed: 0, table })`
  when `s.result === null`); every other spec, and `keepState: false`, has no `ponder`/`reset`.
  `MatchOptions.ponderMs?: number` (default 0): in `playGame`, before a bot chooses, the other bot's `ponder` gets
  `ponderMs` on the same position. `playMatch` calls `reset()` on both bots before every game. Arena flags
  `--ponder-ms <n>` (default 0) and `--plain <a|b>` (that bot built with `keepState: false`), both shown in the header.

- [ ] **Step 1: Write the failing tests.**
  - `'only Hard bots keep state and ponder'`: for each spec in the existing list, `typeof bot.ponder === 'function'`
    exactly when it ends in `:hard`; `makeBot('search:hard', { keepState: false }).ponder` is undefined.
  - `'gives the waiting bot ponder time and resets both bots every game'`: two fake bots that play their first legal
    move and record calls; `playMatch(a, b, { games: 2, timeMs: 1, seed: 1, maxMoves: 6, ponderMs: 5 })` gives 2
    resets each, at least one ponder each, and every ponder's state has the *other* bot to move; with `ponderMs`
    left out there are no ponder calls.
- [ ] **Step 2:** `npx vitest run tests/bot/arena.test.ts` — Expected: FAIL.
- [ ] **Step 3:** Implement in `bot.ts`, `registry.ts` and `scripts/arena.ts`.
- [ ] **Step 4:** Same command — Expected: PASS.
- [ ] **Step 5:** Commit `feat(bot): Hard bots keep state and ponder; arena simulates think time`.

### Task 4: Worker host

**Files:** Modify `src/bot/worker.ts`, `tests/ui/computer.test.ts` (move its two worker tests out); Create
`tests/bot/worker.test.ts`

**Interfaces:**
- Consumes: `makeBot` and `Bot.ponder` (Task 3).
- Produces: `type WorkerRequest = ThinkRequest | PonderRequest | StopRequest` with `ThinkRequest { type: 'think';
  id: number; state: GameState; spec: string; timeMs: number; seed: number }`, `PonderRequest { type: 'ponder';
  state: GameState; spec: string }`, `StopRequest { type: 'stop' }`; `ThinkReply` unchanged;
  `export const PONDER_SLICE_MS = 100; export const PONDER_LIMIT_MS = 20_000`;
  `interface HostOptions { sliceMs?: number; limitMs?: number; yieldNow?: () => Promise<void>; now?: () => number }`;
  `interface BotHost { handle(r: WorkerRequest): ThinkReply | null; bot(spec: string): NamedBot; pondering(): boolean;
  ponderDone(): Promise<void> }`; `export function createBotHost(o?: HostOptions): BotHost`. Every request first
  stops any running ponder; `bot(spec)` builds once per spec and keeps it; ponder runs `bot.ponder(state, sliceMs)`
  then `await yieldNow()` until stopped or `limitMs` passed, and only when the bot has `ponder`; an error inside a
  slice ends the loop quietly. `handleThink` is removed; the worker scope uses one host.

- [ ] **Step 1: Write the failing tests** in `tests/bot/worker.test.ts`.
  - The two moved tests, sending `type: 'think'`.
  - `'keeps one bot per spec'`: `host.bot('search:hard') === host.bot('search:hard')`.
  - `'ponders a Hard bot until the next message, then answers it'`: `sliceMs: 5`; after a ponder request
    `pondering()` is true; a think request returns a legal move, and after `ponderDone()` `pondering()` is false.
  - `'does not ponder Easy or Medium'`: a ponder request for `search:medium` leaves `pondering()` false.
  - `'stops pondering at the limit'`: `sliceMs: 5, limitMs: 30`; `ponderDone()` resolves on its own.
  - `'survives a ponder of a finished position'` (Review Focus 2): ponder a checkmated position, then a think on a
    live one returns a legal move.
- [ ] **Step 2:** `npx vitest run tests/bot/worker.test.ts` — Expected: FAIL, `createBotHost` is not exported.
- [ ] **Step 3:** Implement the host in `src/bot/worker.ts`.
- [ ] **Step 4:** Same command — Expected: PASS.
- [ ] **Step 5:** Commit `feat(bot): the worker keeps its bot and ponders between messages`.

### Task 5: Computer games ponder on the player's turn

**Files:** Modify `src/ui/computer-source.ts`; Test `tests/ui/computer.test.ts`

**Interfaces:**
- Consumes: the `WorkerRequest` messages (Task 4).
- Produces: `export interface Ponderer { start(s: GameState): void; stop(): void }`; `ComputerOptions.ponder?:
  Ponderer`, used only when `level === 'hard'`; by default (no `think` given, level `hard`) the game's worker
  supplies it. `stop()` runs on every player move (before anything else), before the computer thinks, on resign and
  on leaving, and when the page is hidden. `start(current())` runs whenever it becomes the player's turn in an
  unfinished game and the computer is not thinking: after the computer's reply, after the player's first opening
  chess move, after undo, and when the page shows again. One `visibilitychange` listener, removed on leaving.

- [ ] **Step 1: Write the failing tests** with a fake `Ponderer` that records `start` (with the state) and `stop`.
  - `'Hard ponders on the player's turn and stops before replying'`: player checkers; after the computer's opening
    pair the last call is `start` with checkers to move; after a submit, a `stop` comes before the next `start`.
  - `'ponders again after the player's first opening chess move'`: player chess; after the first move, `start` with
    chess still to move.
  - `'never ponders below Hard'`: level `medium` with the fake gives no calls.
  - `'pauses while the page is hidden and resumes when it shows'`, and (Review Focus 4) shows no `start` while the
    computer is still thinking (a `think` that has not resolved).
  - `'stops on resign and on leaving'`; `'undo ponders the position taken back to'`.
  - `'a move that ends the game stops pondering and starts no more'` (Review Focus 1): from a position where the
    player mates in one.
- [ ] **Step 2:** `npx vitest run tests/ui/computer.test.ts` — Expected: FAIL.
- [ ] **Step 3:** Implement in `src/ui/computer-source.ts`.
- [ ] **Step 4:** Same command — Expected: PASS.
- [ ] **Step 5:** Commit `feat(ui): Hard computer games think on the player's time`.

### Task 6: Measure and record

**Files:** Modify the spec (new section 7, Results) and `docs/cost-log.md`

- [ ] **Step 1:** Run, both at once:
  `npm run arena -- --a search:hard --b search:hard --plain b --games 20 --time 300 --ponder-ms 1000 --out arena-results/ponder-search`
  and the same with `mcts:hard` and `--out arena-results/ponder-mcts`.
  Expected: each prints a result line for a and b.
- [ ] **Step 2: Gate.** If `a` does not outscore `b` in both matches, stop and report the numbers to Tex.
- [ ] **Step 3:** Write both results into the spec's section 7; add the cost-log row; final `npx vitest run`,
  `npx tsc --noEmit -p .`, `npm run build`.
- [ ] **Step 4:** Commit `docs: pondering arena results and cost log`, then a PR.
