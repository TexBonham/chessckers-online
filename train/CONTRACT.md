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
