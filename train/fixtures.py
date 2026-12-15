"""Reads tests/train/fixtures/inputs.json (written by scripts/train-fixture.ts) into contract tensors."""
import json
from pathlib import Path

import torch

FIXTURES = Path(__file__).resolve().parent.parent / 'tests' / 'train' / 'fixtures'


def load_inputs() -> dict:
    return json.loads((FIXTURES / 'inputs.json').read_text())


def position_tensors(data: dict, p: dict) -> tuple:
    """One position as a batch of one, in train.export.INPUTS order."""
    planes = torch.tensor(p['planes'], dtype=torch.float32).reshape(1, len(data['planes']), 10, 10)
    m = p['count']
    return (
        planes,
        torch.tensor(p['from'], dtype=torch.int64),
        torch.tensor(p['to'], dtype=torch.int64),
        torch.tensor(p['captured'], dtype=torch.float32).reshape(m, 100),
        torch.tensor(p['kind'], dtype=torch.float32).reshape(m, len(data['moveKinds'])),
        torch.tensor(p['scalars'], dtype=torch.float32).reshape(m, len(data['moveScalars'])),
        torch.zeros(m, dtype=torch.int64),
    )


def batch_tensors(data: dict, positions: list) -> tuple:
    """Several positions as one batch: planes stacked, moves concatenated with their position index."""
    parts = [position_tensors(data, p) for p in positions]
    planes = torch.cat([t[0] for t in parts])
    joined = [torch.cat([t[i] for t in parts]) for i in range(1, 6)]
    owner = torch.cat([torch.full((p['count'],), i, dtype=torch.int64) for i, p in enumerate(positions)])
    return (planes, *joined, owner)
