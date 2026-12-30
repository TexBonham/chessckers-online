# Self-Trained Bot (AlphaZero-style) — Planning Design

Date: 2026-12-06 · Owner: Tex Bonham · Status: plan for review — build starts when the GPU machine is ready

## 1. Intent

A bot that learns Chessckers by playing itself, to become the strongest opponent and to give the designers
evidence about balance (which side wins at high level, and which mechanics matter). It builds on the search and
Monte Carlo bots (`2026-12-06-bots-design.md`): their arena measures progress and their games bootstrap training.

### Goals
- Beat the Hard search and Monte Carlo bots in the arena, then keep improving across training generations.
- Run in the browser as a third "Play vs computer" choice ("Trained"), on desktop and phone.
- Produce balance reports from self-play at each generation: chess vs checkers win rate, game length, how often
  each special mechanic is used (stacks, suicide, off-board, sideways).

### Non-goals
- Cloud training or paid compute (training runs on Tex's GPU machine).
- Changing the rules to suit the bot.

## 2. Constraints
- The rules engine is TypeScript; the usual training stack is Python (PyTorch). Duplicating the rules in Python
  would let two rulebooks drift apart, so it is avoided.
- The model must load in the browser: target ≤ 10 MB download, ≤ 1 s per move on a laptop at the default setting.
- Chessckers moves come in many shapes (stack sizes, chains of any length, sideways flips), so a fixed action list
  like chess engines use does not fit.

## 3. Architecture

```
Node (self-play workers)                       Python (GPU trainer)
  rules engine (TS) + MCTS (from option 3)  →  games.jsonl  →  PyTorch training
  network inference via onnxruntime-node    ←  model.onnx  ←  export each generation
                         arena (from option 3) ranks each generation
Browser: onnxruntime-web + the same MCTS → "Trained" bot
```

- **Position encoding:** 10×10 planes (board plus ring): one plane per chess piece type (+ reversed pawn), checkers
  stack planes (height, kings, pawns, top-is-king), side to move, chess moves left this turn, corners visited,
  quiet-turn count, repetition count.
- **Move scoring instead of a fixed action space:** the network's trunk produces features for every square; each
  legal move (from the engine's list) is scored from the features of its start, landing and captured squares plus
  its kind (step, double, jump, sideways), stack count and distance. A softmax over the legal moves gives the policy.
  The value head predicts the game result.
- **Search:** the Monte Carlo bot's tree code with network priors and values (PUCT) instead of greedy playouts.

## 4. Training plan (milestones)

| Milestone | Delivers | Done when |
| --- | --- | --- |
| M1 Data pipeline | encoder, move features, `games.jsonl` format, Node self-play with a dummy model, ONNX round trip | a game played in Node with an exported model replays identically |
| M2 Supervised start, then the climb | train on search-bot games (policy = search's choice, value = result); then, per Tex (2026-12-15), climb level by level: a depth-4 teacher for Medium, self-play generations (new model must beat the previous) for Hard | beats Easy reliably in the arena; the climb ends when it beats Hard search or Tex stops it |
| M3 Self-play at speed | batched leaf evaluation on the GPU, longer self-play once the climb has passed Hard | beats Hard search and Hard Monte Carlo bots by a wide margin |
| M4 Browser | onnxruntime-web, lazy model download, "Trained" option in Play vs computer | plays a move within 1 s on a laptop |
| M5 Balance reports | per-generation stats for the designers | report produced from ≥ 1,000 self-play games |

**M4 delivered (2026-12-29, issue #19):** gen-037 plays in the browser as "Trained bot" in Play vs computer.
`onnxruntime-web` and the 2 MB model load only when it is picked, on one thread (GitHub Pages cannot enable WASM
threads). Easy, Medium and Hard think 0.3 s, 1 s and 3 s per move like the other bots, up to 2,000 simulations; the
trained bot does not ponder. Measured in headless Chrome on a two-core cloud machine: about 165 simulations a second,
four times slower than `onnxruntime-node` on the same machine (so Hard reaches about 480 simulations there).

## 5. Settled questions (Tex, 2026-12-15)
1. **The machine** is Tex's Windows box DESKTOP-M6EF151: NVIDIA RTX 5070 Ti 16 GB, Ryzen 7 9800X3D (8 cores / 16
   threads), 62 GB memory (confirmed with `nvidia-smi` and a survey on 2026-12-15). It is off most of the time and
   will be kept free for training: nothing else runs on it during a run.
2. **A Claude session supervises training** on that machine, so runs can go on for days: it starts them, checks on
   them, resumes them, and reports.
3. **Balance reports at every milestone**, and training **continues until Tex stops it**.
4. **A slower but stronger "Hard (Trained)" is acceptable on phones.**

## 6. Risks
- **Slow self-play:** the engine must be fast (the option 2/3 fast path is a prerequisite); otherwise generations take days.
- **Rule changes mid-training:** the designers may change rules; each model records the engine version it was
  trained on, and a rule change may need retraining from the last good generation.
- **Draw-heavy or very long games** early in training: games are capped and adjudicated by the evaluation.
- **Windows reboots:** a Windows Update reboot killed a MultiplayerStrategyGame big run at 2:33 AM (2026-08-28). Every
  training stage writes a completion marker and resumes from the last finished generation, and the supervising
  session checks the run after any gap.
- **OneDrive:** training files must never sit in a synced folder. On DESKTOP-M6EF151 OneDrive is not running and the
  Desktop is local (M2 survey, 2026-12-15); code lives in `Desktop\AITRAIN\chessckers-online` and data, checkpoints
  and models in `Desktop\AITRAIN\runs`.
