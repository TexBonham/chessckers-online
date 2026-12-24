# Training runbook (Windows)

How to start, check, resume and stop training runs on the training machine (DESKTOP-M6EF151). The design is in
`docs/superpowers/specs/2026-12-06-self-trained-bot-design.md` and the M2 plan in
`docs/superpowers/plans/2026-12-15-trained-bot-m2.md`. The data formats are in `train/CONTRACT.md`.

## Layout

```
Desktop\AITRAIN\
  setup.ps1               one-time setup: Git, Node, the repo, venv with CUDA PyTorch, tests, GPU check
  chessckers-online\     this repo (run every command below from here)
  venv\                   Python environment (CUDA 13.2 build of PyTorch)
  runs\                   all data, checkpoints and models (outside the repo; never in OneDrive)
    m2\teacher\           depth-3 teacher games: shard-NN.jsonl, progress.json, DONE
    m2\packed\  m2\train\ packed chunks; checkpoints, best.pt, model.onnx, progress.jsonl, DONE
    m2\arena\<match>\     arena shards, report.json, DONE
    ladder\               the climb: state.json, STATUS.md, EVENTS.md, ladder.log, config.json, gen-NNN\
```

Node is at `C:\Program Files\nodejs` (installed by setup.ps1). In a fresh Git Bash, run
`export PATH="/c/Program Files/nodejs:$PATH"` first. Run PowerShell scripts with `pwsh` (PowerShell 7): Windows
PowerShell 5.1 treats harmless stderr warnings as errors and writes logs in UTF-16.

## Before a long run

1. Pause Windows Update: Settings → Windows Update → Pause updates. A Windows Update reboot killed a run on another
   project.
2. Keep the machine awake (sleep on AC is already "never") and run nothing else heavy on it.

## Every long stage survives restarts

Each stage writes progress as it goes and a `DONE` marker at the end. Re-running the **same command** resumes it:

| Stage | Resumes from | Progress |
| --- | --- | --- |
| Teacher or self-play games (`shard:run --kind teacher / selfplay`) | each shard's last whole game; a partial last line is dropped and replayed | `<dir>\progress.json` |
| Arena match (`shard:run --kind arena`) | finished shards are kept, an unfinished shard is replayed | `<dir>\progress.json`, then `report.json` |
| Pack (`python -m train.pack`) | rebuilt from scratch unless `DONE` (it takes minutes) | console |
| Train (`python -m train.train`) | the last epoch checkpoint | `<run>\progress.jsonl` |
| Ladder (`npm run ladder`) | `ladder\state.json`, then the stage's own markers | `ladder\STATUS.md` |

A runner refuses a folder that was planned with other settings (`plan.json`), so a typo cannot mix two runs.

## Commands

Teacher games (10,000 at depth 3, 14 processes, ~3 hours here):

```
Start-Process npm.cmd -ArgumentList 'run','-s','teacher:run','--','--dir','..\runs\m2\teacher','--games','10000','--workers','14','--depth','3','--seed','1' -WindowStyle Minimized -RedirectStandardOutput ..\runs\m2\teacher\runner.log
```

The rest of M2 (pack, train, Easy gates, reference matches, balance reports) as one detached pipeline that first
waits for the teacher games' `DONE`:

```
Start-Process pwsh -ArgumentList '-ExecutionPolicy','Bypass','-File','scripts\m2-pipeline.ps1' -WindowStyle Minimized
```

It logs to `runs\m2\pipeline.log` and writes `runs\m2\PIPELINE-DONE`, or `PIPELINE-FAILED` with the failed step in
the log.

The climb, once the Easy gate has passed:

```
Start-Process npm.cmd -ArgumentList 'run','-s','ladder','--','--runs','..\runs','--rung','medium','--best-onnx','..\runs\m2\train\model.onnx','--best-pt','..\runs\m2\train\best.pt','--best-name','m2' -WindowStyle Minimized
```

Its settings are saved in `runs\ladder\config.json` on the first run, so a resume needs only
`npm run ladder -- --runs ..\runs`. To change a setting, stop the climb, edit that file, and resume; a setting
missing from the file takes its default. `window` is how many generations of self-play games each round trains on.
`warmStart` (default `true`) starts each candidate from the best model's weights; `false` trains it from scratch at
the same size. `hardGatePonderMs` (default `0`) is simulated think time on the Hard rung: before each of the trained
bot's moves, Hard Search ponders this long, as it does during a player's turn in the game. `keepClimbing` (default
`false`) keeps training at Hard after a pass against `search:hard` instead of finishing, until a STOP file; from then
on a candidate replaces the best model only if it also passes and scores higher. Each new best is logged as `PASSED the
hard gate with gen-NNN` in `ladder.log` and `EVENTS.md`.

Single pieces, for experiments:

```
npm run arena -- --a trained:..\runs\m2\train\model.onnx:200 --b search:easy --games 20 --time 300
npm run shard:run -- --kind arena --dir <dir> --games 100 --workers 8 --a <bot> --b <bot> --time <ms>
..\venv\Scripts\python -m train.pack --src <dir> [--src <dir>] [--mix <dir>=0.2] --out <dir>
..\venv\Scripts\python -m train.train --data <packed> --run <dir> [--init <best.pt>] [--epochs 12]
npm run balance -- --in <dir or file> --title "..." --out docs\reports\<date>-<name>.md
```

Give a gate each level's own thinking time with `--time` (Easy 300, Medium 1000, Hard 3000 ms). The arena gives both
bots the same time; a trained bot ignores it and always runs its fixed number of simulations. Run gates on 8
processes, one per physical core, so the time-limited bots keep their full strength.

## Checking on a run

- `runs\m2\teacher\progress.json`: games done, games per hour, seconds left.
- `runs\m2\train\progress.jsonl`: one line per epoch (training loss, validation loss, top-1 agreement with the
  teacher, value error).
- `runs\ladder\STATUS.md`: rung, generation, stage, best model, what is running now, recent gate and match results.
- `runs\ladder\EVENTS.md`: one line per rung passed.
- Running processes: `Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Select-Object ProcessId, CommandLine`.

## After a reboot or a crash

Run the same command again (above). Nothing is lost beyond the game or epoch that was in flight. For the climb, also
read the end of `runs\ladder\ladder.log`: a failed stage is logged with the child's log
(`runs\ladder\children.log`) to look at.

## Stopping

- The climb: create an empty file `runs\ladder\STOP`. The ladder stops cleanly after the current stage. Delete the
  file and re-run the command to carry on.
- Anything else, right away: `taskkill /T /F /PID <runner pid>`. Re-running the command resumes it.

## M2 results

The M2 goal, a trained bot that beats Hard Search (at least 70% over 100 games and at least 50% as each side), was met
on 2026-12-24 by `gen-031` (`runs\ladder\gen-031\train\model.onnx`, a 64x6 network).

| Rung | Passed with | Date | vs Search | vs Monte Carlo | Generations |
| --- | --- | --- | --- | --- | --- |
| Easy | `m2` (teacher games only) | 2026-12-15 | 100% (100 wins) | 100% | none |
| Medium | `gen-023` | 2026-12-21 | 70.5% (chess 63%, checkers 78%) | 99% | 23 (gen 1 the depth-4 teacher round) |
| Hard | `gen-031` | 2026-12-24 | 76.5% (chess 65%, checkers 88%) | 99% | 8 (gens 24 to 31) |

- **Easy:** 10,000 depth-3 Search games (655,546 training positions), 12 epochs in 4 minutes on the RTX 5070 Ti, 46%
  top-1 agreement with the teacher. Gated at 200 simulations. For reference, the network alone (0 simulations) scored
  70% against Easy Search (66 W, 8 D, 26 L), and the trained bot at 200 simulations scored 43.5% against Medium Search
  (39 W, 8 D, 53 L).
- **Medium and Hard (the ladder):** 1,000 self-play games per generation at 200 simulations, each candidate trained
  on every generation's games so far; from generation 20 on, from scratch (`warmStart: false`, `window: 99`,
  12 epochs, `lr: 0.002`). The climb started on 2026-12-16; Medium took 5.2 days and Hard 3.0 days. The chain-capture
  rule fixes (engine version 4) arrived during Medium, on 2026-12-19; the earlier records were carried over.
- **Hard gate at matched thinking time:** the trained bot plays at 2,000 simulations, and Hard Search thinks 3 s and
  ponders 3 s before each of the trained bot's moves (`gateSims: 2000`, `hardGatePonderMs: 3000`). At 200
  simulations the best Hard score had been 24% (`gen-026`). The M2 plan, item 14, has the history.
- **Time per move:** 0.09 s at 200 simulations and 0.84 s at 2,000, one game alone on this desktop (Node, CPU). The
  browser figure is for M4.
- **After the goal:** the climb runs on with `keepClimbing: true`. Gen 32 also passed (76.0%: chess 57%,
  checkers 95%), but `gen-031` was kept, being higher.
- **Balance reports:** `docs/reports/2026-12-15-balance-m2-teacher.md`, `2026-12-15-balance-m2-gates.md` (Easy),
  `2026-12-21-balance-medium-gate.md` and `2026-12-24-balance-hard-gate.md`.
