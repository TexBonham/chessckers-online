# The network contract

The TypeScript engine and the PyTorch model meet only here. TypeScript turns positions and legal moves into the
tensors below (`src/train/planes.ts`, `src/train/move-features.ts`, `src/train/net.ts`); Python never sees a game rule.
A batch holds `B` positions and `M` legal moves across them, both any size.

## Inputs

| Name | Type | Shape | Meaning |
| --- | --- | --- | --- |
| `planes` | float32 | `[B, C, 10, 10]` | `C = len(PLANES)` planes per position, row = rank 0..9, column = file z..i |
| `move_from` | int64 | `[M]` | start square, `rank * 10 + file` |
| `move_to` | int64 | `[M]` | end square: the landing, the return square of a move off the board, or a suicide's target |
| `move_captured` | float32 | `[M, 100]` | 1 on every square whose piece the move takes |
| `move_kind` | float32 | `[M, K]` | one-hot over `MOVE_KINDS` |
| `move_scalars` | float32 | `[M, S]` | `MOVE_SCALARS` (pieces lifted, distance, chain length, kings flipped), each ÷ 12 |
| `move_position` | int64 | `[M]` | which of the `B` positions the move belongs to |

## Outputs

| Name | Type | Shape | Meaning |
| --- | --- | --- | --- |
| `move_logits` | float32 | `[M]` | one score per move; the policy is their softmax within each position |
| `value` | float32 | `[B]` | expected result for the side to move, in [-1, 1] |

## Metadata

Every model `x.onnx` has `x.meta.json` beside it (also stored as the ONNX file's metadata):
`engine_version`, `planes`, `move_kinds`, `move_scalars` (the exact lists, in order), `width`, `blocks`, `name`.
`loadNet` refuses a model whose lists or engine version differ from the running build.

## Changing the contract

Change the lists or encoders, then regenerate the test fixtures and the dummy model, and retrain anything real:

```
npm run train:fixture
python -m train.make_dummy
npx vitest run tests/train
```

A rules change that leaves the lists and encoders alone bumps only `ENGINE_VERSION`. Regenerate the fixtures the same
way, plus `teacher-sample.jsonl` (`npm run teacher -- --out tests/train/fixtures/teacher-sample.jsonl --games 3
--depth 2 --max-plies 40`). Records can then be carried over instead of replayed:
`npm run carry-over -- --from <old folder> --to <new folder>` replays every game under the new engine and keeps, stamped
with the new version, only those whose every ply has the same position, legal moves (in order) and move played, and
that end the same way. A model trained before the change keeps working once its `x.meta.json` says the new version; its
ONNX metadata keeps the old number, which nothing reads.

## Self-play records

`npm run selfplay` appends one JSON object per line (`src/train/selfplay.ts`, `SelfPlayRecord`):
`version` (1), `engineVersion`, `model` (its metadata name), `seed`, `start` (`opening` or `custom`), `moves` (the
engine's move objects, in order), `plies`, `result` (or `null` when stopped at the ply cap) and `adjudicated`
(`chess`, `checkers` or `draw` for a capped game, else `null`).

Each ply: `side` (to move), `visits` (root visit counts over that position's legal moves), `chosen` (index of the move
played), and two blobs, each base64 of zlib-deflated little-endian bytes:
- `planes`: float32 × `C · 100`, as the `planes` input for that position;
- `moves`: for `n = len(visits)` moves, in order: `move_from` int32 × n, `move_to` int32 × n, `move_captured` float32
  × n·100, `move_kind` float32 × n·K, `move_scalars` float32 × n·S.

A move chosen without searching (the only move, an immediate win, the only safe move) records one visit on it.

## Teacher records

`npm run teacher` (`src/train/teacher.ts`) writes search-bot games in the same record format, so `train/dataset.py`
reads them unchanged. The differences:
- `model` is `search-depth-<d>`: the search bot at a fixed depth with no time limit.
- Each ply's moves are in `fastLegalMoves` order. `visits` holds a single 1 on the teacher's move, which is the policy
  target, and 0 elsewhere.
- The first `n` plies are played by Easy for variety, with `n` drawn from the seed in `0..easy-plies`. On those plies
  `chosen` (the move played) can differ from the marked move, and the marked move is still the target.
- Game `i` of a shard uses seed `S + i`. A shard resumes after a crash: a partial last line is dropped and that game
  is replayed. `<shard>.progress.json` holds the progress, and `<shard>.done` is written once every game is in.

## Packed training data

`python -m train.pack` (`train/pack.py`) turns records into `train/` and `val/` folders of `chunk-NNNN.npz` files,
plus `manifest.json` and `DONE`. Each chunk holds `N` positions and `M` moves:

| Array | Type | Shape | Meaning |
| --- | --- | --- | --- |
| `planes` | float16 | `[N, C, 10, 10]` | the `planes` input (float16 keeps every plane value within 5e-4) |
| `move_offset` | int64 | `[N + 1]` | position `i`'s moves are rows `move_offset[i] .. move_offset[i+1] - 1` |
| `move_from`, `move_to` | int16 | `[M]` | as the contract inputs |
| `move_captured`, `move_kind` | uint8 | `[M, 100]`, `[M, K]` | as the contract inputs (0/1) |
| `move_scalars` | float32 | `[M, S]` | as the contract input |
| `policy` | float32 | `[M]` | visits ÷ their sum within the position (the policy target) |
| `value` | float32 | `[N]` | +1 / 0 / −1 for the side to move (the value target; capped games use the adjudication) |
| `game` | int64 | `[N]` | which packed game the position came from |

Whole games go to `val/` by a hash of (seed, model, game seed), so the split is the same on every re-pack.
`--mix <folder>=<share>` adds a seeded sample of another folder's positions making up `share` of each side, which
the climb uses to keep 20% teacher positions among the self-play ones. The manifest records the contract lists, and
the model metadata is built from them (`train/export.py`, `meta_from_manifest`).

`python -m train.train --init <best.pt>` warm-starts from a model of the same width and depth.
