# Balance at the Medium gate: gen-023 vs search:medium and mcts:medium (200 games)

200 games.

## Results

| Outcome | Games | Share | 95% interval |
| --- | --- | --- | --- |
| Chess wins | 83 | 41.5% | 34.9%–48.4% |
| Checkers wins | 96 | 48.0% | 41.2%–54.9% |
| Draws by rule | 21 | 10.5% | 7.0%–15.5% |
| Stopped at the cap | 0 | 0.0% | 0.0%–1.9% |

Endings: checkmate 96, no-checkers-moves 83, repetition 18, fifty-move 3.

## Game length

| Measure | Value |
| --- | --- |
| Median length | 66 plies |
| 10th–90th percentile | 39–121 plies |
| Longest | 252 plies |

## Mechanics

| Mechanic | Games using it | Uses per game |
| --- | --- | --- |
| stack | 194 (97.0%) | 17.55 |
| jump | 199 (99.5%) | 6.81 |
| suicide | 78 (39.0%) | 0.52 |
| off-board | 178 (89.0%) | 2.38 |
| sideways | 190 (95.0%) | 2.92 |
| promotion | 17 (8.5%) | 0.09 |

Sources: 2 file(s) (gate-medium-search_medium/report.json, gate-medium-mcts_medium/report.json).
