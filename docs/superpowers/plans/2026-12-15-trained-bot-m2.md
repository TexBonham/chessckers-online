# Trained Bot M2: Supervised Start Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Status:** approved by Tex on 2026-12-15 (revision 2, option A for the climb, stage commits pushed to `trained-bot-m2`).

**Goal:** The first real model. Train it to copy the search bot: the policy target is the search's choice and the
value target is the game's result. Then show in the arena that it reliably beats Easy, and write the first balance
report from the games played along the way. **Then climb (Tex, 2026-12-15):** repeat the gate at each difficulty
level (Medium, then Hard) and keep training until the model beats `search:hard`, the strongest bot today, or until
Tex stops it.

**Architecture:** Node plays search-bot games and writes them in the M1 record format, so the Python reader barely
changes. Many Node processes run in parallel, each appending to its own shard. Python packs the shards into compact
arrays, trains on the GPU, and exports ONNX through the M1 contract. The arena gains a `trained:` bot that runs the
model through the M1 PUCT search. Every long stage runs as a separate process that writes progress and a completion
marker and resumes after a restart.

**Tech Stack:** TypeScript, Vitest, tsx, onnxruntime-node (CPU, in the arena); Python 3.12, PyTorch 2.15 + CUDA 13.2,
numpy, pytest.

**Spec:** `docs/superpowers/specs/2026-12-06-self-trained-bot-design.md` (§4 M2, §5, §6). **Builds on:** M1, PR #9.

## Measured on this machine (2026-12-15)

| What | Result |
| --- | --- |
| Machine | DESKTOP-M6EF151: RTX 5070 Ti 16 GB, Ryzen 7 9800X3D (8 cores / 16 threads), 62 GB memory, 308 GB free |
| Setup (`AITRAIN\setup.ps1`) | all OK: 377 game tests pass (11 skipped), 3 pytest pass, torch 2.15.0+cu132, GPU matches CPU to 4.5e-8 |
| Training speed (synthetic, width 64, 6 blocks) | ~44,600 positions/s, 813 MiB of GPU memory |
| Search self-play, depth 2 | ~1.6 s per game (~15–50 ms per ply) |
| Search self-play, depth 3 (Medium's cap) | ~6 s per game (63–89 ms per ply on average, slowest ply 0.9 s) |
| Search self-play, depth 4 | ~57 s per game (0.5–0.9 s per ply on average, slowest ply 13.5 s) |
| Depth `search:hard` reaches in its 3 s, over 36 positions | 1: 1×, 3: 6×, 4: 11×, 5: 9×, 6: 9× (median 5) |

At depth 3 with 14 processes, 10,000 games take about 1.5–2 hours and give about 800,000 positions. One epoch over
those positions takes well under a minute on the GPU, so the bottleneck is game generation, not training.

## Settled decisions (Tex, 2026-12-15: all six recommendations accepted)

1. **Teacher strength: fixed depth 3, no time limit (recommended)**, or depth 4. Depth 3 is Medium's own cap,
   which should be well above Easy. A fixed depth makes runs reproducible and keeps 14 parallel processes from
   weakening each other the way a time limit would. Depth 4 is ~10× slower (~12 hours for 10,000 games).
2. **Policy target: one-hot on the search's choice (recommended)**, or a soft target from the search's root scores.
   Alpha-beta proves only that the other moves are worse; it does not score them exactly, because they come back as
   bounds. A softmax over those bounds would teach wrong preferences. The one-hot target is written as one visit on
   the chosen move, which the M1 record format already allows.
3. **Variety: the first few plies of each game are played by Easy (recommended)**, using a random count from 0 to 8
   per game. Each of those plies still records the teacher's choice as its target. Without this, depth-3 self-play
   from the same opening repeats the same few lines (the search shuffles only exact ties).
4. **Gate: ≥ 70% score (win = 1, draw = ½) over 100 games, and ≥ 50% as each side (recommended)**, against both
   `search:easy` and `mcts:easy`. The trained bot searches 200 simulations per move. Reported but not gated: policy
   only (0 simulations), and the same 200-simulation bot against `search:medium`.
5. **Data and run files live in `AITRAIN\runs\m2\` (recommended)**, outside the repo, so a re-clone or `git clean`
   cannot touch them. The trained model is not committed in M2; shipping one is an M4 decision.
6. **Branch: `trained-bot-m2` cut from `trained-bot-m1` (recommended)**, because PR #9 is still open. The M2 PR targets
   `main` after #9 merges with a merge commit, so the M2 diff shows only M2.

7. **The ladder (Tex):** after the Easy gate passes, gate again at Medium, then Hard. Stop when the model beats
   `search:hard`, or when Tex stops it.

## Open decision: how to climb past Easy (recommendation first)

Copying a teacher gets a model close to the teacher's strength. Its own search adds a little, but rarely enough to
beat a bot stronger than the teacher. Hard searches to depth 5 at the median (table above), and a depth-5 teacher is
several times slower than depth 4: days per 10,000 games. So copying alone is unlikely to reach Hard.

- **A. Medium by copying a stronger teacher, Hard by self-play generations (recommended).**
  - Medium: first gate the Easy model against Medium, which costs nothing. If it fails, add ~5,000 depth-4 teacher
    games (~6 hours) and retrain, starting from the current model's weights.
  - Hard: the model plays itself with 400-simulation searches, and its visit counts become the next policy targets.
    That is the spec's M3 method, and the only one here with no ceiling at the teacher. Tasks 9–10 bring the core of
    M3 into this plan, so the climb keeps going unattended instead of stopping for a separate plan.
- **B. Teachers only: depth 4 for Medium, depth 5 for Hard.** No new code beyond Tasks 0–8, but each depth-5 batch
  takes days, and it probably stalls below Hard.
- **C. Self-play straight after Easy, for both rungs.** One mechanism, but slower to reach Medium than a single
  depth-4 batch.

The rest of this revision is written for **A**.
1. Medium-strength play is enough to teach a model that beats Easy. If the gate fails, the fallback is more data or a
   depth-4 top-up, not a change of method (see Task 7).
2. Game results from depth-3 self-play are a usable value target even if one side wins most games. (In the four timing
   games checkers won three. The balance report in Task 8 measures this properly.)
3. Games are capped at 300 plies and adjudicated by `evaluate` with the M1 margin, as self-play already does.
4. Packed planes are stored as float16 to fit 800k positions in memory (~4 KB each instead of ~8 KB). Every plane value
   (k/4, k/100, k/3, 0/1) rounds to within 5e-4, which is harmless for training; inference still feeds float32.
5. Model size stays at the M1 default, width 64 and 6 blocks (about 2 MB as ONNX, well under the 10 MB browser target).
6. The arena runs the model on the CPU through onnxruntime-node, one position per evaluation (batching is an M3 task).
   At ~1–2 ms per evaluation, 200 simulations take about 0.3 s per move.
7. `Bot` stays synchronous for the browser worker. Trained bots are a separate `AsyncBot` made by an async factory,
   because loading a model reads a file.
8. Long runs are started with `Start-Process` so they keep going when the Claude Code session ends. Tex pauses Windows
   Update before each run.
9. Execution is inline in this session, task by task, as in M1. No subagents.
10. No `CLAUDE.md` files are added. The repo has none, and the plans plus `train/CONTRACT.md` serve that role. Say if
    you want them.
11. Commits are authored as `Tex Bonham <bo1750te0130@gmail.com>`, with no AI attribution, and none is made without your
    review.
12. A rung passes on the same rule as Easy (≥ 70% score over 100 games, ≥ 50% as each side), against both
    `search:<level>` and `mcts:<level>`. The climb ends as soon as the model passes against `search:hard`, whatever
    `mcts:hard` scores (its result is reported).
13. Self-play settings for the Hard rung start at the usual AlphaZero values: 400 simulations, moves sampled for the
    first 30 plies, root noise α 0.3 / weight 0.25, and 2,000 games per generation (~2 hours with 14 processes at
    ~1.5 ms per evaluation). Each round trains on the last 4 generations plus 20% teacher positions. A candidate
    replaces the current model if it scores ≥ 55% over 100 games against it.
14. Self-play evaluates one position at a time on the CPU (batching on the GPU stays a later speed task). This is fast
    enough here, because 14 processes keep the CPU busy.
    **Changed during the run (2026-12-16, Tex's go-ahead):** the first depth-4 round packed depth-3 and depth-4 games
    at equal weight, so the larger depth-3 set drowned out the new games. That candidate scored 54% against `m2` and
    was not adopted. The teacher round now trains on the depth-4 games, with the depth-3 games as a 20% mix
    (`packSources` in `src/train/ladder.ts`), and was rerun from the 5,000 games already played. Self-play measured
    ~120 games/h at 400 simulations (~17 h for 2,000 games), not ~2 h, so the ladder now runs 200 simulations and
    1,000 games per generation.
    **Changed again (2026-12-17, Tex's go-ahead):** the reweighted candidate beat `m2` 55% head to head (adopted) but
    scored 34.5% against `search:medium` to `m2`'s 43.5%, so a 100-game head-to-head did not track the target. The
    candidate match is gone: after training, the candidate plays the rung gate, and becomes the best model if it passes
    the rung or scores strictly higher against `search:<rung>` than the best model did at its own latest gate on that
    rung (`bestSearchScore`). `m2` was put back as the best model for generation 2's training.
    **Rules update (2026-12-20, Tex's go-ahead):** after generation 16, main's chain-capture fixes were merged in
    (engine version 4). Under them a checkers chain can go on past the ring, so it threatens more squares and some chess
    moves became illegal; 53% of the old games reach such a position. The old records were carried over
    (`npm run carry-over`): 14,100 of 30,000 games had every ply unchanged and were kept as engine version 4; the
    originals stay in `*-engine1` folders, and the depth-3 teacher games moved to `runs\ladder\teacher-d3`. `gen-010`
    (best, 56.5% under the old rules) was restamped and re-gated under the new rules as generation 17, a gate-only
    round, so the bar it sets is measured by the same rules as the candidates after it.

    **Training from scratch (2026-12-20, Tex's go-ahead):** a test network trained from scratch for 12 epochs on every
    game (`runs\bignet`) beat the warm-started `gen-010` by 7 points on an idle gate (60.5% against 53.5%). A wider
    and deeper network (96x8) did no better and was 1.6 times slower per game, so the network stays 64x6. From
    generation 20 on, the ladder runs with `warmStart: false`, `window: 99` (every generation), 12 epochs and a
    learning rate of 0.002. Generation 19, still warm-started, then scored 63%, so the evidence is close; each
    candidate still has to beat the best model's gate score to be adopted. Gate scores rise sharply on a busy machine (gen-010: 53.5% idle, 73% loaded), because
    `search:medium` stops deepening when its time runs out; gates are only compared when run under the same load.

    **Hard gate with think time (2026-12-20, Tex's go-ahead):** in the game, Hard Search keeps its search between moves
    and ponders during the player's turn. The Hard rung's gates now give it 3 s of pondering before each of the trained
    bot's moves (`hardGatePonderMs: 3000`), so passing means beating Hard roughly as players meet it. Hard Monte Carlo
    does not ponder in the game, so it does not ponder in the gate either.
    **Training data in main memory (2026-12-21, Tex's go-ahead):** the trainer used to hold every packed position
    on the graphics card (16 GB). Past about 14 GB of data the card filled up: gen 23 trained at 1,308 s per epoch,
    against 41 s for gen 22, and gen 25 was just as slow. `PackedDataset` now keeps the data in main memory and sends
    each batch to the card. Batches are the same, so training is the same; gathering costs about 1 ms per batch.
    **Hard gate at matched thinking time (2026-12-23, Tex's go-ahead; plan `2026-12-23-hard-gate-matched-time.md`):**
    on an idle machine, gen-026 scored 24% against `search:hard` at 200 simulations and 67.5% at 2,000 (chess 62%,
    checkers 73%). With 8 games at once the trained bot takes about 0.6 s per move at 200 simulations and about 6 s at
    2,000, roughly Hard Search's 3 s of thinking plus 3 s of pondering. Alone on the idle machine it takes 0.09 s and
    0.84 s. The Hard gate now plays the trained bot at 2,000 simulations (`gateSims: 2000`; self-play stays at 200).
    gen-026's test used the gate's own arguments, so it was entered as gen-026's Hard gate, and candidates are measured
    against 67.5%. `mcts:hard` now plays only after a `search:hard` pass (`skipGate`), saving about an hour per failing
    generation. A 96x8 network trained on gen 29's data scored 24.5% at 200 simulations, against 16.5% for 64x6 on the
    same data; the network stays 64x6 for now.
    **Climbing on after the goal (2026-12-23, Tex: "keep it running even after 70%, until i stop"):** with
    `keepClimbing: true` in `config.json` the climb trains on at Hard after a pass instead of finishing. Once the best
    model has passed, a candidate replaces it only if it also passes and scores strictly higher against `search:hard`,
    so the best model always meets the goal. Each new best is logged as `PASSED the hard gate with gen-NNN`.
15. Reports go out when a rung passes, when the climb stops, or on a blocker. Between those, the status file
    `runs\ladder\STATUS.md` always shows the current state.

## Global Constraints
- One rulebook: Python never sees a game rule (M1 constraint, unchanged).
- Teacher records use the M1 `SelfPlayRecord` format, version 1, so `train/dataset.py` reads them unchanged.
- Every long-running stage (generation, packing, training, arena) writes `progress.json` while it runs and a `DONE`
  marker when it finishes. Re-running the same command resumes from the last completed unit (a game, a shard, an
  epoch) and never duplicates or loses one.
- Seeded runs are deterministic. A resumed run produces the same data as an uninterrupted one.
- CI still runs only the Node tests, with no Python, GPU or trained model needed.
- Code style: braces on all control flow, no `var`, no `?:`; every case tested, including edges.

## Review Focus
1. **Resume correctness:** a run killed mid-write leaves a partial last line, which must be dropped and replayed, never
   kept, skipped or written twice. Tests in Tasks 1, 2 and 4.
2. **Target alignment:** in an Easy-played opening ply, `visits` marks the teacher's move while `chosen` marks the move
   actually played. Mixing these up would train on Easy's moves. Tests in Tasks 1 and 3.
3. **Per-position softmax:** the policy loss is a softmax over each position's own legal moves (`move_position`), not
   over the whole batch. A position with one legal move contributes zero policy loss. Tests in Task 4.
4. **Train/validation split by game:** positions from the same game never land on both sides. Test in Task 3.
5. **Chess's two-move turn:** the side to move and the value sign follow each ply, as in M1. Tests in Tasks 1 and 3.

---

### Task 0: Branch and corrections

**Files:**
- Modify: `docs/superpowers/specs/2026-12-06-self-trained-bot-design.md` (§5 item 1, §6 OneDrive)
- Modify: `docs/superpowers/plans/2026-12-15-trained-bot-m1.md` ("After M1" and "Settled" GPU name)

- [x] **Step 1:** `git switch -c trained-bot-m2 trained-bot-m1`; `git config user.name "Tex Bonham"`; `git config user.email bo1750te0130@gmail.com`.
- [x] **Step 2:** Spec §5.1 becomes: DESKTOP-M6EF151 with an RTX 5070 Ti 16 GB (confirmed with `nvidia-smi` on
  2026-12-15), replacing "RTX 5080 Ti" and "the one that ran the MultiplayerStrategyGame self-play harness". Spec §6
  OneDrive: on this machine OneDrive is not running and the Desktop is local, and the training files sit in
  `AITRAIN\runs`. Make the same GPU fix in the M1 plan's two mentions.
- [x] **Step 3:** Commit `docs: training machine is DESKTOP-M6EF151 with an RTX 5070 Ti`.

### Task 1: Teacher games

**Files:**
- Create: `src/train/teacher.ts`, `scripts/teacher.ts`
- Modify: `package.json` (script `teacher`), `train/CONTRACT.md` (section "Teacher records")
- Create: `tests/train/fixtures/teacher-sample.jsonl` (written in Step 4, committed for Task 3)
- Test: `tests/train/teacher.test.ts`

**Interfaces:**
- Consumes: `searchMove` (`src/bot/search.ts`), `greedyMove` and Easy's slack (`src/bot/bot.ts`, `registry.ts`),
  `encodePlanes`, `encodeMoves`, the record blobs and `adjudicate` from `src/train/selfplay.ts` (exported for reuse).
- Produces:
  - `playTeacherGame(o: { seed: number; depth: number; maxPlies: number; easyPliesMax: number; start?: GameState }):
    SelfPlayRecord`. The game opens with `n` plies played by Easy (`n` drawn from the seed in `0..easyPliesMax`), and
    the teacher plays the rest. Every ply records `visits` = 1 on the teacher's move and 0 elsewhere, and `chosen` =
    the index of the move played. `model` is `search-depth-<depth>`.
  - `resumePoint(text: string): { complete: number; keep: string }`: how many whole records a shard holds, and the
    text with any partial last line removed.
  - CLI: `npm run teacher -- --out <shard.jsonl> --games N --seed S [--depth 3] [--max-plies 300] [--easy-plies 8]`.
    Game `i` uses seed `S + i`. On start it truncates a partial last line and continues from game `complete`. It
    rewrites `<shard>.progress.json` after each game (games done, plies, average seconds per game), and writes
    `<shard>.done` when it reaches N.

- [x] **Step 1: Write the failing tests** (depth 2, `maxPlies: 40` to keep them fast):
  - Replaying `moves` reaches the recorded result, or a running game when adjudicated. `plies.length === moves.length`.
  - Each ply's `visits` has exactly one 1 and sums to 1. On teacher plies `chosen` is that index. On the Easy plies
    `chosen` is the move Easy played, and `visits` still marks `searchMove`'s answer for that position.
  - The number of Easy plies is between 0 and `easyPliesMax` and is the same for the same seed. With `easyPliesMax: 0`
    no ply is Easy's.
  - The first two plies of a game are both chess.
  - Same seed, identical record. A different seed gives a different game.
  - From a mate-in-one `start`, one ply, `start: 'custom'`, and the result is a win for the mover.
  - `resumePoint`: an empty file → 0; three whole lines → 3, text unchanged; three whole lines plus a partial fourth
    → 3, partial line removed; a final line missing only its newline counts as partial; blank lines are ignored.
- [x] **Step 2:** `npx vitest run tests/train/teacher.test.ts`. Expected: FAIL, module missing.
- [x] **Step 3:** Implement. Export `blob` and `adjudicate` from `selfplay.ts` instead of copying them.
- [x] **Step 4:** Same command. Expected: PASS. Then
  `npm run teacher -- --out tests/train/fixtures/teacher-sample.jsonl --games 3 --depth 2 --max-plies 40`.
- [x] **Step 5:** Kill-and-resume check by hand: start a 6-game run, stop it mid-game, run the same command again, and
  confirm 6 records with seeds S..S+5 in order, identical to a clean 6-game run (`diff`).
- [x] **Step 6:** Commit `feat(train): teacher games from the search bot`.

### Task 2: Parallel generation that survives restarts

**Files:**
- Create: `scripts/teacher-run.ts`, `src/train/run-status.ts`
- Modify: `package.json` (script `teacher:run`)
- Test: `tests/train/run-status.test.ts`

**Interfaces:**
- Produces:
  - CLI: `npm run teacher:run -- --dir <run dir> --games 10000 --workers 14 [--depth 3] [--seed 1]`. It splits the
    games into `workers` shards with disjoint seed ranges (shard `k` gets games `k·per .. (k+1)·per − 1`), starts one
    `npm run teacher` child per unfinished shard, writes `<dir>/progress.json` every 30 s (games done, games per
    hour, estimated time left, shards finished), and writes `<dir>/DONE` when every shard is done. Running the same
    command again resumes. A shard that already has its `.done` file is skipped.
  - `shardPlan(games: number, workers: number, seed: number): { file: string; games: number; seed: number }[]` and
    `summarise(shards: ShardProgress[], startedAt: number, now: number): RunProgress`.
- Started detached from PowerShell:
  `Start-Process npm.cmd -ArgumentList 'run','teacher:run','--','--dir','..\runs\m2\teacher', ...`
  `-WorkingDirectory <repo> -WindowStyle Minimized`. The exact launch line goes in `train/RUNBOOK.md` (Task 8).

- [x] **Step 1: Write the failing tests:** `shardPlan` covers every game exactly once with no seed shared between
  shards, including games not divisible by workers (10 games, 3 workers → 4/3/3), more workers than games (2 games,
  4 workers → two shards of one game each, no empty shards), and one worker. `summarise` handles zero games done (no
  rate, no estimate), a partial run, and all shards done.
- [x] **Step 2:** `npx vitest run tests/train/run-status.test.ts`. Expected: FAIL.
- [x] **Step 3:** Implement.
- [x] **Step 4:** Same command. Expected: PASS. Smoke run: `--games 8 --workers 3 --depth 2` into a temp dir. Kill it
  partway, re-run, and confirm `DONE` and 8 distinct seeds across the shards.
- [x] **Step 5:** Commit `feat(train): parallel teacher runs that resume after a restart`.

### Task 3: Packing records for training

**Files:**
- Create: `train/pack.py`
- Test: `train/test_pack.py`

**Interfaces:**
- Consumes: `load_samples` internals (`train/dataset.py`), applied one game at a time so memory stays flat.
- Produces:
  - CLI: `python -m train.pack --src <dir of .jsonl> --out <dir> [--val-fraction 0.05] [--seed 0]`. It writes `train/`
    and `val/` folders of `chunk-NNNN.npz` files (~50,000 positions each), `manifest.json` (counts, source files with
    sizes and line counts, engine version, plane and move list lengths), and `DONE`. Each `.npz` holds: `planes`
    float16 `[N, C, 10, 10]`; `move_offset` int64 `[N+1]`; `move_from`, `move_to` int16 `[M]`; `move_captured` uint8
    `[M, 100]`; `move_kind` uint8 `[M, K]`; `move_scalars` float32 `[M, S]`; `policy` float32 `[M]`; `value` float32
    `[N]`; `game` int64 `[N]`.
  - The validation games are chosen by hashing `(seed, game seed)`, so the split is stable across re-packs and never
    splits a game. A run whose `DONE` exists is skipped. A partial run is rebuilt from scratch, since it takes minutes.
  - `PackedDataset(dir)` loads every chunk into memory. `batch(indices)` returns contract tensors (float32 / int64)
    plus the policy and value targets.
- [x] **Step 1: Write the failing tests** on `tests/train/fixtures/teacher-sample.jsonl` and the M1
  `selfplay-sample.jsonl`:
  - Every position matches `load_samples` (planes within 5e-4, everything else exact), in the same order.
  - `move_offset` brackets each position's moves. The batch's `move_position` matches the offsets.
  - No game appears in both `train/` and `val/`. A 0.0 fraction leaves val empty, and 1.0 leaves train empty.
  - The same seed gives the same split. Re-running after `DONE` changes nothing.
  - A record with a different `engineVersion` from the others is refused with a message naming the file and line.
- [x] **Step 2:** `venv\Scripts\python -m pytest train/test_pack.py -q`. Expected: FAIL.
- [x] **Step 3:** Implement.
- [x] **Step 4:** Same command. Expected: PASS.
- [x] **Step 5:** Commit `feat(train): pack teacher records into training chunks`.

### Task 4: Training on the GPU

**Files:**
- Create: `train/train.py`
- Modify: `train/export.py` (shared helper that builds the metadata from a manifest)
- Test: `train/test_train.py`

**Interfaces:**
- Produces:
  - `policy_loss(logits, move_position, policy, positions) -> Tensor`: the mean over positions of the cross-entropy
    between each position's target and the log-softmax of its own logits (`scatter`-based, no Python loop).
  - CLI: `python -m train.train --data <packed dir> --run <run dir> [--epochs 12] [--batch 512] [--lr 2e-3]
    [--width 64] [--blocks 6] [--value-weight 1.0] [--seed 0] [--device cuda]`. It uses AdamW with weight decay 1e-4
    and a cosine schedule with a short warm-up. Loss = policy cross-entropy + value-weight × value MSE.
  - After each epoch it atomically writes `checkpoint-EE.pt` (model, optimiser, schedule, RNG states and epoch) and
    appends a line to `progress.jsonl` (epoch, seconds, train loss, val policy loss, val top-1 agreement with the
    teacher, val value MSE). At the end it exports `model.onnx` plus `model.meta.json` from the epoch with the best
    val loss, then writes `DONE`. Re-running resumes from the last checkpoint.
- [x] **Step 1: Write the failing tests** (CPU, width 8, 1 block, the packed fixtures):
  - `policy_loss` equals a hand computation for a batch of three positions with 1, 2 and 5 moves. A one-move position
    contributes exactly 0. Moves from different positions never share a softmax (changing one position's logits
    leaves the others' loss terms unchanged).
  - 200 steps on 32 positions drive the training loss down by at least half (it can memorise them).
  - Resume: 2 epochs straight vs. 1 epoch, stop, resume for 1 more give identical weights on CPU.
  - The exported model loads in onnxruntime (Python), and its outputs match PyTorch within 1e-4. Its metadata lists
    equal the manifest's.
- [x] **Step 2:** `venv\Scripts\python -m pytest train/test_train.py -q`. Expected: FAIL.
- [x] **Step 3:** Implement.
- [x] **Step 4:** Same command. Expected: PASS. Then the full pytest suite once: `venv\Scripts\python -m pytest train -q`.
- [x] **Step 5:** Cross-language check by hand: train on the fixture for 1 epoch on `cuda`, then `loadNet` the export
  from Node and play one `npm run selfplay` game with it.
- [x] **Step 6:** Commit `feat(train): supervised training with checkpoints and ONNX export`.

### Task 5: The trained bot in the arena

**Files:**
- Modify: `src/bot/registry.ts` (async match runner), `src/bot/bot.ts` (`AsyncBot`), `scripts/arena.ts`
- Note (build): `makeAnyBot` lives in `src/train/trained-bot.ts`, not the registry, because the browser worker imports
  the registry and must not pull in onnxruntime-node.
- Create: `src/train/trained-bot.ts`
- Modify: `tests/bot/arena.test.ts` (await the runner)
- Test: `tests/train/trained-bot.test.ts`

**Interfaces:**
- Produces:
  - `interface AsyncBot { name: string; timeMs: number; chooseMove(s: GameState, o: BotOptions): Promise<Move> }`.
    `Bot` and `makeBot` stay synchronous, unchanged for the browser worker.
  - `playMatch(a: Bot | AsyncBot, b: Bot | AsyncBot, o, onGame?): Promise<MatchReport>`, with the same seeding and
    tallies as today.
  - `makeTrainedBot(spec: string): Promise<AsyncBot>` for `trained:<model path>[:<sims>]`. The default is 200
    simulations. With 0 it plays the policy's top move without searching. The search is `mctsMoveAsync` with no root
    noise, and it plays the most-visited move.
  - `makeAnyBot(spec): Promise<Bot | AsyncBot>` sends `trained:` specs to `makeTrainedBot` and everything else to
    `makeBot`. The arena uses it, so `npm run arena -- --a trained:..\runs\m2\train\model.onnx --b search:easy` works.
- [x] **Step 1: Write the failing tests** (the committed dummy model):
  - `trained:models/dummy.onnx:16` returns a legal move. The same seed gives the same move.
  - `:0` returns the legal move with the highest logit and never runs the search.
  - A spec with a missing file, a non-number simulation count or a negative one is refused with a message naming it.
  - A two-game match between the dummy trained bot (8 simulations, `maxMoves: 20`) and `random` gives a report whose
    tallies add up. The existing `playMatch` tests pass once awaited.
- [x] **Step 2:** `npx vitest run tests/train/trained-bot.test.ts tests/bot/arena.test.ts`. Expected: FAIL.
- [x] **Step 3:** Implement.
- [x] **Step 4:** Same command. Expected: PASS. Then `npm test` once.
- [x] **Step 5:** Commit `feat(bot): trained bots in the arena`.

### Task 6: Balance report

**Files:**
- Create: `src/train/balance.ts`, `scripts/balance.ts`
- Modify: `package.json` (script `balance`)
- Test: `tests/train/balance.test.ts`

**Interfaces:**
- Produces:
  - `gameStats(moves: Move[], result: Result | null, adjudicated): GameStats`: winner (or capped/adjudicated), plies,
    and per-side counts of stack moves (more than one piece lifted), jumps, suicide captures, moves that leave the
    board, sideways moves and chess promotions. The mechanics are classified by replaying with the engine and its
    trace functions, the same way `move-features.ts` does, never by re-deriving rules.
  - `balanceReport(title: string, games: GameStats[]): string`: Markdown with the side win rates (with a 95%
    interval), draws, capped games, a game-length median and spread, the share of games using each mechanic, and its
    average uses per game.
  - CLI: `npm run balance -- --in <.jsonl files or arena .json> --title "..." --out docs/reports/<date>-<name>.md`.
- [x] **Step 1: Write the failing tests:** hand-built games that contain exactly one of each mechanic are each
  counted once and on the right side; a capped game counts as capped, not as a draw by rule; the win-rate interval is
  right for 0 of 10, 5 of 10 and 10 of 10; both input formats (teacher record and arena report) are read.
- [x] **Step 2:** `npx vitest run tests/train/balance.test.ts`. Expected: FAIL.
- [x] **Step 3:** Implement.
- [x] **Step 4:** Same command. Expected: PASS.
- [x] **Step 5:** Commit `feat(train): balance report from recorded games`.

### Task 7: The M2 run and the gate

Tex pauses Windows Update first. Each stage is launched detached (`train/RUNBOOK.md`), and the session checks
`progress.json` / `progress.jsonl` and reports at the end, or sooner only for a blocker.

- [x] **Step 1: Generate.** `teacher:run --dir ..\runs\m2\teacher --games 10000 --workers 14 --depth 3 --seed 1`.
  Expected: ~1.5–2 hours, ~800k positions. Spot-check that games per hour match the measured speed.
- [x] **Step 2: Pack.** `python -m train.pack --src ..\runs\m2\teacher --out ..\runs\m2\packed`.
- [x] **Step 3: Train.** `python -m train.train --data ..\runs\m2\packed --run ..\runs\m2\train`. Expected: val top-1
  agreement with the teacher rising well above the uniform-random baseline, and val loss levelling off. If val loss
  rises while train loss falls (overfitting), stop at the best epoch, which the export already uses.
- [x] **Step 4: Gate.** Arena, 100 games each, seed 1, cap 300:
  `trained:<model>:200` vs `search:easy`, and vs `mcts:easy`. Pass: ≥ 70% score and ≥ 50% as each side, in both
  matches. Also recorded, not gated: `trained:<model>:0` vs `search:easy`, and `trained:<model>:200` vs
  `search:medium`.
- [x] **Step 5: If the gate fails**, stop and report with the numbers and a proposal. The likely next steps are 2–3×
  more games, a depth-4 top-up of ~2,000 games, or a bigger model. None is started without your go-ahead. (Not needed:
  it passed 100 to 0 against both.)
- [x] **Step 6: Balance report** from the 10,000 teacher games and the gate games, in
  `docs/reports/2026-12-xx-balance-m2.md`.

### Task 8: Docs and wrap-up

**Files:**
- Create: `train/RUNBOOK.md`: how to launch, check, resume and stop each stage on Windows (exact `Start-Process`
  lines, where `progress.json` and `DONE` live, what to do after a reboot), and the M2 results table.
- Modify: `train/CONTRACT.md` (teacher records, packed chunk format), `README.md` (one paragraph and a link to the
  runbook), `docs/cost-log.md` (one row per task).

- [x] **Step 1:** Write the docs.
- [ ] **Step 2:** `npm test` and `venv\Scripts\python -m pytest train -q`, once each.
- [x] **Step 3:** Commit `docs(train): M2 runbook, contract and results`. Then stop for Tex's review before pushing
  and opening the PR (`gh issue list --state all` and `gh pr list --state all` first).

The Easy gate (spec §4: "beats Easy reliably in the arena") and its balance report are the first checkpoint. The PR
for Tasks 0–8 can go up for review there, while the climb (Tasks 9–10) continues from the same branch.

### Task 9: The ladder controller

**As built (2026-12-15):**
- Every new rung starts with a gate of the current best model, Hard included, not only Medium. A failed gate costs
  ~30 minutes, and passing one saves a whole training round.
- Gates against time-limited bots get that level's own thinking time (Hard 3,000 ms).
- Gates and candidate matches run as parallel arena shards with 8 workers, one per physical core, so the bots keep
  their full strength.
- `scripts/teacher-run.ts` became `scripts/shard-run.ts` (`--kind teacher | selfplay | arena`).
  `npm run teacher:run` still works, and old teacher folders still resume.
- `playMatch` takes `first`, so a match can be split into slices that play exactly its games.
  `mergeReports` joins them.
- Self-play shards resume like teacher shards (`src/train/shard-file.ts`).
- The first run saves its settings to `ladder/config.json`, and a resume reuses them.
- Rung passes are appended to `ladder/EVENTS.md`.

**Files:**
- Create: `src/train/ladder.ts`, `scripts/ladder.ts`
- Modify: `scripts/selfplay.ts` (resume with `resumePoint`, progress file, `.done`), `scripts/teacher-run.ts`
  (generalised to run self-play shards too), `package.json` (script `ladder`)
- Test: `tests/train/ladder.test.ts`

**Interfaces:**
- Produces:
  - `type Rung = 'easy' | 'medium' | 'hard'`. `interface LadderState { rung: Rung; generation: number; best: string;
    stage: Stage; history: RoundResult[] }`, kept in `runs\ladder\state.json` (written atomically).
  - `nextStage(state, outcome): LadderState`: a pure function holding every rule. It runs generate → pack → train →
    candidate match → rung gate. It adopts a candidate at ≥ 55%. A gate pass advances the rung. Passing against
    `search:hard` sets `stage: 'finished'`. At Medium, the first round is a gate of the current model with no
    training. If that fails, the round uses 5,000 depth-4 teacher games. Every round after that is self-play.
  - CLI: `npm run ladder -- --runs ..\runs`, launched detached. Each stage is a child process that resumes through
    its own `DONE` marker. After a reboot, re-running the command carries on from `state.json`. It rewrites
    `STATUS.md` (rung, generation, stage, recent results, estimated time) after every stage. It stops cleanly when a
    `STOP` file appears in `runs\ladder`, which is Tex's manual stop.
- [x] **Step 1: Write the failing tests** for `nextStage`:
  - Each stage leads to the right next one.
  - The Medium rung's first round gates first and only then trains.
  - A candidate at exactly 55% is adopted, and one at 54% is not (the best model stays, and the generation still
    advances).
  - A gate pass at Easy goes to Medium, and at Medium goes to Hard.
  - A pass against `search:hard` finishes even if `mcts:hard` failed.
  - A `STOP` file is honoured between stages.
  - A state file written halfway (simulated) is never read as valid.
- [x] **Step 2:** `npx vitest run tests/train/ladder.test.ts`. Expected: FAIL.
- [x] **Step 3:** Implement.
- [x] **Step 4:** Same command. Expected: PASS. Smoke run with the dummy model and tiny sizes (4 games, 16
  simulations, 1 epoch, 4 arena games): kill it in each stage once, re-run, and confirm it completes one round with
  sane `state.json` and `STATUS.md`.
- [x] **Step 5:** Commit `feat(train): ladder controller that climbs difficulty levels`.

### Task 10: Self-play rounds in training

**Files:**
- Modify: `train/pack.py` (a source can be weighted or sampled: "last 4 generations + 20% teacher"),
  `train/train.py` (`--init <checkpoint or model>` to warm-start)
- Test: `train/test_pack.py`, `train/test_train.py` (extended)

- [x] **Step 1: Write the failing tests:**
  - A 20% teacher share comes out within one position of 20% and is the same for the same seed.
  - With no teacher data, the share is 0 and the round is not refused.
  - `--init` starts from the given weights: before any step, the loss equals that model's loss.
  - Self-play records (visit-count policy) and teacher records (one-hot) mix in one packed set.
- [x] **Step 2:** `venv\Scripts\python -m pytest train -q -k "mix or init"`. Expected: FAIL.
- [x] **Step 3:** Implement.
- [x] **Step 4:** Same command, then the full pytest suite once. Expected: PASS.
- [x] **Step 5:** Commit `feat(train): warm starts and mixed self-play and teacher data`.
- [x] **Step 6: Start the climb** with `npm run ladder` once the Easy gate has passed. Report to Tex at each rung
  passed, and when the climb finishes or is stopped. Write a balance report from each rung's games.
