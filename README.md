# Chessckers Online

An online prototype of [Chessckers](https://chessckers.com) — chess v. checkers — built for the game's designers
and playtesters. Anyone with the link can play: no accounts, no installs.

**Play:** https://texbonham.github.io/chessckers-online/

- **Lobby:** create a game as Chess, Checkers or both sides (solo testing), pick the chess colour and an optional
  clock, then send the game link to an opponent. Anyone else can watch a game live.
- **Practice board:** `#/practice` plays both sides locally with undo, and works even without Firebase.
- **Play vs computer:** pick the Search or Monte Carlo bot, Easy / Medium / Hard and your side in the lobby
  (`#/computer?bot=search&level=medium&side=chess`). Local only, no Firebase; Undo takes back your move and the
  computer's reply.
- **Rules:** the [Learn page on chessckers.com](https://chessckers.com/learn#/learn) plus the rulings in
  [the design spec](docs/superpowers/specs/2026-12-06-chessckers-online-design.md) §9. Only legal moves are offered.

## How it works

| Part | Where | Notes |
| --- | --- | --- |
| Rules engine | `src/engine/` | Pure TypeScript. The only place a rule lives. |
| Online layer | `src/net/` | Firebase anonymous sign-in + Firestore. Pure document logic in `game-logic.ts`. |
| Screens | `src/ui/` | Vanilla DOM + an SVG board. Input is a pure controller over the engine's legal moves. |
| Computer opponents | `src/bot/` | Search and Monte Carlo bots on a fast path beside the engine (`src/engine/fast.ts`), and the trained bot (`src/bot/trained-web.ts`, model in `models/`); in the browser they run in a Web Worker. |
| Security rules | `firestore.rules` | Enforce seats, turn order, the move log and final results. Clients are trusted for game legality. |

Each move is stored twice: in a move log (`games/{id}/moves/{n}`, the source of truth) and as a snapshot on the game.
Every browser replays the log and warns if the snapshot doesn't match.

## Setup (one-off)

1. **Firebase** (console.firebase.google.com), project `chessckers-online`:
   - Security → Authentication → Sign-in method: enable **Anonymous**; Settings → Authorized domains: add
     `texbonham.github.io`.
   - Databases & Storage → Firestore: create the `(default)` database, **Standard** edition.
   - Firestore → Rules: paste the contents of [`firestore.rules`](firestore.rules) and **Publish**. Do this again
     whenever that file changes.
   - The web app config lives in `src/net/firebase-config.ts` (it is public by design).
2. **GitHub:** Settings → Pages → Source: **GitHub Actions**. Every push to `main` tests and deploys.

## Development

```bash
npm install
npm run dev          # local site (talks to the real Firebase project)
npm test             # engine, UI and online-logic tests
npm run test:rules   # security rules against the Firestore emulator (needs Java)
npm run test:e2e     # two players + a spectator online, against the emulators (needs Java + Chrome)
npm run build
npm run bench        # engine speed: generate+apply cycles per second
npm run arena -- --a search:medium --b mcts:medium --games 20 --time 500   # bot v. bot
```

CI runs `npm test`, the build, the rules tests and the two-player test on every push.

## Computer opponents

| Level | Search bot | Monte Carlo bot | Trained bot |
| --- | --- | --- | --- |
| Easy | best move one move deep, random among near-best | 0.3 s per move | 0.3 s per move |
| Medium | 1 s per move | 1 s per move | 1 s per move |
| Hard | 3 s per move | 3 s per move | 3 s per move, at most 2,000 simulations |

- **Search** (`src/bot/search.ts`): alpha-beta with iterative deepening, a transposition table, move ordering and a
  capture-only extension so it doesn't stop mid-exchange.
- **Monte Carlo** (`src/bot/mcts.ts`): tree search over short greedy playouts, scored by the evaluation. Its
  `prior`/`value` hooks are where a self-trained network will plug in.
- **Trained bot** (`src/bot/trained-web.ts`): the network `models/gen-037.onnx` (see `models/README.md`) guiding the
  Monte Carlo tree search, run in the browser with `onnxruntime-web` on one thread. The runtime and the 2 MB model load
  only when it is picked, on its first move. At 2,000 simulations it scored 83% against Hard Search.
- **Evaluation** (`src/bot/evaluate.ts`): the strategy guide's point values, threats, the four-corners race and checkers'
  progress; every weight is a named constant in `WEIGHTS`.
- **Arena** (`npm run arena`): both bots play both sides with fixed seeds, games capped at 300 moves (a draw). It prints
  wins per bot and per side, the overall chess-v.-checkers record (the balance number) and saves every game's moves as
  JSON under `arena-results/` for replay.

Strength at 0.5 s per move, 20 games per match with each bot playing both sides (`arena-results/`, seed 1):

| Match | Result |
| --- | --- |
| Search Medium v. Search Easy | Search 20 W 0 D 0 L (gate: at least 80%) |
| Monte Carlo Medium v. Search Easy | Monte Carlo 16 W 2 D 2 L, 80% (gate: at least 70%) |
| Search Medium v. Monte Carlo Medium | Search 20 W 0 D 0 L (reported, not gated) |

## Trained bot (in progress)

A bot that learns the game, AlphaZero-style (spec `docs/superpowers/specs/2026-12-06-self-trained-bot-design.md`).
The TypeScript engine plays the games and turns positions into tensors (`src/train/`). PyTorch trains on them
(`train/`, Python, GPU), and models come back as ONNX (`train/CONTRACT.md`). The arena plays a trained model with
`trained:<model.onnx>[:<simulations>]`. How to run, check, resume and stop training is in `train/RUNBOOK.md`.
As of M2 (2026-12-24), a trained model beats Hard Search in the arena (76.5% at matched thinking time); it is not in
the app yet. The results are in `train/RUNBOOK.md`, under M2 results.

### Manual security-rules checklist (if you can't run the emulator)

With two browsers (e.g. a normal and a private window) on the live site:

- A stranger opening a game link can watch but can't move or resign.
- The player not on move can't move; a filled seat can't be taken.
- After a game ends, nobody can change the result.
- Only the creator can cancel a game, and only while it waits for an opponent.
