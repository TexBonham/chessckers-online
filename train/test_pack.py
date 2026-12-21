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


STORED = ['planes', 'move_from', 'move_to', 'move_captured', 'move_kind', 'move_scalars', 'policy', 'value', 'offset']
needs_cuda = pytest.mark.skipif(not torch.cuda.is_available(), reason='needs a CUDA device')


@needs_cuda
def test_a_dataset_for_the_gpu_keeps_its_data_in_main_memory(src, tmp_path):
    out = tmp_path / 'packed'
    pack(src, out, val_fraction=0.0, seed=0, chunk_size=7)
    data = PackedDataset(out / 'train', 'cuda')
    assert {name: getattr(data, name).device.type for name in STORED} == {name: 'cpu' for name in STORED}


@needs_cuda
def test_a_batch_for_the_gpu_arrives_there_with_the_same_values_and_types(src, tmp_path):
    out = tmp_path / 'packed'
    pack(src, out, val_fraction=0.0, seed=0, chunk_size=7)
    pick = np.array([5, 0, 17, 3])
    on_cpu = PackedDataset(out / 'train').batch(pick)
    on_gpu = PackedDataset(out / 'train', 'cuda').batch(pick)
    pairs = list(zip(on_cpu['inputs'], on_gpu['inputs'])) + [(on_cpu[k], on_gpu[k]) for k in ('policy', 'value')]
    for expected, got in pairs:
        assert got.device.type == 'cuda'
        assert got.dtype == expected.dtype
        assert torch.equal(got.cpu(), expected)
    assert on_gpu['game'].tolist() == on_cpu['game'].tolist()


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


def mixed_src(tmp_path):
    main, extra = tmp_path / 'main', tmp_path / 'extra'
    main.mkdir()
    extra.mkdir()
    shutil.copy(FIXTURES / 'teacher-sample.jsonl', main / 'teacher-sample.jsonl')
    shutil.copy(FIXTURES / 'selfplay-sample.jsonl', extra / 'selfplay-sample.jsonl')
    return main, extra


def test_a_mixed_source_makes_up_its_share_of_the_positions(tmp_path):
    main, extra = mixed_src(tmp_path)
    pack([main], tmp_path / 'packed', val_fraction=0.0, seed=0, mix=[(extra, 0.1)])
    manifest = json.loads((tmp_path / 'packed' / 'manifest.json').read_text())
    # 120 main positions; a 10% share of the total is 120 * 0.1 / 0.9 = 13.3, so 13 mixed positions.
    assert manifest['train']['positions'] == 133
    assert manifest['mix'][0]['train_positions'] == 13
    assert abs(13 / 133 - 0.1) < 1 / 133
    again = tmp_path / 'again'
    pack([main], again, val_fraction=0.0, seed=0, mix=[(extra, 0.1)])
    a = PackedDataset(tmp_path / 'packed' / 'train').batch(np.arange(133))
    b = PackedDataset(again / 'train').batch(np.arange(133))
    assert torch.equal(a['inputs'][0], b['inputs'][0])


def test_a_mixed_share_larger_than_the_source_takes_all_of_it_and_says_so(tmp_path):
    main, extra = mixed_src(tmp_path)
    pack([main], tmp_path / 'packed', val_fraction=0.0, seed=0, mix=[(extra, 0.5)])
    manifest = json.loads((tmp_path / 'packed' / 'manifest.json').read_text())
    assert manifest['mix'][0]['train_positions'] == 30
    assert manifest['mix'][0]['wanted_train_positions'] == 120
    assert manifest['train']['positions'] == 150


def test_an_empty_or_zero_share_mix_adds_nothing(tmp_path):
    main, extra = mixed_src(tmp_path)
    empty = tmp_path / 'empty'
    empty.mkdir()
    pack([main], tmp_path / 'a', val_fraction=0.0, seed=0, mix=[(empty, 0.2)])
    pack([main], tmp_path / 'b', val_fraction=0.0, seed=0, mix=[(extra, 0.0)])
    for out in ('a', 'b'):
        manifest = json.loads((tmp_path / out / 'manifest.json').read_text())
        assert manifest['train']['positions'] == 120


def test_several_main_sources_and_both_target_kinds_pack_together(tmp_path):
    main, extra = mixed_src(tmp_path)
    pack([main, extra], tmp_path / 'packed', val_fraction=0.0, seed=0)
    data = PackedDataset(tmp_path / 'packed' / 'train')
    assert len(data) == 150
    batch = data.batch(np.arange(150))
    sums = torch.zeros(150).index_add(0, batch['inputs'][6], batch['policy'])
    assert torch.allclose(sums, torch.ones(150))


def test_a_mix_share_of_one_or_more_is_refused(tmp_path):
    main, extra = mixed_src(tmp_path)
    with pytest.raises(ValueError, match='share'):
        pack([main], tmp_path / 'packed', val_fraction=0.0, seed=0, mix=[(extra, 1.0)])
