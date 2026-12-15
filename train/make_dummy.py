"""Builds the tiny dummy model (seed 0) used by the Node round-trip test, and its expected outputs.

Run from the repo root after `npm run train:fixture`:  python -m train.make_dummy
Writes models/dummy.onnx, models/dummy.meta.json and tests/train/fixtures/dummy-expected.json."""
import json
from pathlib import Path

import torch

from train.export import export_onnx
from train.fixtures import FIXTURES, batch_tensors, load_inputs, position_tensors
from train.model import ChessckersNet

ROOT = Path(__file__).resolve().parent.parent


def main() -> None:
    data = load_inputs()
    torch.manual_seed(0)
    width, blocks = 16, 1
    model = ChessckersNet(len(data['planes']), len(data['moveKinds']), len(data['moveScalars']), width, blocks).eval()
    meta = {
        'engine_version': data['engineVersion'],
        'planes': data['planes'],
        'move_kinds': data['moveKinds'],
        'move_scalars': data['moveScalars'],
        'width': width,
        'blocks': blocks,
        'name': 'dummy',
    }
    model_path = ROOT / 'models' / 'dummy.onnx'
    model_path.parent.mkdir(exist_ok=True)
    export_onnx(model, model_path, batch_tensors(data, data['positions'][:2]), meta)
    expected = []
    with torch.no_grad():
        for p in data['positions']:
            logits, value = model(*position_tensors(data, p))
            expected.append({'name': p['name'], 'logits': logits.tolist(), 'value': value.item()})
    (FIXTURES / 'dummy-expected.json').write_text(json.dumps(expected))
    size = model_path.stat().st_size
    print(f'wrote {model_path} ({size} bytes) and expected outputs for {len(expected)} positions')


if __name__ == '__main__':
    main()
