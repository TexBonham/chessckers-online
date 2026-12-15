"""Run from the repo root: python -m pytest train"""
import json

import numpy as np
import pytest
import torch

from train.dataset import load_samples, sample_tensors
from train.fixtures import FIXTURES, load_inputs
from train.model import ChessckersNet

SAMPLE = FIXTURES / 'selfplay-sample.jsonl'


@pytest.fixture(scope='module')
def contract():
    data = load_inputs()
    return len(data['planes']), len(data['moveKinds']), len(data['moveScalars'])


def test_one_sample_per_ply_with_a_policy_and_a_value(contract):
    planes, kinds, scalars = contract
    record = json.loads(SAMPLE.read_text().splitlines()[0])
    samples = load_samples(SAMPLE, kinds, scalars)
    assert len(samples) == len(record['plies'])
    for i, (s, ply) in enumerate(zip(samples, record['plies'])):
        assert s.planes.shape == (planes, 10, 10)
        assert s.policy.shape == (len(ply['visits']),)
        assert s.policy.sum() == pytest.approx(1.0)
        assert s.moves['move_captured'].shape == (len(ply['visits']), 100)
        assert s.moves['move_kind'].shape == (len(ply['visits']), kinds)
        assert s.moves['move_from'][ply['chosen']] == record['moves'][i]['from']
        assert s.value in (-1.0, 0.0, 1.0)


def test_values_follow_each_ply_side_to_move(contract):
    _, kinds, scalars = contract
    record = json.loads(SAMPLE.read_text().splitlines()[0])
    samples = load_samples(SAMPLE, kinds, scalars)
    # Chess's opening turn is two plies by chess, so both get the same value.
    assert [p['side'] for p in record['plies'][:2]] == ['chess', 'chess']
    assert samples[0].value == samples[1].value
    winner = record['adjudicated'] if record['result'] is None else record['result']['winner']
    for s, ply in zip(samples, record['plies']):
        if winner in (None, 'draw'):
            assert s.value == 0.0
        else:
            assert s.value == (1.0 if ply['side'] == winner else -1.0)


def test_a_sample_goes_through_the_network(contract):
    planes, kinds, scalars = contract
    sample = load_samples(SAMPLE, kinds, scalars)[3]
    model = ChessckersNet(planes, kinds, scalars, width=16, blocks=1).eval()
    with torch.no_grad():
        logits, value = model(*sample_tensors(sample))
    assert logits.shape == (len(sample.policy),)
    assert value.shape == (1,)
    assert np.isfinite(logits.numpy()).all()
