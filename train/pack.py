"""Packs self-play and teacher records (train/CONTRACT.md) into compact chunks for training.

    python -m train.pack --src <folder of .jsonl> [--src ...] --out <folder> [--mix <folder>=<share> ...]
        [--val-fraction 0.05] [--seed 0]

Writes <out>/train/ and <out>/val/ (chunk-NNNN.npz), <out>/manifest.json and finally <out>/DONE. A finished pack is
left alone; an unfinished one (no DONE) is rebuilt from scratch. Whole games go to one side or the other, chosen by a
hash of (seed, model, game seed) so the split is the same on every re-pack."""
import argparse
import hashlib
import json
import shutil
from pathlib import Path

import numpy as np
import torch

from train.dataset import _moves, _unblob, _winner
from train.fixtures import load_inputs

CHUNK = 50_000


class _Split:
    """Positions waiting to be written to one side's chunks."""

    def __init__(self, folder: Path, chunk_size: int):
        self.folder = folder
        self.chunk_size = chunk_size
        self.chunks = 0
        self.positions = 0
        self.games = 0
        self.rows = []

    def add(self, row: dict) -> None:
        self.rows.append(row)
        self.positions += 1
        if len(self.rows) >= self.chunk_size:
            self.flush()

    def flush(self) -> None:
        if not self.rows:
            return
        counts = np.array([len(r['policy']) for r in self.rows], dtype=np.int64)
        joined = {name: np.concatenate([r[name] for r in self.rows]) for name in
                  ('move_from', 'move_to', 'move_captured', 'move_kind', 'move_scalars', 'policy')}
        np.savez(
            self.folder / f'chunk-{self.chunks:04d}.npz',
            planes=np.stack([r['planes'] for r in self.rows]).astype(np.float16),
            move_offset=np.concatenate([[0], np.cumsum(counts)]),
            move_from=joined['move_from'].astype(np.int16),
            move_to=joined['move_to'].astype(np.int16),
            move_captured=joined['move_captured'].astype(np.uint8),
            move_kind=joined['move_kind'].astype(np.uint8),
            move_scalars=joined['move_scalars'].astype(np.float32),
            policy=joined['policy'].astype(np.float32),
            value=np.array([r['value'] for r in self.rows], dtype=np.float32),
            game=np.array([r['game'] for r in self.rows], dtype=np.int64),
        )
        self.chunks += 1
        self.rows = []


def _is_val(seed: int, record: dict, fraction: float) -> bool:
    key = f'{seed}:{record["model"]}:{record["seed"]}'.encode()
    draw = int.from_bytes(hashlib.blake2b(key, digest_size=8).digest(), 'little') / 2 ** 64
    return draw < fraction


def _records(folder: Path, engine_version: int):
    """(file, line number, record) for every record of every .jsonl in `folder`, files in name order."""
    for path in sorted(folder.glob('*.jsonl')):
        with path.open() as f:
            for number, line in enumerate(f, start=1):
                if not line.strip():
                    continue
                record = json.loads(line)
                if record['engineVersion'] != engine_version:
                    raise ValueError(f'{path.name} line {number}: engine version {record["engineVersion"]}, '
                                     f'this build is {engine_version}')
                yield path, number, record


def _rows(record: dict, game: int, kinds: int, scalars: int):
    """The training rows (one per ply) of one record."""
    winner = _winner(record)
    for ply in record['plies']:
        visits = np.asarray(ply['visits'], dtype=np.float32)
        value = 0.0
        if winner is not None:
            value = -1.0
            if ply['side'] == winner:
                value = 1.0
        row = _moves(ply['moves'], len(visits), kinds, scalars)
        row['planes'] = np.frombuffer(_unblob(ply['planes']), dtype='<f4').reshape(-1, 10, 10)
        row['policy'] = visits / visits.sum()
        row['value'] = value
        row['game'] = game
        yield row


def pack(src, out, val_fraction: float = 0.05, seed: int = 0, chunk_size: int = CHUNK, mix=()) -> bool:
    """Packs every .jsonl in `src` (one folder or a list) into `out`, plus for each (folder, share) in `mix` a seeded
    sample of that folder's positions making up `share` of each side's total. Returns False if `out` was finished."""
    if isinstance(src, (str, Path)):
        src = [src]
    sources_in = [Path(s) for s in src]
    out = Path(out)
    if (out / 'DONE').exists():
        return False
    for folder, share in mix:
        if not 0.0 <= share < 1.0:
            raise ValueError(f'mix share for {folder} must be at least 0 and below 1, got {share}')
    if out.exists():
        shutil.rmtree(out)
    contract = load_inputs()
    version = contract['engineVersion']
    kinds, scalars = len(contract['moveKinds']), len(contract['moveScalars'])
    splits = {'train': _Split(out / 'train', chunk_size), 'val': _Split(out / 'val', chunk_size)}
    for split in splits.values():
        split.folder.mkdir(parents=True)
    sources = []
    game = 0
    for folder in sources_in:
        counts = {}
        for path, _, record in _records(folder, version):
            name = 'train'
            if _is_val(seed, record, val_fraction):
                name = 'val'
            splits[name].games += 1
            for row in _rows(record, game, kinds, scalars):
                splits[name].add(row)
            game += 1
            counts[path] = counts.get(path, 0) + 1
        for path, games in counts.items():
            sources.append({'file': path.name, 'folder': str(folder), 'bytes': path.stat().st_size, 'games': games})
    main = {name: split.positions for name, split in splits.items()}
    mixes = []
    for index, (folder, share) in enumerate(mix):
        folder = Path(folder)
        entry = {'folder': str(folder), 'share': share}
        available = {'train': 0, 'val': 0}
        if share > 0:
            for _, _, record in _records(folder, version):
                name = 'train'
                if _is_val(seed, record, val_fraction):
                    name = 'val'
                available[name] += len(record['plies'])
        chosen = {}
        rng = np.random.default_rng([seed, index])
        for name in ('train', 'val'):
            wanted = 0
            if share > 0:
                wanted = round(main[name] * share / (1 - share))
            take = min(wanted, available[name])
            chosen[name] = set(rng.choice(available[name], size=take, replace=False).tolist())
            entry[f'wanted_{name}_positions'] = wanted
            entry[f'{name}_positions'] = take
        if chosen['train'] or chosen['val']:
            seen = {'train': 0, 'val': 0}
            for _, _, record in _records(folder, version):
                name = 'train'
                if _is_val(seed, record, val_fraction):
                    name = 'val'
                used = False
                for row in _rows(record, game, kinds, scalars):
                    if seen[name] in chosen[name]:
                        splits[name].add(row)
                        used = True
                    seen[name] += 1
                if used:
                    splits[name].games += 1
                game += 1
        mixes.append(entry)
    for split in splits.values():
        split.flush()
    manifest = {
        'engine_version': version,
        'planes': contract['planes'],
        'move_kinds': contract['moveKinds'],
        'move_scalars': contract['moveScalars'],
        'val_fraction': val_fraction,
        'seed': seed,
        'sources': sources,
        'mix': mixes,
    }
    for name, split in splits.items():
        manifest[name] = {'positions': split.positions, 'games': split.games, 'chunks': split.chunks}
    (out / 'manifest.json').write_text(json.dumps(manifest, indent=1) + '\n')
    (out / 'DONE').write_text('done\n')
    return True


class PackedDataset:
    """Every chunk of one side, held in main memory: `batch` gathers there and sends the batch to `device` (the GPU,
    for training). Held on a 16 GB card, about 14 GB of data filled it and training ran 30 times slower."""

    def __init__(self, folder, device: str = 'cpu'):
        parts = [np.load(p) for p in sorted(Path(folder).glob('chunk-*.npz'))]
        self.device = torch.device(device)
        if not parts:
            self.size = 0
            self.game = np.zeros(0, dtype=np.int64)
            return
        offsets, base = [], 0
        for p in parts:
            offsets.append(p['move_offset'][:-1] + base)
            base += int(p['move_offset'][-1])
        offset = np.concatenate(offsets + [[base]])

        def cat(name):
            return torch.from_numpy(np.concatenate([p[name] for p in parts]))

        self.planes = cat('planes')
        self.move_from = cat('move_from')
        self.move_to = cat('move_to')
        self.move_captured = cat('move_captured')
        self.move_kind = cat('move_kind')
        self.move_scalars = cat('move_scalars')
        self.policy = cat('policy')
        self.value = cat('value')
        self.offset = torch.from_numpy(offset)
        self.game = np.concatenate([p['game'] for p in parts])
        self.size = len(self.game)

    def __len__(self) -> int:
        return self.size

    def batch(self, indices) -> dict:
        """Positions `indices` as model inputs (train.export.INPUTS order) with their policy and value targets."""
        idx = torch.as_tensor(np.asarray(indices), dtype=torch.int64)
        start = self.offset[idx]
        count = self.offset[idx + 1] - start
        position = torch.repeat_interleave(torch.arange(len(idx)), count)
        first = torch.repeat_interleave(start - torch.cumsum(count, 0) + count, count)
        moves = first + torch.arange(len(position))

        def send(t):
            return t.to(self.device)

        inputs = (
            send(self.planes[idx]).float(),
            send(self.move_from[moves]).long(),
            send(self.move_to[moves]).long(),
            send(self.move_captured[moves]).float(),
            send(self.move_kind[moves]).float(),
            send(self.move_scalars[moves]),
            send(position),
        )
        return {
            'inputs': inputs,
            'policy': send(self.policy[moves]),
            'value': send(self.value[idx]),
            'game': torch.from_numpy(self.game[np.asarray(indices)]),
        }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--src', required=True, action='append', help='a folder of .jsonl records; repeatable')
    parser.add_argument('--mix', action='append', default=[],
                        help='<folder>=<share>: a seeded sample of that folder making up <share> of the positions')
    parser.add_argument('--out', required=True)
    parser.add_argument('--val-fraction', type=float, default=0.05)
    parser.add_argument('--seed', type=int, default=0)
    a = parser.parse_args()
    mix = []
    for item in a.mix:
        folder, _, share = item.rpartition('=')
        mix.append((folder, float(share)))
    if pack(a.src, a.out, a.val_fraction, a.seed, mix=mix):
        manifest = json.loads((Path(a.out) / 'manifest.json').read_text())
        print(f'packed {manifest["train"]["positions"]} train and {manifest["val"]["positions"]} val positions '
              f'into {a.out}')
    else:
        print(f'{a.out} is already packed (DONE)')


if __name__ == '__main__':
    main()
