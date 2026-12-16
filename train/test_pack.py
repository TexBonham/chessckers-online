"""Run from the repo root: python -m pytest train"""
import json
import shutil

import numpy as np
import pytest
import torch

from train.dataset import load_samples
from train.fixtures import FIXTURES, load_inputs
from train.pack import PackedDataset, pack

SOURCES = ['selfplay-sample.jsonl', 'teacher-sample.jsonl']


@pytest.fixture(scope='module')
def contract():
    data = load_inputs()
    return len(data['planes']), len(data['moveKinds']), len(data['moveScalars'])


@pytest.fixture
def src(tmp_path):
    folder = tmp_path / 'src'
    folder.mkdir()
    for name in SOURCES:
        shutil.copy(FIXTURES / name, folder / name)
    return folder


def expected_samples(contract):
    _, kinds, scalars = contract
    out = []
    for name in SOURCES:
        out.extend(load_samples(FIXTURES / name, kinds, scalars))
    return out


def games_in(folder):
    return sum(1 for name in SOURCES for line in (folder / name).read_text().splitlines() if line.strip())


def test_every_position_matches_the_reader_in_order(contract, src, tmp_path):
    out = tmp_path / 'packed'
    pack(src, out, val_fraction=0.0, seed=0, chunk_size=7)
    expected = expected_samples(contract)
    data = PackedDataset(out / 'train')
    assert len(data) == len(expected)
    assert len(list((out / 'train').glob('chunk-*.npz'))) == -(-len(expected) // 7)
    batch = data.batch(np.arange(len(data)))
    planes, move_from, move_to, captured, kind, scalars, position = batch['inputs']
    offsets = np.concatenate([[0], np.cumsum([len(s.policy) for s in expected])])
    for i, s in enumerate(expected):
        lo, hi = offsets[i], offsets[i + 1]
        np.testing.assert_allclose(planes[i].numpy(), s.planes, atol=5e-4)
        np.testing.assert_array_equal(move_from[lo:hi].numpy(), s.moves['move_from'])
        np.testing.assert_array_equal(move_to[lo:hi].numpy(), s.moves['move_to'])
        np.testing.assert_array_equal(captured[lo:hi].numpy(), s.moves['move_captured'])
        np.testing.assert_array_equal(kind[lo:hi].numpy(), s.moves['move_kind'])
        np.testing.assert_array_equal(scalars[lo:hi].numpy(), s.moves['move_scalars'])
        np.testing.assert_array_equal(batch['policy'][lo:hi].numpy(), s.policy)
        assert batch['value'][i].item() == s.value
        assert (position[lo:hi] == i).all()
    assert planes.dtype == torch.float32 and move_from.dtype == torch.int64 and position.dtype == torch.int64


def test_a_batch_of_chosen_positions_keeps_each_position_s_own_moves(contract, src, tmp_path):
    out = tmp_path / 'packed'
    pack(src, out, val_fraction=0.0, seed=0)
    expected = expected_samples(contract)
    data = PackedDataset(out / 'train')
    pick = np.array([5, 0, 17])
    batch = data.batch(pick)
    _, move_from, _, _, _, _, position = batch['inputs']
    counts = [len(expected[i].policy) for i in pick]
    assert position.tolist() == [j for j, c in enumerate(counts) for _ in range(c)]
    lo = 0
    for j, i in enumerate(pick):
        np.testing.assert_array_equal(move_from[lo:lo + counts[j]].numpy(), expected[i].moves['move_from'])
        lo += counts[j]
    assert batch['game'].tolist() == [data.game[i] for i in pick]


def test_no_game_lands_in_both_train_and_validation(src, tmp_path):
    out = tmp_path / 'packed'
    pack(src, out, val_fraction=0.5, seed=3)
    train, val = PackedDataset(out / 'train'), PackedDataset(out / 'val')
    assert set(train.game.tolist()).isdisjoint(set(val.game.tolist()))
    assert len(set(train.game.tolist())) + len(set(val.game.tolist())) == games_in(src)
    manifest = json.loads((out / 'manifest.json').read_text())
    assert manifest['train']['positions'] == len(train)
    assert manifest['val']['positions'] == len(val)
    assert manifest['train']['games'] + manifest['val']['games'] == games_in(src)


def test_fraction_zero_and_one_leave_one_side_empty(src, tmp_path):
    pack(src, tmp_path / 'none', val_fraction=0.0, seed=0)
    assert len(PackedDataset(tmp_path / 'none' / 'val')) == 0
    pack(src, tmp_path / 'all', val_fraction=1.0, seed=0)
    assert len(PackedDataset(tmp_path / 'all' / 'train')) == 0
    assert len(PackedDataset(tmp_path / 'all' / 'val')) > 0


def test_same_seed_same_split_and_a_finished_pack_is_left_alone(src, tmp_path):
    pack(src, tmp_path / 'a', val_fraction=0.5, seed=3)
    pack(src, tmp_path / 'b', val_fraction=0.5, seed=3)
    assert PackedDataset(tmp_path / 'a' / 'val').game.tolist() == PackedDataset(tmp_path / 'b' / 'val').game.tolist()
    chunk = next((tmp_path / 'a' / 'train').glob('chunk-*.npz'))
    before = chunk.stat().st_mtime_ns
    assert pack(src, tmp_path / 'a', val_fraction=0.5, seed=3) is False
    assert chunk.stat().st_mtime_ns == before


def test_an_unfinished_pack_is_rebuilt(src, tmp_path):
    out = tmp_path / 'packed'
    (out / 'train').mkdir(parents=True)
    (out / 'train' / 'chunk-0099.npz').write_bytes(b'left over from a crash')
    assert pack(src, out, val_fraction=0.0, seed=0) is True
    assert not (out / 'train' / 'chunk-0099.npz').exists()
    assert (out / 'DONE').exists()


def test_a_record_from_another_engine_version_is_refused(src, tmp_path):
    lines = (src / 'teacher-sample.jsonl').read_text().splitlines()
    record = json.loads(lines[1])
    record['engineVersion'] += 1
    lines[1] = json.dumps(record)
    (src / 'teacher-sample.jsonl').write_text('\n'.join(lines) + '\n')
    with pytest.raises(ValueError, match=r'teacher-sample\.jsonl line 2.*engine version'):
        pack(src, tmp_path / 'packed', val_fraction=0.0, seed=0)
    assert not (tmp_path / 'packed' / 'DONE').exists()


def test_the_manifest_carries_the_contract_lists(src, tmp_path):
    pack(src, tmp_path / 'packed', val_fraction=0.0, seed=0)
    manifest = json.loads((tmp_path / 'packed' / 'manifest.json').read_text())
    data = load_inputs()
    assert manifest['planes'] == data['planes']
    assert manifest['move_kinds'] == data['moveKinds']
    assert manifest['move_scalars'] == data['moveScalars']
    assert manifest['engine_version'] == data['engineVersion']
    assert sorted(s['file'] for s in manifest['sources']) == SOURCES
