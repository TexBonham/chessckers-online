"""Exports a ChessckersNet to ONNX with the contract's names and dynamic sizes, plus its metadata (train/CONTRACT.md)."""
import json
from pathlib import Path

import onnx
import torch

INPUTS = ['planes', 'move_from', 'move_to', 'move_captured', 'move_kind', 'move_scalars', 'move_position']
OUTPUTS = ['move_logits', 'value']


def export_onnx(model: torch.nn.Module, path: Path, sample: tuple, meta: dict) -> None:
    """Writes `path` (.onnx) and `path` with .meta.json. `sample` is one batch of inputs in INPUTS order."""
    model.eval()
    batch = torch.export.Dim('batch', min=1)
    moves = torch.export.Dim('moves', min=1)
    shapes = (
        {0: batch},
        {0: moves},
        {0: moves},
        {0: moves},
        {0: moves},
        {0: moves},
        {0: moves},
    )
    program = torch.onnx.export(
        model, sample, dynamo=True, input_names=INPUTS, output_names=OUTPUTS, dynamic_shapes=shapes,
    )
    program.save(str(path))
    proto = onnx.load(str(path))
    for key, value in meta.items():
        entry = proto.metadata_props.add()
        entry.key = key
        entry.value = json.dumps(value)
    onnx.save(proto, str(path))
    path.with_suffix('.meta.json').write_text(json.dumps(meta, indent=2) + '\n')
