"""Trains a ChessckersNet on packed records (train/pack.py) and exports the best epoch as ONNX.

    python -m train.train --data <packed folder> --run <run folder> [--epochs 12] [--batch 512] [--lr 2e-3]
        [--width 64] [--blocks 6] [--value-weight 1.0] [--seed 0] [--device cuda] [--name <model name>]
        [--init <best.pt to warm-start from>]

Each epoch writes checkpoint-EE.pt (model, optimiser and schedule) and rewrites progress.jsonl; the best epoch so far
(by validation loss, or training loss without validation data) is kept in best.pt. At the end: model.onnx with
model.meta.json, then DONE. Re-running the same command resumes from the last checkpoint; a finished run is left alone."""
import argparse
import json
import math
import os
import sys
import time
from pathlib import Path

import numpy as np
import torch

from train.export import export_onnx, meta_from_manifest
from train.model import ChessckersNet
from train.pack import PackedDataset

EVAL_BATCH = 2048


def _segment_max(values: torch.Tensor, position: torch.Tensor, positions: int) -> torch.Tensor:
    out = torch.full((positions,), -math.inf, dtype=values.dtype, device=values.device)
    return out.scatter_reduce(0, position, values, 'amax')


def policy_loss(logits, position, policy, positions: int, reduce: bool = True):
    """Cross-entropy between each position's target and the softmax of that position's own move logits."""
    top = _segment_max(logits.detach(), position, positions)
    shifted = logits - top[position]
    total = torch.zeros(positions, dtype=logits.dtype, device=logits.device).index_add(0, position, shifted.exp())
    log_p = shifted - total.log()[position]
    per_position = torch.zeros(positions, dtype=logits.dtype, device=logits.device).index_add(0, position, -policy * log_p)
    if reduce:
        return per_position.mean()
    return per_position


def top1_agreement(logits, position, policy, positions: int) -> torch.Tensor:
    """1 for each position whose highest logit is on a move the target rates highest, else 0."""
    best_logit = _segment_max(logits, position, positions)
    best_target = _segment_max(policy, position, positions)
    hit = ((logits == best_logit[position]) & (policy == best_target[position])).to(logits.dtype)
    return torch.zeros(positions, dtype=logits.dtype, device=logits.device).scatter_reduce(0, position, hit, 'amax')


def _losses(model, batch: dict, value_weight: float):
    logits, value = model(*batch['inputs'])
    positions = len(batch['value'])
    p_loss = policy_loss(logits, batch['inputs'][6], batch['policy'], positions)
    v_loss = torch.mean((value - batch['value']) ** 2)
    return p_loss, v_loss, p_loss + value_weight * v_loss


def train_step(model, optimizer, batch: dict, value_weight: float) -> float:
    model.train()
    _, _, loss = _losses(model, batch, value_weight)
    optimizer.zero_grad(set_to_none=True)
    loss.backward()
    optimizer.step()
    return loss.item()


def evaluate(model, data: PackedDataset, value_weight: float) -> dict:
    model.eval()
    sums = {'policy': 0.0, 'value': 0.0, 'top1': 0.0}
    with torch.no_grad():
        for start in range(0, len(data), EVAL_BATCH):
            idx = np.arange(start, min(start + EVAL_BATCH, len(data)))
            batch = data.batch(idx)
            logits, value = model(*batch['inputs'])
            position = batch['inputs'][6]
            sums['policy'] += policy_loss(logits, position, batch['policy'], len(idx), reduce=False).sum().item()
            sums['value'] += torch.sum((value - batch['value']) ** 2).item()
            sums['top1'] += top1_agreement(logits, position, batch['policy'], len(idx)).sum().item()
    n = len(data)
    return {
        'val_policy_loss': sums['policy'] / n,
        'val_value_mse': sums['value'] / n,
        'val_top1': sums['top1'] / n,
        'val_loss': (sums['policy'] + value_weight * sums['value']) / n,
    }


def _save(obj, path: Path) -> None:
    tmp = path.with_suffix('.tmp')
    torch.save(obj, tmp)
    os.replace(tmp, path)


def _write_text(path: Path, text: str) -> None:
    tmp = path.with_suffix('.tmp')
    tmp.write_text(text)
    os.replace(tmp, path)


def _schedule(total_steps: int):
    warm = max(1, min(500, total_steps // 10))

    def factor(step: int) -> float:
        if step < warm:
            return (step + 1) / warm
        return 0.5 * (1 + math.cos(math.pi * min(1.0, (step - warm) / max(1, total_steps - warm))))
    return factor


def _score(entry: dict) -> float:
    if entry['val_loss'] is None:
        return entry['train_loss']
    return entry['val_loss']


def train(data, run, epochs: int = 12, batch: int = 512, lr: float = 2e-3, width: int = 64, blocks: int = 6,
          value_weight: float = 1.0, seed: int = 0, device: str = 'cuda', name=None, stop_after=None, init=None):
    """Trains into `run`. Returns True when it finished now, False if `run` was already DONE, None if stopped early."""
    data, run = Path(data), Path(run)
    if (run / 'DONE').exists():
        return False
    run.mkdir(parents=True, exist_ok=True)
    manifest = json.loads((data / 'manifest.json').read_text())
    train_set = PackedDataset(data / 'train', device)
    val_set = PackedDataset(data / 'val', device)
    torch.manual_seed(seed)
    model = ChessckersNet(len(manifest['planes']), len(manifest['move_kinds']), len(manifest['move_scalars']),
                          width, blocks).to(device)
    if init is not None:
        model.load_state_dict(torch.load(init, map_location=device, weights_only=False)['model'])
    optimizer = torch.optim.AdamW(model.parameters(), lr=lr, weight_decay=1e-4)
    steps_per_epoch = math.ceil(len(train_set) / batch)
    scheduler = torch.optim.lr_scheduler.LambdaLR(optimizer, _schedule(steps_per_epoch * epochs))
    history = []
    checkpoints = sorted(run.glob('checkpoint-*.pt'))
    if checkpoints:
        state = torch.load(checkpoints[-1], map_location=device, weights_only=False)
        model.load_state_dict(state['model'])
        optimizer.load_state_dict(state['optimizer'])
        scheduler.load_state_dict(state['scheduler'])
        history = state['history']
        print(f'resuming after epoch {state["epoch"]}')
    for epoch in range(len(history) + 1, epochs + 1):
        started = time.perf_counter()
        order = torch.randperm(len(train_set), generator=torch.Generator().manual_seed(seed * 100_003 + epoch)).numpy()
        total, seen = 0.0, 0
        for start in range(0, len(order), batch):
            idx = order[start:start + batch]
            total += train_step(model, optimizer, train_set.batch(idx), value_weight) * len(idx)
            seen += len(idx)
            scheduler.step()
        entry = {'epoch': epoch, 'train_loss': total / max(1, seen), 'val_policy_loss': None, 'val_value_mse': None,
                 'val_top1': None, 'val_loss': None}
        if len(val_set) > 0:
            entry.update(evaluate(model, val_set, value_weight))
        entry['seconds'] = time.perf_counter() - started
        entry['lr'] = scheduler.get_last_lr()[0]
        history.append(entry)
        if min(history, key=_score) is entry:
            _save({'epoch': epoch, 'model': model.state_dict()}, run / 'best.pt')
        _save({'epoch': epoch, 'model': model.state_dict(), 'optimizer': optimizer.state_dict(),
               'scheduler': scheduler.state_dict(), 'history': history}, run / f'checkpoint-{epoch:02d}.pt')
        _write_text(run / 'progress.jsonl', ''.join(json.dumps(h) + '\n' for h in history))
        shown = {k: round(v, 4) for k, v in entry.items() if isinstance(v, float)}
        print(f'epoch {epoch}/{epochs}: {shown}', flush=True)
        if stop_after is not None and epoch >= stop_after and epoch < epochs:
            return None
    best = torch.load(run / 'best.pt', map_location='cpu', weights_only=False)
    final = ChessckersNet(len(manifest['planes']), len(manifest['move_kinds']), len(manifest['move_scalars']),
                          width, blocks)
    final.load_state_dict(best['model'])
    sample_set = val_set
    if len(val_set) == 0:
        sample_set = train_set
    sample = tuple(t.cpu() for t in sample_set.batch(np.arange(min(2, len(sample_set))))['inputs'])
    if name is None:
        name = run.name
    export_onnx(final, run / 'model.onnx', sample, meta_from_manifest(manifest, width, blocks, name))
    (run / 'DONE').write_text(f'best epoch {best["epoch"]}\n')
    return True


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--data', required=True)
    parser.add_argument('--run', required=True)
    parser.add_argument('--epochs', type=int, default=12)
    parser.add_argument('--batch', type=int, default=512)
    parser.add_argument('--lr', type=float, default=2e-3)
    parser.add_argument('--width', type=int, default=64)
    parser.add_argument('--blocks', type=int, default=6)
    parser.add_argument('--value-weight', type=float, default=1.0)
    parser.add_argument('--seed', type=int, default=0)
    parser.add_argument('--device', default='cuda')
    parser.add_argument('--name', default=None)
    parser.add_argument('--init', default=None, help='warm start from a best.pt or checkpoint of the same size')
    a = parser.parse_args()
    # Detached runs log to files in the Windows code page; the ONNX exporter prints characters it cannot encode.
    sys.stdout.reconfigure(errors='replace')
    sys.stderr.reconfigure(errors='replace')
    if a.device == 'cuda':
        torch.backends.cuda.matmul.allow_tf32 = True
        torch.backends.cudnn.allow_tf32 = True
        torch.backends.cudnn.benchmark = True
    done = train(a.data, a.run, a.epochs, a.batch, a.lr, a.width, a.blocks, a.value_weight, a.seed, a.device, a.name,
                 init=a.init)
    if done is False:
        print(f'{a.run} is already DONE')
    else:
        print(f'{a.run}: DONE')


if __name__ == '__main__':
    main()
