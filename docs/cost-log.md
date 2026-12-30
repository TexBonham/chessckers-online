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
| 2026-12-09 | Ring labels (TA/TH, T1/T8), PR footer cleanup, default branch + history rewrite to Tex | inline | ~70K | PR #5; ~45 calls incl. Chrome |
| 2026-12-09 | Lost clicks mid-slide + e2e failed-request log | inline | ~60K | PR #6; ~35 calls |
| 2026-12-15 | Off-board entry on the return square, outline bleed, then the off-board arrow | inline | ~90K | PR #7; ~60 calls incl. Chrome |
| 2026-12-15 | Position tools design + plan; trained-bot M1 plan and settled questions | inline | ~60K | `docs/superpowers/specs`, `plans`; ~25 calls |
| 2026-12-15 | Position tools build (8 tasks) and self-review | inline | ~180K | PR #8; ~90 calls incl. Chrome |
| 2026-12-15 | Trained bot M1: planes, move features, async search, ONNX contract, self-play, Python reader | inline | ~200K | PR #9; ~80 calls |
| 2026-12-15 | M2: machine setup check, teacher timing, M2 plan (rev 2 with the climb) | inline | ~70K | `AITRAIN\setup.ps1`, plan; ~25 calls |
| 2026-12-15 | M2 T0-T1: corrections; teacher games with resume | inline | ~45K | `src/train/teacher.ts`; ~15 calls |
| 2026-12-15 | M2 T2: parallel teacher runner; 10k-game run launched | inline | ~25K | `src/train/run-status.ts`; ~10 calls |
| 2026-12-15 | M2 T3-T4: packing; GPU training with checkpoints and export | inline | ~70K | `train/pack.py`, `train/train.py`; ~20 calls, found the cp1252 log crash |
| 2026-12-15 | M2 T5-T6: trained bot in the arena; balance report | inline | ~70K | `src/train/trained-bot.ts`, `balance.ts`; ~25 calls |
| 2026-12-15 | M2 T9-T10: ladder controller, shard runner, arena slices; mixing and warm starts | inline | ~110K | `src/train/ladder.ts`, `scripts/shard-run.ts`; ~35 calls incl. smoke climbs |
| 2026-12-15 | M2 T7-T8 prep: unattended pipeline, runbook, contract | inline | ~35K | `scripts/m2-pipeline.ps1`, `train/RUNBOOK.md`; ~12 calls |
| 2026-12-15 | M2 T7: pipeline results; ladder EPERM fix (`writeAtomic` retries) | inline | ~30K | `src/train/atomic-file.ts`; ~15 calls; Easy gate 100-0 |
| 2026-12-15 | Forced continuation after an off-board return (Q14 revised, clarification G at the locked distance) | inline | ~90K | PR #10; ~40 calls |
| 2026-12-15 | Hard bot pondering: design + plan, 5 build tasks, two 20-game arena matches | inline | ~250K | `hard-pondering` branch; ~110 calls; arena ~45 min wall-clock |
| 2026-12-16 | M2: Medium teacher round reweighted (`packSources`), self-play cut to 200 sims / 1,000 games; ladder rewound | inline | ~35K | ~20 calls; gen-001 had scored 54% |
| 2026-12-17 | M2: adopt candidates by their `search:<rung>` gate score instead of a head-to-head match | inline | ~45K | `src/train/ladder.ts` `gateStage`; ~20 calls incl. smoke climbs |
| 2026-12-17 | Computer couldn't move after a deploy: explain a worker that cannot load (stale page) | inline | ~40K | ~25 calls; reproduced on the live site |
| 2026-12-17 | Chain past the ring goes on from its landing point, not the return square (Q14 revised again) | inline | ~70K | ~40 calls; engine version 3, fixtures regenerated |
| 2026-12-19 | Off-board rules explained in diagrams; chain forcing corrected to an enemy beside the stack (clarification G) | inline | ~110K | ~30 calls; engine version 4, fixtures regenerated |
| 2026-12-20 | M2: main's rules merged into the climb (engine version 4); records carried over (`carryOver`), gen-010 re-gated | inline | ~120K | `src/train/carry-over.ts`; ~70 calls; 47% of old games kept |
| 2026-12-20 | M2: bigger-network test (96x8 against a 64x6 control, both from scratch on all games); idle and loaded gates; `warmStart` setting, climb switched to training from scratch | inline | ~90K | ~60 calls; 96x8 no better; gate scores depend on machine load |
| 2026-12-20 | M2: Hard gate gives Hard Search 3 s of think time per move (`hardGatePonderMs`, `--ponder-ms` through shard-run) | inline | ~50K | ~30 calls |
| 2026-12-21 | M2: training data held in main memory instead of on the graphics card (`PackedDataset`); Medium passed with gen-023 | inline | ~45K | ~25 calls; the card filled up past ~14 GB of data |
| 2026-12-22 | Rule variants selectable in the lobby (one crown, d7/e7 pawns, one-move opening) | inline | ~250K | ~75 calls; balance runs 2026-12-19/20 ~100K |
| 2026-12-22 | Disk check: old MultiplayerStrategyGame run data (a subagent read that repo's CLAUDE.md; Tex's own session did the deleting) | general-purpose | ~190K | 65 calls; deleted nothing itself |
| 2026-12-23 | M2: think-time test (gen-026 at 2,000 simulations vs Hard), Medium check, 96x8 test on gen 29's data | inline | ~60K | ~45 calls; 67.5% / 67% / 24.5%; the test script died once and was finished by hand |
| 2026-12-23 | M2: Hard gate at matched thinking time (`gateSims: 2000`, gen-026's test entered as its gate, `skipGate` for `mcts:hard`) | inline | ~70K | ~50 calls; plan `2026-12-23-hard-gate-matched-time.md` |
| 2026-12-23 | M2: keep climbing after the goal (`keepClimbing`; after a pass a candidate must pass and score higher) | inline | ~40K | ~25 calls; climb stopped and restarted between gen 31's self-play and pack |
| 2026-12-24 | M2 wrap-up: results in the runbook, Medium and Hard balance reports, plan ticks, merge main, PR | inline | ~60K | ~40 calls |
| 2026-12-26 | M2: network size test (96x8 and 128x10 from scratch on gen 35's data, Hard gates at 2,000 simulations; graphics memory cap) | inline | ~90K | ~60 calls; 85.0% / 81.0% vs gen-035's 76.5%; runs\bignet, no repo change |
| 2026-12-28 | M2: best model gen-037 added to `models/` with a usage note | inline | ~30K | ~15 calls |
| 2026-12-28 | Chains end at a landing past the ring (Q14 corrected); no-double variant run | inline | ~150K | ~45 calls; engine version 5, fixtures regenerated |
| 2026-12-28 | M2: merge main (engine version 5) into trained-bot-m2; issue #19 for bringing the trained bot into the app | inline | ~60K | ~25 calls; gen-037 restamped to engine version 5, teacher fixture regenerated |
| 2026-12-29 | Trained bot in the app (issue #19): browser loader, async worker, lobby option | inline | ~300K | ~85 calls; PR #16 merged first |
