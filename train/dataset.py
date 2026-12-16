"""Self-play records (train/CONTRACT.md, "Self-play records") as training samples.

A sample is one ply: the position's planes, its legal moves' features, the search's visit distribution over those
moves (the policy target) and the game's result from the side to move's point of view (the value target)."""
import base64
import json
import zlib
from dataclasses import dataclass
from pathlib import Path

import numpy as np
import torch


@dataclass
class Sample:
    planes: np.ndarray  # [C, 10, 10] float32
    moves: dict  # contract names -> arrays for this position's legal moves
    policy: np.ndarray  # [M] float32, sums to 1
    value: float  # +1 win, 0 draw, -1 loss for the side to move


def _unblob(text: str) -> bytes:
    return zlib.decompress(base64.b64decode(text))


def _moves(text: str, n: int, kinds: int, scalars: int) -> dict:
    raw = _unblob(text)
    sizes = [('move_from', np.int32, (n,)), ('move_to', np.int32, (n,)), ('move_captured', np.float32, (n, 100)),
             ('move_kind', np.float32, (n, kinds)), ('move_scalars', np.float32, (n, scalars))]
    out, offset = {}, 0
    for name, dtype, shape in sizes:
        count = int(np.prod(shape))
        out[name] = np.frombuffer(raw, dtype=np.dtype(dtype).newbyteorder('<'), count=count, offset=offset).reshape(shape)
        offset += count * np.dtype(dtype).itemsize
    if offset != len(raw):
        raise ValueError(f'move blob holds {len(raw)} bytes, expected {offset} for {n} moves')
    return out


def _winner(record: dict):
    if record['result'] is not None:
        return record['result']['winner']
    return None if record['adjudicated'] == 'draw' else record['adjudicated']


def load_samples(path, kinds: int, scalars: int) -> list:
    """All plies of every record in a JSONL file. `kinds` and `scalars` are the contract's list lengths."""
    samples = []
    for line in Path(path).read_text().splitlines():
        if not line.strip():
            continue
        record = json.loads(line)
        winner = _winner(record)
        for ply in record['plies']:
            visits = np.asarray(ply['visits'], dtype=np.float32)
            planes = np.frombuffer(_unblob(ply['planes']), dtype='<f4')
            value = 0.0
            if winner is not None:
                value = 1.0 if ply['side'] == winner else -1.0
            samples.append(Sample(
                planes=planes.reshape(-1, 10, 10),
                moves=_moves(ply['moves'], len(visits), kinds, scalars),
                policy=visits / visits.sum(),
                value=value,
            ))
    return samples


def sample_tensors(sample: Sample) -> tuple:
    """One sample as model inputs for a batch of one, in train.export.INPUTS order."""
    m = sample.moves
    n = len(sample.policy)
    return (
        torch.from_numpy(sample.planes.copy()).unsqueeze(0),
        torch.from_numpy(m['move_from'].astype(np.int64)),
        torch.from_numpy(m['move_to'].astype(np.int64)),
        torch.from_numpy(m['move_captured'].copy()),
        torch.from_numpy(m['move_kind'].copy()),
        torch.from_numpy(m['move_scalars'].copy()),
        torch.zeros(n, dtype=torch.int64),
    )
