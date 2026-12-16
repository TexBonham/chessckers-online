"""The Chessckers network (spec 2026-12-06 §3): a residual conv trunk gives features for each of the 100 squares;
each legal move is scored from the features of its start, end and captured squares plus its kind and counts, and a
value head predicts the result for the side to move. Inputs and outputs follow train/CONTRACT.md."""
import torch
from torch import nn


class ResBlock(nn.Module):
    def __init__(self, width: int):
        super().__init__()
        self.conv1 = nn.Conv2d(width, width, 3, padding=1)
        self.norm1 = nn.BatchNorm2d(width)
        self.conv2 = nn.Conv2d(width, width, 3, padding=1)
        self.norm2 = nn.BatchNorm2d(width)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        y = torch.relu(self.norm1(self.conv1(x)))
        y = self.norm2(self.conv2(y))
        return torch.relu(x + y)


class ChessckersNet(nn.Module):
    def __init__(self, planes: int, kinds: int, scalars: int, width: int = 64, blocks: int = 6):
        super().__init__()
        self.width = width
        self.stem = nn.Sequential(nn.Conv2d(planes, width, 3, padding=1), nn.BatchNorm2d(width), nn.ReLU())
        self.trunk = nn.Sequential(*[ResBlock(width) for _ in range(blocks)])
        self.move_head = nn.Sequential(nn.Linear(3 * width + kinds + scalars, width), nn.ReLU(), nn.Linear(width, 1))
        self.value_head = nn.Sequential(nn.Linear(width, width), nn.ReLU(), nn.Linear(width, 1), nn.Tanh())

    def forward(self, planes, move_from, move_to, move_captured, move_kind, move_scalars, move_position):
        x = self.trunk(self.stem(planes))  # [B, W, 10, 10]
        squares = x.flatten(2).transpose(1, 2)  # [B, 100, W]
        flat = squares.reshape(-1, self.width)  # [B * 100, W]
        base = move_position * 100
        f_from = flat[base + move_from]  # [M, W]
        f_to = flat[base + move_to]
        f_captured = torch.bmm(move_captured.unsqueeze(1), squares[move_position]).squeeze(1)  # [M, W]
        features = torch.cat([f_from, f_to, f_captured, move_kind, move_scalars], dim=1)
        move_logits = self.move_head(features).squeeze(1)  # [M]
        value = self.value_head(squares.mean(dim=1)).squeeze(1)  # [B]
        return move_logits, value
