# Models

Each model is a `<name>.onnx` file with its metadata beside it as `<name>.meta.json` (`train/CONTRACT.md`).

| Model | What it is |
|---|---|
| `dummy` | A tiny untrained network for tests (`tests/train/`). |
| `gen-037` | The strongest trained bot so far: the best model of the M2 self-play climb (`train/RUNBOOK.md`). |

## gen-037

- **Network:** 64 wide, 6 residual blocks, 1.9 MB. Trained from scratch on self-play generations 2 to 37 plus the depth-3 and depth-4 teacher games.
- **Strength:** 100-game gates, half as chess and half as checkers. Against Hard Search: 83.0% (79% as chess, 87% as checkers). Against MCTS Hard: 99.5%. The trained bot searched 2,000 simulations per move, and Hard Search had 3 s per move plus 3 s of pondering.
- **Speed:** median time per move with one game running, on a Ryzen 7 9800X3D with `onnxruntime-node` on the CPU:

| Simulations | Time per move |
|---|---|
| 200 | 0.10 s |
| 1,000 | 0.43 s |
| 2,000 | 0.85 s |

- **Use:** `makeTrainedBot('trained:models/gen-037.onnx:2000')` (`src/train/trained-bot.ts`). The bot gives back the most-visited move of its search, with no randomness. Fewer simulations make it faster and weaker. 0 plays the network's top move without searching.
- **Runtime:** `src/train/net.ts` loads the model with `onnxruntime-node`, so it runs in Node, not in a browser. A browser build needs `onnxruntime-web`, with the same model file and the same inputs.
- **Engine version:** `loadNet` refuses a model whose `engine_version` differs from the engine's `ENGINE_VERSION`. gen-037 was trained under engine version 4. Its metadata was changed to version 5 on 2026-12-28, after PR #17 made a landing past the ring end the chain. The bot plays only legal moves under the new rule, because the engine generates them, but its judgment was learned under the old one, which only comes up in rare chain captures. The ONNX file's own metadata still says 4, and nothing reads it. After the next rules change there are the same two options:
  - Change `engine_version` in `gen-037.meta.json` to match.
  - Train a new model under the new rules.
