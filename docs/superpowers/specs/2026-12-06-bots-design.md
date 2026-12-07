# Computer Opponents (Search bot + Monte Carlo bot) — Design

Date: 2026-12-06 · Owner: Tex Bonham · Status: draft for approval

## 1. Intent

The designers asked for a bot. Tex chose to build two different kinds side by side:

- a **search bot** (looks a few moves ahead, scores positions with the designers' point values), and
- a **Monte Carlo bot** (plays many short games from each candidate move and picks the one that does best).

They serve two purposes (Claude's assumption, confirm or correct):

1. **An opponent** for new players and for practising alone.
2. **Balance data** for the designers: bot-vs-bot matches report how often chess and checkers win.

Both also become the yardsticks and training partners for the self-trained bot planned separately
(`2026-12-06-self-trained-bot-design.md`).

### Goals
- "Play vs computer": choose the bot (Search or Monte Carlo), a difficulty (Easy / Medium / Hard) and your side.
- Bots only ever play legal moves (they choose from the engine's legal-move list).
- The board stays responsive while a bot thinks (bots run in a Web Worker).
- A bot-vs-bot **arena** that runs matches from the command line and reports win rates by bot and by side.

### Non-goals (this round)
- Bots as seats in online games (possible later: the creator's browser would play the bot's moves).
- Server-side bots, opening books, endgame tables.
- Changing any rule or the online game format.

### Anti-goals
- A bot that freezes the page or takes longer than its time limit.
- A bot that blunders the obvious: missing a one-move win (checkmate, fourth corner, capturing the last checker)
  or leaving its queen/king-capture open when a safe move exists, at Medium and Hard.
- Speed work that changes rule behaviour. The existing 194 engine tests must keep passing untouched.

## 2. Constraints

- **Engine speed today:** ~0.5 ms to list legal moves and ~0.9 ms to apply a move in a mid-game position
  (measured 2026-12-06): about 1,000 positions a second. `applyMove` validates against the legal-move list and then
  computes the next side's legal moves again to score the result, and every check test clones the whole state.
  Search needs roughly 10–20× that.
- Runs in the browser (desktop and phone) and in Node (arena). No new services.
- Same repo and stack: TypeScript, Vite, Vitest. The bot code lives in `src/bot/`; the engine stays the single
  source of rules.

## 3. Approaches considered (Tex chose options 2 and 3)

| Option | Verdict |
| --- | --- |
| 1. Greedy one-move bot | Kept as the **Easy** level and as the Monte Carlo bot's playout policy. |
| 2. Search bot (alpha-beta) | **Chosen.** |
| 3. Monte Carlo tree search | **Chosen**, with greedy playouts and an evaluation cut-off (pure random playouts are too long and noisy here: in the engine's random-playout test many games pass 160 moves without ending). |
| 4. Self-trained (AlphaZero-style) | Planned separately; reuses this round's arena, evaluation and MCTS code. |
| 5. Claude as opponent | Not now (needs a server for the API key, costs per move, slow, weak tactically). |

## 4. Design

### 4.1 Engine fast path (`src/engine/fast.ts`)
A search-oriented layer beside the existing API, built from the same move generators:
- `fastLegalMoves(s)`: like `legalMoves`, but the chess check test applies the move to a **board copy only**
  instead of cloning the whole state (the repetition history grows every turn and dominates the cost).
- `fastApply(s, m)`: applies a move known to be legal, keeps turn order, the quiet count and corners, and
  **skips** re-validation, the repetition map and end-of-game scoring.
- `fastResult(s, legal)`: game end for search purposes (no legal moves → mate / stalemate / no-checkers-moves; four
  corners; fifty-move), given the legal list the caller already has.
- A cheap position hash (Zobrist) for the transposition table and for repetition inside a search path.
- Agreement tests: on thousands of positions from random playouts, `fastLegalMoves` equals `legalMoves` and
  `fastApply` leaves the same board/turn/corners/quiet count as `applyMove`.
- Target: ≥ 10,000 apply+generate cycles per second in Node on a mid-game position (benchmark script).

`chessLegalMoves` may switch to the board-only check test too (same answers, the shared tests prove it), which also
speeds up the live site.

### 4.2 Evaluation (`src/bot/evaluate.ts`) — shared by both bots
Score from chess's point of view (positive = good for chess), in "points":
- **Material:** chess P 1, N 3, B 3, R 5, Q 9 (the king is always present, so it is not counted); checkers pawn 1,
  king 2, +0.5 for each extra piece of stack height (the strategy guide's numbers).
- **Threats:** pieces the side to move could capture next turn count partly against their owner.
- **Four corners:** a bonus per corner the chess king has visited, growing with each.
- **Checkers progress:** small bonus for pawns nearer chess's back rank; stranded all-pawn stacks count as nearly nothing.
- **Terminal:** win/loss = ±10,000 (sooner wins score higher), draw = 0.
Weights are named constants so the arena can tune them.

### 4.3 Search bot (`src/bot/search.ts`)
Negamax alpha-beta with iterative deepening until the time limit, a transposition table, move ordering (captures
by value, promotions, checks first), and a short capture-only extension at the leaves so it doesn't stop mid-exchange.
Chess's two-move opening turn is handled (the side doesn't change after the first move, so the score isn't negated).

### 4.4 Monte Carlo bot (`src/bot/mcts.ts`)
UCT tree search with time-limited iterations. Each playout uses the greedy policy (best one-move evaluation, with a
little randomness) for up to 12 moves, then the evaluation is squashed to a 0–1 win estimate. The tree code takes
the playout and prior as pluggable functions so the self-trained bot can reuse it with a neural network.

### 4.5 Difficulty
| Level | Search bot | Monte Carlo bot |
| --- | --- | --- |
| Easy | greedy one-move, picks randomly among near-best moves | 0.3 s |
| Medium | 1 s | 1 s |
| Hard | 3 s | 3 s |

### 4.6 Running in the browser
`src/bot/worker.ts` runs a bot in a Web Worker: send the position, bot, level and a seed; receive the move.
"Computer is thinking…" shows meanwhile; the human's input is locked until the move arrives.

### 4.7 Play vs computer (UI)
- Lobby: a **Play vs computer** panel (bot, difficulty, your side). Practice board stays as it is.
- Route `#/computer?bot=search&level=medium&side=chess`, local only (no Firebase), with Undo (takes back your move and
  the bot's reply).
- Reuses the game screen through a new `GameSource` (like the practice board's).

### 4.8 Arena (`scripts/arena.ts`, `npm run arena`)
`npm run arena -- --a search:medium --b mcts:medium --games 20` plays both bots on both sides with fixed seeds,
caps games at 300 moves (scored as a draw), and prints:
- win/draw/loss per bot and per side, average game length;
- an overall chess-vs-checkers win rate (the designers' balance number);
- every game's move list as JSON for replay.

## 5. Testing
- Fast path agrees with the rules engine (above); all existing tests still pass.
- Both bots: always return a legal move (property test over random positions, both sides, including stacks,
  chains and the opening double move); deterministic for a given seed; respect the time limit (+ small margin).
- Tactics: take a one-move win (mate, fourth corner, last checker); don't leave the queen capturable when a safe move
  exists (Medium); find a two-jump chain that wins material.
- Strength (arena, 20 games, 0.5 s per move): Search beats Easy in ≥ 80% of games; Monte Carlo beats Easy in ≥ 70%.
  Search vs Monte Carlo is reported, not gated.
- Worker round-trip tested lightly; Play vs computer covered by a UI test like the practice board's.

## 6. Left to the builder
Evaluation weights within the stated terms, TT size, playout length tuning, UCT constant, worker plumbing details,
and the exact arena output format.
