# Chessckers Online

An online prototype of [Chessckers](https://chessckers.com) — chess v. checkers — built for the game's designers
and playtesters. Anyone with the link can play: no accounts, no installs.

**Play:** https://texbonham.github.io/chessckers-online/

- **Lobby:** create a game as Chess, Checkers or both sides (solo testing), pick the chess colour and an optional
  clock, then send the game link to an opponent. Anyone else can watch a game live.
- **Practice board:** `#/practice` plays both sides locally with undo, and works even without Firebase.
- **Rules:** the [Learn page on chessckers.com](https://chessckers.com/learn#/learn) plus the rulings in
  [the design spec](docs/superpowers/specs/2026-12-06-chessckers-online-design.md) §9. Only legal moves are offered.

## How it works

| Part | Where | Notes |
| --- | --- | --- |
| Rules engine | `src/engine/` | Pure TypeScript. The only place a rule lives. |
| Online layer | `src/net/` | Firebase anonymous sign-in + Firestore. Pure document logic in `game-logic.ts`. |
| Screens | `src/ui/` | Vanilla DOM + an SVG board. Input is a pure controller over the engine's legal moves. |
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
```

CI runs `npm test`, the build, the rules tests and the two-player test on every push.

### Manual security-rules checklist (if you can't run the emulator)

With two browsers (e.g. a normal and a private window) on the live site:

- A stranger opening a game link can watch but can't move or resign.
- The player not on move can't move; a filled seat can't be taken.
- After a game ends, nobody can change the result.
- Only the creator can cancel a game, and only while it waits for an opponent.
