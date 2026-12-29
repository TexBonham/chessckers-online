# Balance at the Hard gate: gen-031 vs search:hard and mcts:hard (200 games)

200 games.

## Results

| Outcome | Games | Share | 95% interval |
| --- | --- | --- | --- |
| Chess wins | 78 | 39.0% | 32.5%–45.9% |
| Checkers wins | 99 | 49.5% | 42.6%–56.4% |
| Draws by rule | 23 | 11.5% | 7.8%–16.7% |
| Stopped at the cap | 0 | 0.0% | 0.0%–1.9% |

Endings: checkmate 99, no-checkers-moves 78, repetition 20, fifty-move 2, stalemate 1.

## Game length

| Measure | Value |
| --- | --- |
| Median length | 68 plies |
| 10th–90th percentile | 41–113 plies |
| Longest | 195 plies |

## Mechanics

| Mechanic | Games using it | Uses per game |
| --- | --- | --- |
| stack | 190 (95.0%) | 16.91 |
| jump | 198 (99.0%) | 7.05 |
| suicide | 84 (42.0%) | 0.54 |
| off-board | 181 (90.5%) | 2.44 |
| sideways | 183 (91.5%) | 2.73 |
| promotion | 24 (12.0%) | 0.12 |

Sources: 2 file(s) (gate-hard-search_hard/report.json, gate-hard-mcts_hard/report.json).
