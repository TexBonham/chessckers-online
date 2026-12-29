# Hard Gate at Matched Thinking Time Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Hard rung judges the trained bot at about the same thinking time Hard Search gets, so "beats Hard Search"
means beating it at equal time, not at a tenth of it.

**Architecture:** The gate's simulation count is already a ladder setting (`gateSims` in `runs\ladder\config.json`); it
goes from 200 to 2,000. The bar a candidate must beat (`bestSearchScore`) has to be measured at the same count, so
gen-026's idle think-time test (same arguments as a ladder gate) is recorded as its Hard gate. Self-play is unchanged.
Optionally, the informational `mcts:hard` gate runs only when `search:hard` passes.

**Tech Stack:** TypeScript (tsx, vitest), onnxruntime-node, PowerShell for the restart.

**Spec:** `docs/superpowers/specs/2026-12-06-self-trained-bot-design.md` and
`docs/superpowers/plans/2026-12-15-trained-bot-m2.md` (settled decision 12, the change notes under 14).

## Why (measured 2026-12-23, idle machine, 100 games each)

| Test | Score vs `search:hard` | Chess | Checkers |
|---|---|---|---|
| gen-026 at 200 simulations (its ladder gate) | 24.0% | 17% | 31% |
| gen-026 at 2,000 simulations (`runs\thinktime\hard-gen026-2000`) | 67.5% | 62% | 73% |

Time per move, from the game logs (8 games at once): the 200-simulation gate averaged 2.78 s per move over both bots,
the 2,000-simulation gate 5.49 s. The arena's ponder is serial (the waiting Hard bot ponders 3 s before each trained
move, `src/bot/registry.ts:171`), so Hard's share is the same in both, and the trained bot takes about 0.6 s per move
at 200 simulations and about 6 s at 2,000. Hard Search gets 3 s of thinking plus 3 s of pondering, so 2,000
simulations is roughly equal time.

## Global Constraints

- Code style: curly braces on all control flow, no `var`, no ternary `?:`. Cover every case in tests.
- Commits as `Tex Bonham`, no AI attribution lines; stage commits go to `trained-bot-m2` (pre-authorized).
- Self-play stays at 200 simulations and 1,000 games per generation (`sims`, `genGames` unchanged).
- Gates run only on an otherwise idle machine (search bots are time-based; load weakens them).
- `state.json` and `config.json` are edited only while the ladder is stopped (it rewrites `state.json` at every stage).
- Never put a phrase a watcher or script matches ("gen 31 pack", "finished", "STOP file") in an operator line.

## Review Focus

- A candidate gated at 2,000 simulations compared against gen-026's 200-simulation 24% would be adopted on any
  result: Task 1 Step 4 checks `bestSearchScore` reads 67.5% before the restart.
- The running ladder overwriting a hand edit of `state.json`: Task 1 stops it first and Step 6 checks the entry survived the restart.
- Gen 31's partial self-play (games with gen-026, seed 31,000,000) being thrown away: the ladder resumes the same
  stage and shard files, Task 1 Step 6 checks `done` did not drop.
- A pass ending the climb: if a candidate scores ≥ 70% with ≥ 50% on each side, the ladder stops in `finished`; that
  is the M2 goal met, reported to Tex, and M3 is a separate plan.
- (Task 2) `mcts:hard` skipped on a failing generation but still reported when `search:hard` passes; lower rungs
  still gate both bots.

---

### Task 1: Switch the Hard gate to 2,000 simulations (operations, no code)

**Files:**
- Modify: `runs\ladder\config.json` (`gateSims`), `runs\ladder\state.json` (one history entry), `runs\ladder\ladder.log` (operator lines)
- Backup: `runs\ladder\state.before-matched-time.json`, `runs\ladder\config.before-matched-time.json`

- [x] **Step 1: Stop the climb.** `taskkill /T /F` the `cmd.exe` whose command line matches `npm.cmd" run -s ladder`;
  check no `shard-run`, `ladder` or `train.train` process remains. Operator line: "stopped for the matched-time Hard gate (Tex chose option 1)".
- [x] **Step 2: Measure time per move, one game at a time, on the idle machine.** A scratch script (not committed)
  makes `trained:<gen-026 onnx>:<n>` with `makeAnyBot` and times its move on 20 positions taken at plies 20, 40 and 60
  of the games in `runs\thinktime\hard-gen026-2000`, for n = 200, 1,000 and 2,000. Record the median seconds per move
  for each. Expected: about 0.3 s, 1.5 s and 3 s. This is the desktop number; the browser number waits for M4.
  Measured (2026-12-23): median 0.09 s, 0.43 s and 0.84 s; far below the guess, because alone the model has every
  core, while in a gate 8 games share them (about 0.6 s and 6 s per move there).
- [x] **Step 3: Record gen-026's 2,000-simulation result as its Hard gate.** Back up both files. Build the entry with
  `gateVerdict('search:hard', report.a)` from `runs\thinktime\hard-gen026-2000\report.json` and append to `history`:
  `{ kind: 'gate', generation: 30, rung: 'hard', model: 'gen-026', passed: false, results: [<that GateResult>] }`.
  Write with `writeState`. Set `gateSims` to `2000` in `config.json`.
- [x] **Step 4: Check the bar.** `readState` the edited file; `bestSearchScore(state)` must return 0.675, `stage` must
  still be `selfplay`, `generation` 31, `best.name` `gen-026`.
- [x] **Step 5: Restart the climb** with the usual `Start-Process npm.cmd run -s ladder -- --runs ..\runs`. Operator
  line: "Hard gate now at 2,000 simulations; gen-026's idle think-time result entered as its Hard gate (67.5%)".
- [x] **Step 6: Verify.** The log shows `resuming: rung hard, generation 31, stage selfplay`; gen 31's
  `progress.json` `done` is not lower than before the stop; `STATUS.md` lists the gen-026 entry at 67.5%. At gen 31's
  gate, the logged command carries `trained:...gen-031...:2000`.

### Task 2 (optional, Tex decides): `mcts:hard` only when `search:hard` passes

`mcts:hard` has scored 95–99.5% at every Hard gate and does not decide the rung. At 2,000 simulations its gate would
take an estimated 60–80 minutes per generation (not measured). This runs it only when `search:hard` passes, so the
finishing generation still reports it.

**Files:**
- Modify: `src/train/ladder.ts`, `scripts/ladder.ts` (the loop in `gate()`)
- Test: `tests/train/ladder.test.ts`

**Interfaces:**
- Produces: `skipGate(rung: Rung, bot: string, results: GateResult[]): boolean` in `src/train/ladder.ts`.

- [x] **Step 1: Write the failing tests** in a `describe('skipGate')` block:
  - hard, `mcts:hard`, results hold `search:hard` not passed → `true`
  - hard, `mcts:hard`, results hold `search:hard` passed → `false`
  - hard, `mcts:hard`, no results yet → `false`
  - hard, `search:hard`, any results → `false`
  - easy and medium, `mcts:<rung>`, results hold `search:<rung>` not passed → `false`
- [x] **Step 2:** `npx vitest run tests/train/ladder.test.ts -t skipGate`. Expected: FAIL (`skipGate` not exported).
- [x] **Step 3: Implement `skipGate`**, and in `gate()` skip a bot it names, logging `gate <model> vs <bot>: skipped (search:hard not passed)`.
- [x] **Step 4:** Same command, then `npm test` once. Expected: PASS.
- [x] **Step 5:** Land between generations: with the ladder stopped (a STOP file, or Task 1's stop if built first),
  fast-forward `trained-bot-m2`, push, restart. Commit `Hard rung gates mcts:hard only when search:hard passes`.

### Task 3: Docs

**Files:**
- Modify: `docs/superpowers/plans/2026-12-15-trained-bot-m2.md`, `docs/cost-log.md`, this plan (tick boxes)

- [x] **Step 1:** Add a change note under item 14 of the M2 plan: "Hard gate at matched thinking time (2026-12-23,
  Tex's go-ahead)", with the two scores above, the time-per-move numbers from Task 1 Step 2, and that gen-026's
  test result is its Hard gate entry. If Task 2 is built, say `mcts:hard` runs only on a `search:hard` pass.
- [x] **Step 2:** Cost-log rows: the MSG disk subagent (190K tokens, 65 calls), the think-time and bigger-network
  tests, and this change.
- [x] **Step 3:** Commit `Plan and notes: Hard gate at matched thinking time` to `trained-bot-m2`, push.

## Assumptions

1. 2,000 simulations is the matched setting. It is what was tested, and under gate conditions it gives the trained
   bot about the 6 s per move Hard Search gets (3 s thinking + 3 s pondering). No other count is tried.
2. gen-026's think-time test counts as its Hard gate instead of re-gating it: it ran idle with exactly the arguments
   the ladder's gate uses (`gateArgs`, seed 1). Re-gating would cost about 3 hours and give another sample of the
   same thing. It has no `mcts:hard` result, which the Hard rung does not need.
3. `gateSims` is one setting for every rung. Only Hard is left, so no per-rung setting is added.
4. Gen 31 self-play keeps going with gen-026 (the best model is unchanged), so none of it is wasted. The first
   candidate judged at 2,000 simulations is gen-031, against a 67.5% bar; ≥ 70% with ≥ 50% on each side ends the climb.
5. A generation takes longer: about 4 h self-play, 12 min training and 2 h for the `search:hard` gate, plus 60–80
   minutes for `mcts:hard` unless Task 2 is built (about 6.2 h instead of 5.5 h now, or 7.2–7.5 h without Task 2).
6. The in-app time per move is measured on this desktop with onnxruntime-node, one game at a time. The browser
   (onnxruntime-web) number is an M4 task. The spec's M4 target "plays a move within 1 s on a laptop" would not hold
   for a Hard (Trained) at 2,000 simulations; settled question 4 ("a slower but stronger Hard (Trained) is
   acceptable") covers it, and the spec is left as it is until M4.
7. In the app, Hard Search ponders through the player's whole turn (up to 20 s) and the trained bot does not ponder.
   The gate's 3 s of pondering stays the proxy agreed on 2026-12-20.
