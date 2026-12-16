# Hard Bots Think on Your Time — Design

Date: 2026-12-15 · Owner: Tex Bonham · Status: for review

## 1. Intent

Make the two Hard bots (Search and Monte Carlo) stronger in "Play vs computer" by letting them keep thinking while
the player thinks ("pondering"), and by keeping what they learned from one move to the next. Easy and Medium stay
exactly as they are, so their arena calibration holds.

### Goals
- Hard bots keep their search memory between moves of a game: Search keeps its transposition table; Monte Carlo
  keeps the part of its tree below the moves actually played.
- While it is the player's turn, the Hard bot keeps searching in its background worker.
- The arena shows Hard with pondering beating Hard without it at a simulated player think time.

### Non-goals
- Easy and Medium bots; the trained bot (`mctsMoveAsync`); online games (no bots there).
- A settings toggle or a new label: "Hard" stays "Hard".

## 2. Starting point (measured 2026-12-15, cloud container, position after 12 opening moves)

- Hard search: depth 4 in its 3 s, about 63,000 nodes (about 21,000 nodes per second). Its table is thrown away
  after every move, and a full table (400,000 entries) is cleared completely.
- Hard Monte Carlo: about 2,200 iterations in 3 s (about 750 per second); memory grows with the tree. Its tree is
  thrown away after every move.
- The game's worker is created per computer game, but it builds a new bot for every move.

## 3. Design

- **Search memory.** A `SearchTable` the caller may keep across searches. When full it drops its oldest half
  instead of everything, so a long ponder never wipes it.
- **Search pondering.** The bot searches the position the player faces, in 100 ms slices. Whatever the player then
  plays, the positions after it are in the table, so the next search starts about a ply ahead.
- **Monte Carlo memory and pondering.** A session keeps the tree. After its move the tree is re-rooted at the
  position after that move; pondering grows it. When the player moves, the tree re-roots at the position reached,
  found by position up to two plies down (chess's opening double move), and the root safety pruning runs again. A
  position the tree does not reach starts a fresh tree.
- **Worker.** Keeps one bot per game for its life and answers three messages: think, ponder, stop. Pondering runs in
  100 ms slices and yields between them, so the next message is handled within about one slice. Any message stops
  pondering. Limits: 20 s of pondering per player turn; Monte Carlo also stops at 20,000 visits at the kept root.
- **Computer games.** Pondering starts when it becomes the player's turn (Hard only) and stops when the player moves,
  undoes, resigns or leaves, and while the page is hidden.
- **Arena.** `--ponder-ms N` gives the waiting bot N ms of pondering before each opponent move (simulated player
  think time); `--plain a|b` makes that bot behave as today. Bots forget everything between games.

## 4. Calls made without asking (veto any)

1. Search ponders the player's own position rather than a guessed reply: simpler, and it helps whatever the player
   plays (a guessed reply searches deeper, but only when the guess is right).
2. Pondering is on for Hard on every device, phones included: paused while the page is hidden, capped at 20 s per
   turn. No setting.
3. No label change.
4. The arena check runs at a tenth of real time: 300 ms per move and 1,000 ms of pondering (about Hard's 3 s against a
   10 s player think), 20 games each for Search and Monte Carlo.

## 5. Success

Hard with pondering outscores Hard without it in both 20-game matches. If it does not, the numbers go to Tex before
any PR, and Tex decides.

## 6. Risks

- Battery and heat on phones: bounded by the 20 s cap and the hidden-page pause.
- Monte Carlo memory: bounded by the visit cap.
- Hard's strength now depends on how long the player thinks.

## 7. Results (2026-12-15, cloud container, 300 ms per move, 1,000 ms of pondering, 20 games, seed 1)

| Match | Pondering bot | Plain bot | Note |
|---|---|---|---|
| `search:hard` vs `search:hard --plain` | 12 W, 2 D, 6 L (as checkers 10–0–0, as chess 2–2–6) | 6 W, 2 D, 12 L (as checkers 6–2–2, as chess 0–0–10) | Clear gain |
| `mcts:hard` vs `mcts:hard --plain` | 9 W, 2 D, 9 L | 9 W, 2 D, 9 L | Chess won all 18 decisive games: colour decided every game, so the match cannot show a gain |

**Ruling (Tex, 2026-12-16):** ship Search pondering; hold Monte Carlo pondering back (Hard Monte Carlo plays as before
unless built with `keepState: true`), then test it fairly: each version against the same third opponent, Medium
Search. The arena's `--keep a|b` builds a Monte Carlo bot that ponders for that test.

Also found: `playMatch` played every odd-numbered game twice and kept only the second result, doubling arena time
in every earlier strength run. Fixed in this change.

### Fair Monte Carlo test (2026-12-16, same settings, 40 games each, seed 1)

A 4-game pilot showed Medium Search beating plain Hard Monte Carlo 4–0, which leaves no room to show a gain, so the
common opponent is Easy Search.

| Match | Hard Monte Carlo | Easy Search |
|---|---|---|
| plain `mcts:hard` vs `search:easy` | 22 W, 2 D, 16 L (57.5% of points) | 16 W, 2 D, 22 L |
| pondering `mcts:hard --keep` vs `search:easy` | 22 W, 4 D, 14 L (60% of points) | 14 W, 4 D, 22 L |

Two losses became draws: within the noise of 40 games (one standard error is about 8 points). No measurable gain,
so Hard Monte Carlo pondering stays held back.
