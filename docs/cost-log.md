# Session cost log

One row per main task, one per agent run. Archived rounds go to `docs/cost-log-archive.md`.

| Date | Task | Mode | Tokens (est.) | Notes |
|------|------|------|:-------------:|-------|
| 2026-12-06 | Bots T1: engine fast path + bench | inline | ~110K | `src/engine/fast.ts`, `scripts/bench.ts`; ~15 calls |
| 2026-12-06 | Bots T2: evaluation + greedy bot | inline | ~50K | `src/bot/evaluate.ts`, `bot.ts`, `random.ts`; ~8 calls |
| 2026-12-06 | Bots T3: search bot | inline | ~60K | `src/bot/search.ts`; ~10 calls |
| 2026-12-06 | Bots T4: Monte Carlo bot | inline | ~50K | `src/bot/mcts.ts`; ~8 calls |
| 2026-12-06 | Bots T5: arena + strength gates + MCTS tuning | inline | ~90K | `scripts/arena.ts`, `src/bot/registry.ts`; ~25 calls, gates ~45 min wall-clock |
| 2026-12-06 | Bots T6: worker + Play vs computer | inline | ~100K | `src/bot/worker.ts`, `src/ui/computer-source.ts`; ~20 calls incl. headless Chrome |
| 2026-12-06 | Bots T7: docs, cost log, self-review | inline | ~40K | README, this file; ~10 calls |
| 2026-12-09 | Playtest fixes: board UI, sideways-rule tests, stack value by stage | inline | ~90K | PR #3; ~45 calls |
| 2026-12-09 | Medium v. Hard: experiments, search 4x speed-up, partial-iteration move, Medium depth cap | inline | ~120K | `src/bot/search.ts`; ~40 calls, matches ~90 min wall-clock |
| 2026-12-09 | 3D view (three.js, placeholders), board polish, sliding moves | inline | ~130K | `src/ui/view3d/`, `src/ui/slide.ts`; ~45 calls |
