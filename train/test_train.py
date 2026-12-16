"""Run from the repo root: python -m pytest train"""
import json
import shutil

import numpy as np
import onnxruntime as ort
import pytest
import torch

from train.fixtures import FIXTURES
from train.export import INPUTS
from train.model import ChessckersNet
from train.pack import PackedDataset, pack
from train.train import policy_loss, top1_agreement, train, train_step

SMALL = {'width': 8, 'blocks': 1, 'batch': 16, 'lr': 2e-3, 'value_weight': 1.0, 'seed': 0, 'device': 'cpu'}


@pytest.fixture(scope='module')
def packed(tmp_path_factory):
    root = tmp_path_factory.mktemp('data')
    src = root / 'src'
    src.mkdir()
    for name in ('selfplay-sample.jsonl', 'teacher-sample.jsonl'):
        shutil.copy(FIXTURES / name, src / name)
    pack(src, root / 'packed', val_fraction=0.3, seed=1)
    return root / 'packed'


def three_positions():
    """Positions with 1, 2 and 5 moves: logits, owners and target distributions."""
    logits = torch.tensor([0.3, 1.0, -1.0, 0.5, 0.1, -0.2, 2.0, 0.0])
    position = torch.tensor([0, 1, 1, 2, 2, 2, 2, 2])
    policy = torch.tensor([1.0, 0.25, 0.75, 0.0, 0.5, 0.0, 0.5, 0.0])
    return logits, position, policy


def test_policy_loss_matches_a_hand_computation():
    logits, position, policy = three_positions()
    expected = []
    for p in range(3):
        mask = position == p
        log_p = torch.log_softmax(logits[mask], dim=0)
        expected.append(-(policy[mask] * log_p).sum())
    assert policy_loss(logits, position, policy, 3).item() == pytest.approx(torch.stack(expected).mean().item(), abs=1e-6)


def test_a_position_with_one_move_adds_no_policy_loss():
    logits = torch.tensor([5.0, -3.0])
    position = torch.tensor([0, 1])
    policy = torch.tensor([1.0, 1.0])
    assert policy_loss(logits, position, policy, 2).item() == pytest.approx(0.0, abs=1e-7)


def test_each_position_has_its_own_softmax():
    logits, position, policy = three_positions()
    before = policy_loss(logits, position, policy, 3, reduce=False)
    changed = logits.clone()
    changed[position == 2] = torch.tensor([9.0, -4.0, 0.0, 3.0, 1.0])
    after = policy_loss(changed, position, policy, 3, reduce=False)
    assert after[:2].tolist() == before[:2].tolist()
    assert after[2].item() != before[2].item()
    # A shift of one position's logits changes nothing: a softmax across the batch would.
    shifted = logits.clone()
    shifted[position == 1] += 100.0
    np.testing.assert_allclose(policy_loss(shifted, position, policy, 3, reduce=False).numpy(), before.numpy(), atol=1e-5)


def test_top1_agreement_counts_positions_whose_best_logit_is_the_target():
    logits, position, policy = three_positions()
    # Position 0: one move, always agrees. Position 1: best logit 1.0 is move 1, target best is move 2 (0.75): no.
    # Position 2: best logit 2.0 is move 6, which is one of the two target-best moves (0.5): yes.
    assert top1_agreement(logits, position, policy, 3).tolist() == [1.0, 0.0, 1.0]


def test_training_steps_can_memorise_a_small_batch(packed):
    data = PackedDataset(packed / 'train')
    torch.manual_seed(0)
    manifest = json.loads((packed / 'manifest.json').read_text())
    model = ChessckersNet(len(manifest['planes']), len(manifest['move_kinds']), len(manifest['move_scalars']), 16, 1)
    optimizer = torch.optim.Adam(model.parameters(), lr=3e-3)
    batch = data.batch(np.arange(32))
    first = train_step(model, optimizer, batch, 1.0)
    for _ in range(199):
        last = train_step(model, optimizer, batch, 1.0)
    assert last < first / 2


def weights(path):
    return torch.load(path, map_location='cpu', weights_only=False)['model']


def test_a_resumed_run_ends_with_the_same_weights(packed, tmp_path):
    train(packed, tmp_path / 'straight', epochs=2, **SMALL)
    train(packed, tmp_path / 'resumed', epochs=2, stop_after=1, **SMALL)
    assert not (tmp_path / 'resumed' / 'DONE').exists()
    assert (tmp_path / 'resumed' / 'checkpoint-01.pt').exists()
    train(packed, tmp_path / 'resumed', epochs=2, **SMALL)
    a = weights(tmp_path / 'straight' / 'checkpoint-02.pt')
    b = weights(tmp_path / 'resumed' / 'checkpoint-02.pt')
    assert a.keys() == b.keys()
    for key in a:
        assert torch.equal(a[key], b[key]), key
    progress = [json.loads(line) for line in (tmp_path / 'resumed' / 'progress.jsonl').read_text().splitlines()]
    assert [p['epoch'] for p in progress] == [1, 2]


def test_a_finished_run_exports_a_model_that_matches_pytorch(packed, tmp_path):
    run = tmp_path / 'run'
    train(packed, run, epochs=2, name='m2-test', **SMALL)
    assert (run / 'DONE').exists()
    progress = [json.loads(line) for line in (run / 'progress.jsonl').read_text().splitlines()]
    assert set(progress[0]) >= {'epoch', 'seconds', 'train_loss', 'val_policy_loss', 'val_top1', 'val_value_mse', 'val_loss'}
    meta = json.loads((run / 'model.meta.json').read_text())
    manifest = json.loads((packed / 'manifest.json').read_text())
    assert meta['planes'] == manifest['planes']
    assert meta['move_kinds'] == manifest['move_kinds']
    assert meta['move_scalars'] == manifest['move_scalars']
    assert meta['engine_version'] == manifest['engine_version']
    assert meta['name'] == 'm2-test'
    assert (meta['width'], meta['blocks']) == (8, 1)
    best = torch.load(run / 'best.pt', map_location='cpu', weights_only=False)
    assert best['epoch'] == min(progress, key=lambda p: p['val_loss'])['epoch']
    model = ChessckersNet(len(meta['planes']), len(meta['move_kinds']), len(meta['move_scalars']), 8, 1)
    model.load_state_dict(best['model'])
    model.eval()
    batch = PackedDataset(packed / 'val').batch(np.arange(4))
    with torch.no_grad():
        logits, value = model(*batch['inputs'])
    session = ort.InferenceSession(str(run / 'model.onnx'))
    feeds = {name: tensor.numpy() for name, tensor in zip(INPUTS, batch['inputs'])}
    onnx_logits, onnx_value = session.run(['move_logits', 'value'], feeds)
    np.testing.assert_allclose(onnx_logits, logits.numpy(), atol=1e-4)
    np.testing.assert_allclose(onnx_value, value.numpy(), atol=1e-4)


def test_a_finished_run_is_left_alone(packed, tmp_path):
    run = tmp_path / 'run'
    train(packed, run, epochs=1, **SMALL)
    before = (run / 'model.onnx').stat().st_mtime_ns
    assert train(packed, run, epochs=1, **SMALL) is False
    assert (run / 'model.onnx').stat().st_mtime_ns == before


def test_without_validation_data_the_best_epoch_follows_the_training_loss(tmp_path):
    src = tmp_path / 'src'
    src.mkdir()
    shutil.copy(FIXTURES / 'teacher-sample.jsonl', src / 'teacher-sample.jsonl')
    pack(src, tmp_path / 'packed', val_fraction=0.0, seed=0)
    run = tmp_path / 'run'
    train(tmp_path / 'packed', run, epochs=2, **SMALL)
    progress = [json.loads(line) for line in (run / 'progress.jsonl').read_text().splitlines()]
    assert all(p['val_top1'] is None for p in progress)
    best = torch.load(run / 'best.pt', map_location='cpu', weights_only=False)
    assert best['epoch'] == min(progress, key=lambda p: p['train_loss'])['epoch']
    assert (run / 'model.onnx').exists()


def test_the_command_line_finishes_with_output_going_to_a_windows_log_file(packed, tmp_path):
    # A detached run writes its output to a file in the Windows code page, which cannot encode everything the
    # exporter prints.
    import os
    import subprocess
    import sys
    run = tmp_path / 'run'
    env = {**os.environ, 'PYTHONIOENCODING': 'cp1252'}
    result = subprocess.run(
        [sys.executable, '-m', 'train.train', '--data', str(packed), '--run', str(run), '--epochs', '1', '--width', '8',
         '--blocks', '1', '--batch', '32', '--device', 'cpu'],
        capture_output=True, env=env, cwd=FIXTURES.parent.parent.parent,
    )
    assert result.returncode == 0, result.stderr.decode('utf-8', 'replace')[-2000:]
    assert (run / 'DONE').exists()


def test_a_warm_start_begins_from_the_given_weights(packed, tmp_path):
    train(packed, tmp_path / 'first', epochs=1, **SMALL)
    start = torch.load(tmp_path / 'first' / 'best.pt', map_location='cpu', weights_only=False)['model']
    frozen = {**SMALL, 'lr': 0.0}
    train(packed, tmp_path / 'second', epochs=1, init=tmp_path / 'first' / 'best.pt', **frozen)
    after = weights(tmp_path / 'second' / 'checkpoint-01.pt')
    for key, value in start.items():
        if 'running' in key or 'num_batches' in key:
            continue
        assert torch.equal(after[key], value), key


def test_a_warm_start_from_a_different_size_is_refused(packed, tmp_path):
    train(packed, tmp_path / 'first', epochs=1, **SMALL)
    with pytest.raises(RuntimeError):
        train(packed, tmp_path / 'second', epochs=1, init=tmp_path / 'first' / 'best.pt', **{**SMALL, 'width': 16})
