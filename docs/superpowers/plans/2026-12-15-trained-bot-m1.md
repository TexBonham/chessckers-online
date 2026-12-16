# Trained Bot M1: Data Pipeline Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Everything the AlphaZero-style bot needs before any real training: the network's view of a position and of
every legal move, a network-guided search, a fixed contract between the TypeScript engine and a PyTorch model shipped
as ONNX, and Node self-play that writes training data Python can read.

**Architecture:** The TypeScript rules engine stays the only rulebook. TypeScript turns positions and legal moves into
tensors; Python only ever sees tensors. The network scores each legal move from per-square features (no fixed action
list). The existing Monte Carlo search gains an asynchronous evaluator so it can wait on the network. Node runs the
model through onnxruntime-node; the browser (M4) will run the same file through onnxruntime-web.

**Tech Stack:** TypeScript, Vitest, tsx, onnxruntime-node; Python 3.11, PyTorch (CPU is enough for M1), onnx, numpy,
pytest.

**Spec:** `docs/superpowers/specs/2026-12-06-self-trained-bot-design.md` (§3 architecture, §4 milestone M1).

## Global Constraints
- One rulebook: no game rule is written in Python. Python reads tensors produced by TypeScript and nothing else.
- Policy = a score per legal move from the engine's own list, softmaxed over that list (spec §3), never a fixed
  action space.
- Value = probability that the side to move wins, the same meaning as the existing `MctsOptions.value` hook.
- Every model file and every self-play record carries `ENGINE_VERSION` (`src/net/game-logic.ts`).
- Seeded runs are deterministic: same model, seed and options give the same game.
- The model format is ONNX so the browser can load it in M4; the M1 dummy model stays under 1 MB and is committed.
- CI runs only the Node tests; they use the committed dummy model and need no Python.

## Assumptions (check before starting)
1. onnxruntime-node installs and runs on the CI runner (Linux x64) and on Tex's machine.
2. The Python code lives in this repo under `train/`, with its own `requirements.txt`; pytest runs where PyTorch is
   installed, not in CI.
3. M1 needs no GPU: the dummy model is tiny and runs on CPU.
4. Self-play is single-process in M1; parallel workers arrive with the training loop in M3.
5. Search evaluates one leaf at a time in M1 (no batching); batching is an M3 speed task.
6. A self-play game starts from the opening. Once the position code exists (position tools design), records also
   accept a start code; M1 only reserves the field.
7. Everything also runs on Windows, where training will happen (spec §5): npm scripts and the self-play CLI avoid
   shell-specific syntax and build paths with `path.join`; Python uses `pathlib`. CI stays on Linux.

## Review Focus
1. **Chess's two-move opening turn:** chess moves twice in a row, so value targets must follow each ply's side to
   move, not alternate. Test in Task 5.
2. **No legal moves:** a finished position must never reach the evaluator, and self-play must stop on it. Test in
   Tasks 3 and 5.
3. **Very long move lists** (big stacks and chains give hundreds of moves): encoding and the ONNX model must accept
   any move count. Test in Tasks 2 and 4 with the position from `tests/engine/fast.test.ts` that has the most moves.
4. **Moves that leave the board:** a jump or sideways move off the board ends on its return square and a suicide on
   its target square; that end square is what the network sees. Test in Task 2.
5. **Capped games:** a game stopped at the ply cap is adjudicated by `evaluate` and the record says so. Test in Task 5.

---

### Task 1: Position planes

**Files:**
- Create: `src/train/planes.ts`
- Test: `tests/train/planes.test.ts`

**Interfaces:**
- Produces: `PLANES: readonly string[]` (plane names in order); `encodePlanes(s: GameState): Float32Array` of length
  `PLANES.length * 100`, value for plane `p` at square `sq` at index `p * 100 + sq`.

Planes, in this order: chess `K Q R B N P` and reversed pawn (1 where the piece stands); checkers stack height,
pawn count and king count (each ÷ 4); top piece is a king; transient ring mask; side to move is chess (whole plane);
chess has two moves left this turn (whole plane); castling king side and queen side (whole planes); corners visited
(1 on each visited corner square); quiet turns ÷ 100 (whole plane); times the current position has occurred ÷ 3
(whole plane, from `s.repetition[positionKey(s)]`); the di passaggio square (1 there).

- [ ] **Step 1: Write the failing tests**
  - `encodePlanes(newGame(...))` has length `PLANES.length * 100`; the `K` plane is 1 only at e1; the ring plane sums
    to 36; side-to-move plane is all 1.
  - A hand-built position (`position({ c3: 'ppk', e1: 'K', a2: 'P!' })` with checkers to move and corners a1 and h8
    visited): height plane at c3 = 0.75, pawn count 0.5, king count 0.25, top-is-king 1; reversed pawn plane 1 at a2;
    side plane all 0; corner plane 1 at a1 and h8 only.
- [ ] **Step 2:** `npx vitest run tests/train/planes.test.ts`. Expected: FAIL, module not found.
- [ ] **Step 3:** Implement `encodePlanes` in `src/train/planes.ts`.
- [ ] **Step 4:** Same command. Expected: PASS.
- [ ] **Step 5:** Commit `feat(train): position planes for the network`.

### Task 2: Move features

**Files:**
- Create: `src/train/move-features.ts`
- Test: `tests/train/move-features.test.ts`

**Interfaces:**
- Consumes: `traceJump` / `traceOrtho` (`src/engine/checkers.ts`).
- Produces:
  - `MOVE_KINDS = ['chess', 'chess-promotion', 'step', 'double', 'jump', 'ortho'] as const`
  - `MOVE_SCALARS = ['lifted', 'distance', 'chain', 'flips'] as const` (each ÷ 12)
  - `interface MoveBatch { count: number; from: Int32Array; to: Int32Array; captured: Float32Array /* count × 100 */;
    kind: Float32Array /* count × MOVE_KINDS.length */; scalars: Float32Array /* count × MOVE_SCALARS.length */ }`
  - `encodeMoves(s: GameState, moves: Move[]): MoveBatch`, rows in the order of `moves`.

`to` is where the moving piece ends: the landing, the return square for a move off the board, the target square for
a suicide. `captured` marks every square whose piece the move removes.

- [ ] **Step 1: Write the failing tests**
  - Chess `e2-e4` from the opening: from = e2, to = e4, kind `chess`, no captures.
  - The off-board rook capture from the 2026-12-15 report (`e6: 'ppk', g4: 'P', h1: 'R'`, jump dist 3 dirs `[3, 2]`):
    to = h1, captured = g4 and h1, kind `jump`, chain = 2/12, lifted = 3/12.
  - A suicide capture: to = the enemy's square.
  - The position with the most legal moves in `tests/engine/fast.test.ts`: `count` equals the number of legal moves
    and every array has the matching length.
- [ ] **Step 2:** `npx vitest run tests/train/move-features.test.ts`. Expected: FAIL, module not found.
- [ ] **Step 3:** Implement `encodeMoves`.
- [ ] **Step 4:** Same command. Expected: PASS.
- [ ] **Step 5:** Commit `feat(train): legal-move features for move scoring`.

### Task 3: An asynchronous evaluator for the Monte Carlo search

**Files:**
- Modify: `src/bot/mcts.ts`
- Test: `tests/bot/mcts-async.test.ts`

**Interfaces:**
- Produces:
  - `interface Evaluation { priors: number[]; value: number }` (`value`: probability the side to move wins)
  - `type Evaluator = (s: GameState, moves: Move[]) => Promise<Evaluation>`
  - `mctsMoveAsync(s: GameState, o: MctsOptions & { evaluate: Evaluator; rootNoise?: { alpha: number; weight: number } }):
    Promise<MctsResult & { legal: Move[]; visits: number[] }>`: one evaluation per expanded leaf, no playouts;
    `visits[i]` is the root visit count of `legal[i]`.
- The synchronous `mctsMove` keeps its behaviour; existing bots and tests are untouched.

- [ ] **Step 1: Write the failing tests**
  - With a stub evaluator built from fixed `prior` and `value` functions, `mctsMoveAsync` with `maxIterations: 200`
    picks the same move as `mctsMove` with the same `prior`, `value`, `playoutDepth: 0`, seed and iterations.
  - Root visits sum to the iteration count.
  - A position with no legal moves never calls the evaluator (the call throws, as `mctsMove` does today).
  - `rootNoise` with a fixed seed changes the root priors deterministically (same seed, same visits).
- [ ] **Step 2:** `npx vitest run tests/bot/mcts-async.test.ts`. Expected: FAIL, export missing.
- [ ] **Step 3:** Implement `mctsMoveAsync`, sharing the tree code with `mctsMove`.
- [ ] **Step 4:** `npx vitest run tests/bot`. Expected: PASS, including the existing bot tests.
- [ ] **Step 5:** Commit `feat(bot): Monte Carlo search with an asynchronous evaluator`.

### Task 4: The network contract, the dummy model and the ONNX round trip

**Files:**
- Create: `train/requirements.txt`, `train/model.py`, `train/export.py`, `train/make_dummy.py`, `train/CONTRACT.md`
- Create: `scripts/train-fixture.ts` (writes `tests/train/fixtures/inputs.json`)
- Create: `src/train/net.ts`
- Create: `models/dummy.onnx`, `tests/train/fixtures/dummy-expected.json` (generated, committed)
- Modify: `package.json` (dev dependency `onnxruntime-node`; script `train:fixture`)
- Test: `tests/train/onnx-roundtrip.test.ts`

**Interfaces:**
- Consumes: `encodePlanes` (Task 1), `encodeMoves` (Task 2), `Evaluation` (Task 3).
- Produces, in `train/CONTRACT.md` and matched by both sides:
  - Inputs: `planes` float32 `[B, C, 10, 10]`; `move_from`, `move_to` int64 `[M]`; `move_captured` float32 `[M, 100]`;
    `move_kind` float32 `[M, K]`; `move_scalars` float32 `[M, S]`; `move_position` int64 `[M]` (which of the B
    positions each move belongs to). `B` and `M` are dynamic.
  - Outputs: `move_logits` float32 `[M]`; `value` float32 `[B]` in `[-1, 1]` for the side to move.
  - Model metadata: `engine_version`, `planes`, `move_kinds`, `move_scalars` (the name lists), checked on load.
- `ChessckersNet(planes: int, kinds: int, scalars: int, width: int, blocks: int)` in `train/model.py`: residual conv
  trunk → per-square features; a move's logit is an MLP over [features at from, features at to, sum of features at
  captured squares, kind, scalars]; value head pools the trunk.
- `loadNet(path: string): Promise<Net>` in `src/train/net.ts`, with `Net.evaluate: Evaluator` (softmax over the
  position's move logits; value mapped to a win probability) and `Net.meta`. Throws if the metadata lists disagree
  with `PLANES`, `MOVE_KINDS`, `MOVE_SCALARS` or `ENGINE_VERSION`.

- [ ] **Step 1:** `npm run train:fixture` writes inputs for three positions: the opening, the 2026-12-15 rook
  position, the most-moves position from Task 2.
- [ ] **Step 2:** `python train/make_dummy.py` (width 16, 1 block, seed 0) writes `models/dummy.onnx` and the
  expected outputs for those inputs. Expected: file under 1 MB.
- [ ] **Step 3: Write the failing test.** Load `models/dummy.onnx` with `loadNet`, run the three fixture positions,
  and compare logits and values with the expected file within 1e-4. Also: a model whose metadata names a different
  plane list is refused with a message naming the mismatch.
- [ ] **Step 4:** `npx vitest run tests/train/onnx-roundtrip.test.ts`. Expected: FAIL, `loadNet` missing.
- [ ] **Step 5:** Implement `loadNet` and the feed packing.
- [ ] **Step 6:** Same command. Expected: PASS.
- [ ] **Step 7:** Commit `feat(train): network contract, dummy ONNX model and Node round trip`.

### Task 5: Self-play records

**Files:**
- Create: `src/train/selfplay.ts`, `scripts/selfplay.ts`
- Modify: `package.json` (script `selfplay`)
- Create: `tests/train/fixtures/selfplay-sample.jsonl` (written by the test run below, committed for Task 6)
- Test: `tests/train/selfplay.test.ts`

**Interfaces:**
- Consumes: `mctsMoveAsync` (Task 3), `Net` (Task 4), `encodePlanes`, `encodeMoves`.
- Produces:
  - `interface PlyRecord { side: Side; planes: string; moves: string; visits: number[]; chosen: number }`
    (`planes` and `moves` are base64 of the Task 1 and Task 2 arrays)
  - `interface SelfPlayRecord { version: 1; engineVersion: number; model: string; seed: number; start: string;
    moves: Move[]; plies: PlyRecord[]; result: Result | null; adjudicated: Side | 'draw' | null }` (`start` is
    `'opening'` or `'custom'`; a position code replaces `'custom'` once codes exist)
  - `playSelfPlayGame(net: Net, o: { seed: number; simulations: number; sampleUntilPly: number; maxPlies: number;
    rootNoise: { alpha: number; weight: number }; start?: GameState }): Promise<SelfPlayRecord>`: samples in
    proportion to visits
    before `sampleUntilPly`, then plays the most-visited move; at `maxPlies` it stops and adjudicates by `evaluate`.
  - CLI: `npm run selfplay -- --model models/dummy.onnx --games 4 --sims 64 --out data/selfplay.jsonl`, one record per
    line (`data/` is git-ignored).

- [ ] **Step 1: Write the failing tests** (dummy model, 16 simulations, `maxPlies: 40`):
  - Replaying `moves` with the engine reaches the recorded result, or a running game at ply 40 when adjudicated.
  - `plies.length === moves.length`; each ply's visits sum to the simulations; `chosen` is the index of the played
    move in that ply's legal list.
  - Plies keep the true side to move: the first two plies of a game are both chess.
  - Same seed, same record; different seed, a different game.
  - From a hand-built mate-in-one (`position()` in `tests/engine/helpers.ts`, passed as `start`), the game ends after
    one ply, the record's `start` is `'custom'`, and the evaluator is never called on the finished position.
- [ ] **Step 2:** `npx vitest run tests/train/selfplay.test.ts`. Expected: FAIL, module missing.
- [ ] **Step 3:** Implement `playSelfPlayGame` and the CLI.
- [ ] **Step 4:** Same command. Expected: PASS. Then `npm run selfplay -- --games 1 --sims 16 --out
  tests/train/fixtures/selfplay-sample.jsonl` to write the Task 6 fixture.
- [ ] **Step 5:** Commit `feat(train): Node self-play with the network`.

### Task 6: Reading self-play data in Python

**Files:**
- Create: `train/dataset.py`
- Test: `train/test_dataset.py`

**Interfaces:**
- Consumes: the `SelfPlayRecord` format (Task 5) and the contract names (Task 4).
- Produces: `load_samples(path: str) -> list[Sample]`, `Sample = (planes: np.ndarray [C, 10, 10], moves: dict of
  arrays matching the contract, policy: np.ndarray [M] (visits ÷ their sum), value: float (+1 / 0 / −1 from that ply's
  side to move; adjudicated games use the adjudicated winner))`.

- [ ] **Step 1: Write the failing test** on `tests/train/fixtures/selfplay-sample.jsonl`: one sample per ply; policy
  sums to 1; plane shape `[len(PLANES), 10, 10]`; the two opening chess plies get the same-signed value; feeding one
  sample through `ChessckersNet` runs without error.
- [ ] **Step 2:** `pytest train/test_dataset.py`. Expected: FAIL, module missing.
- [ ] **Step 3:** Implement `load_samples`.
- [ ] **Step 4:** Same command. Expected: PASS.
- [ ] **Step 5:** Commit `feat(train): Python reader for self-play data`.

M1 is done when a game played in Node with the exported dummy model replays identically (Task 5) and Python reads
it into training samples (Task 6), per spec §4.

---

## After M1 (separate plans, written when M1 lands)

| Milestone | Plan covers | Needs first |
| --- | --- | --- |
| M2 Supervised start | Machine survey (confirm the RTX 5070 Ti with `nvidia-smi`, memory, disk, Python and CUDA versions; OneDrive inactive) and a training folder outside OneDrive; convert arena games (search bot's choices, results) into samples; first real training run; arena gate vs Easy; first balance report | M1 |
| M3 Self-play loop | Parallel self-play workers, batched leaf evaluation, generation gating in the arena; each generation writes a checkpoint and a completion marker, so a reboot resumes from the last finished one; runs until Tex stops it; a status file the supervising session reads | M2 model |
| M4 Browser | onnxruntime-web in the bot worker, lazy model download, "Trained" in Play vs computer, phone timing | a model worth shipping |
| M5 Balance reports | Per-generation stats: win rate by side, game length, use of stacks, suicide, off-board and sideways moves | M3 running |

## Settled (spec §5, 2026-12-15)
Training runs on Tex's Windows machine (RTX 5070 Ti, kept free during runs, nothing stored in OneDrive), supervised by
a Claude session; balance reports at every milestone; training continues until stopped; a slower, stronger
"Hard (Trained)" is fine on phones.
