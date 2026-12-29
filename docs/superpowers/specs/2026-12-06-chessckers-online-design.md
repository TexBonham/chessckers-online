# Chessckers Online — Prototype Design

Date: 2026-12-06 · Owner: Tex Bonham · Status: draft for approval · Will live at
`docs/superpowers/specs/` in the new repo once it exists.

## 1. Intent

Chessckers is an asymmetric two-player game by M. Edden Ishaaya: one side plays standard chess, the other plays
American checkers with extra powers (stacks, off-board jumps, suicide captures, sideways moves). Tex is building
an online prototype **for the game's designers** so they and their playtesters can play real games remotely and
check that the rules play the way they intend.

What "done" looks like: someone gets a link, opens it in a browser, types a name, and is either playing or
watching a correct game of Chessckers within a minute — no account, no install, no sign-in.

### Goals
- Anyone with the link can play. No accounts, no Claude, no sign-in.
- **Multiple games at once**, found through a lobby.
- Live two-player games on separate devices; anyone else can watch any game live.
- A rules engine that applies the website ruleset exactly, with the rulings in §9, and only ever allows legal moves.
- The game explains itself as it goes: legal moves highlighted, pop-ups for check and forcing captures.

### Non-goals (deliberately out of this prototype)
- Accounts, logins, ratings or rankings.
- AI / bot opponents. Chat.
- A server that referees moves (see §5.4 — clients are trusted).
- Undo in online games (takebacks). Undo exists only when one person holds both seats.
- Reclaiming a seat from a different device or browser: a seat belongs to the browser that took it.
- Spectator counts / presence ("3 watching").
- Polished art, animation, sound. Placeholder 2D art only (Q40).
- Native mobile apps. (The web page should still be usable on a phone; see §6.6.)

### Anti-goals (would make it a failure even if it "works")
- **A rule that silently differs from the website.** A wrong rule is worse than a missing feature — the whole point
  is testing the rules. Where the engine is unsure, it must follow §9, and anything §9 doesn't cover must be raised,
  not guessed.
- Anything that makes a playtester create an account or install something.
- A single stuck or abandoned game blocking anyone else from playing.

## 2. Constraints

- **Hosting:** static site on GitHub Pages from its own **public** repo on Tex's GitHub
  (`TexBonham/chessckers-online` — a new repo, unrelated to MultiplayerStrategyGame), deployed by a GitHub Actions
  workflow on push to `main`. Public was Tex's choice: the source, including the rules engine, is readable by anyone.
- **Backend:** Firebase (Google), free Spark plan — Cloud Firestore for game data, Firebase Anonymous Auth for
  identity. Tex creates the Firebase project and pastes its web config into the repo (the web config is public
  by design; protection comes from Firestore security rules). Free-tier limits (50K reads / 20K writes per day,
  1 GiB) are far above prototype needs.
- **Rules source of truth:** the Learn page at chessckers.com, as read 2026-12-06, plus the rulings in §9 (from the
  Q&A doc "Chessckers: Ruleset and Prototype Questions"). Where the Google Doc rules, the intro video or the
  15 Oct 2026 announcement differ, the website wins.
- **Tex's conventions** (from his other projects): ask before major design decisions; pure logic gets tests for
  every case including edges; comments only for a non-obvious WHY.

## 3. Approaches considered

| # | Approach | Trade-off | Verdict |
|---|---|---|---|
| 1 | Claude artifact with shared storage | Zero hosting, but only Tex's org members or people invited as Editors can move; outside link viewers can only watch, signed-out visitors see nothing. | Rejected — fails "anyone with the link". |
| 2 | **Static website + Firebase** (Firestore + anonymous auth) | Anyone with the link plays; lobby, many games, spectators, live updates. Costs Tex ~10 minutes of Firebase setup; clients are trusted for rule legality. | **Chosen** by Tex. |
| 3 | Static website, direct browser-to-browser (WebRTC) | No database to set up, but a game exists only while both players have it open; lobby, spectating and resuming become hard. | Rejected — undoes multiple games / spectators. |

## 4. What the players see

### 4.1 First visit
A name prompt ("What should other players call you?"). Stored in the browser; changeable later. Behind it, the
page signs the browser in anonymously with Firebase — the player never sees this.

### 4.2 Lobby (`#/`)
```
CHESSCKERS                                   You: Tex  [change]
[ + New game ]

Waiting for an opponent
  Tex (Chess) vs —            10 min clock     [Join as Checkers]
In progress
  Ana (Chess) vs Ben (Checkers)   move 14     [Watch]
Finished
  Ben (Chess) vs Tex (Checkers)  Chess won — four corners   [View]
Abandoned (no move in 7 days)
  ...
```
- **New game:** pick Chess or Checkers (Q39) or **Both seats** (solo testing); pick the chess pieces' colour —
  white or black, cosmetic only, the chess king always starts on the chess player's right (Q5; the game's creator
  picks it, whichever side they take — Claude's call); clock off or a preset (§6.5). Creating takes you straight into the game.
- **Join:** one click takes the empty seat. **Watch / View:** opens the game read-only.
- The creator of a game still waiting for an opponent can cancel it (deletes it).
- A game with no move for 7 days is shown under Abandoned. Nothing is auto-deleted; Tex deletes games from the
  Firebase console if he wants to.

### 4.3 Game screen (`#/game/<id>` — a direct, shareable link)
```
Ben (Checkers)  ⏱ 7:42                         Move list
 ┌──────────────────────────────┐             1. e4 d5 (chess x2)
 │  10×10: 8×8 board + transient │             1... c6-d5 ...
 │  ring, chess at the bottom    │
 │  for the chess player         │             Corners visited: a1 ✓ h1 · a8 · h8
 └──────────────────────────────┘
Ana (Chess)  ⏱ 9:10    [Offer draw] [Resign]   [Hints: on]
```
- The board is drawn from the viewer's side (chess player sees chess at the bottom, checkers player sees
  checkers at the bottom; spectators default to chess-at-bottom with a flip button).
- Status line: whose turn, "Chess: 2 moves this turn" on the opening turn, check, game result.
- Corner-tour progress for the four-corners win (Q1) is always visible to both players.
- Hints (legal-move highlights, threatened squares) are on by default and can be switched off (Q36).

## 5. Architecture

### 5.1 Parts
```
src/engine/   pure TypeScript rules engine — no DOM, no Firebase. The only place a rule lives.
src/net/      Firebase: auth, lobby queries, game reads/writes, clock sync.
src/ui/       DOM rendering + input. Reads engine answers; never decides a rule itself.
tests/        Vitest: engine (exhaustive), net (with the Firestore emulator if available), ui (light).
firestore.rules  security rules, committed and versioned.
```
Builder's call: TypeScript + Vite + Vitest. No UI framework required; a tiny one (e.g. Preact) is acceptable if it
keeps the UI simpler. The build is a static bundle.

### 5.2 Engine contract
- `newGame(options) → GameState` — options: chess colour, clock, etc.
- `legalStarts(state)` / `legalNextSteps(state, partialMove)` — what the UI may offer at each click, so chains,
  stack lifts and sideways flips can be built click by click.
- `isComplete(partialMove)` / `canEndChainHere(state, partialMove)` — drives the "End turn" button for optional
  chain continuations.
- `applyMove(state, move) → GameState` — refuses illegal moves (throws / returns an error), never repairs.
- `status(state)` → to move, check, forcing captures available, result (win/draw + reason), 50-move count,
  repetition count, corners visited.
- `notate(state, move) → string` for the move list (Q3).
- Deterministic and serializable: `GameState` and `Move` are plain JSON.

The hard part, and the place the builder should spend care: **check detection** must consider every kind of
checkers capture, including suicide, off-board, long stack jumps, sideways captures and jumps later in a chain
(Q29). Chess move legality (can't move into or stay in check, castling through attacked squares) depends on it.

### 5.3 Data (Firestore)
```
games/{gameId}
  status: "waiting" | "active" | "finished"
  createdAt, updatedAt (server timestamps), createdBy (uid)
  seats: { chess: {uid, name} | null, checkers: {uid, name} | null }
  options: { chessColour, clock: {enabled, initialMs, incrementMs} }
  engineVersion
  moveCount            // number of moves applied; the optimistic-concurrency counter
  sideToMove           // "chess" | "checkers" — mirrored from state for security rules
  state                // latest GameState snapshot (a cache of replaying the move log)
  clock: { remainingMs: {chess, checkers}, turnStartedAt }
  drawOffer: null | "chess" | "checkers"
  result: null | {winner: "chess"|"checkers"|null, reason}
games/{gameId}/moves/{n}   // zero-padded n; the move log — the source of truth
  move, by (uid), at (server timestamp)
```
- A move is written in one transaction: read the game, check `moveCount` and `sideToMove`, apply with the engine,
  write the new move doc + updated game doc. A stale client loses the transaction and re-renders.
- Receiving clients replay the new move from the log against their own state and compare with the snapshot. A
  mismatch shows a visible "this game's state couldn't be verified" warning (cheap integrity check, no referee).

### 5.4 Security rules (what the server does enforce)
Clients are trusted for rule legality (a determined player could edit the page). The rules still enforce:
- Everyone signed in (anonymously) can read the lobby and every game.
- Creating a game: the creator must occupy at least one seat with their own uid; status `waiting` (or `active` if
  they took both seats).
- Joining: only an empty seat, only with your own uid; the game becomes `active` when both seats are filled.
- Moving: only the uid seated on `sideToMove`; `moveCount` increases by exactly 1; the matching move doc is created
  in the same write.
- Resign / draw offer / accept: only seated players. Results are final once set.
- Deleting: only the creator, only while `waiting`.
- No other field changes are allowed.

### 5.5 Identity
Firebase anonymous auth gives each browser a stable uid. The chosen name is stored with the seat when it is
taken. Clearing browser data or switching devices means a new uid and losing the seat (non-goal, §1).

## 6. Behaviour details

### 6.1 Input (Q37)
- Click a piece/stack → its legal destinations highlight.
- Stacks: a small picker for how many pieces to lift from the top (default: all).
- Sideways moves: sideways destinations use a distinct highlight; choosing one at distance d asks which d kings in
  the lifted group to flip (Q23: the allowed direction is set by the top piece *before* the flip).
- Chains: after each jump, only legal continuations highlight. When continuing is optional, an **End turn** button
  appears; when it's forced, it doesn't.
- Chess promotion: a picker (queen, rook, bishop, knight, or opposite-colour pawn — joke rule, always on, Q34).

### 6.2 Pop-ups (Q33)
Nobody announces anything — the game does. Pop-ups for: "Check", "You must capture" (a forcing capture exists),
game over (winner + reason). Brief, non-blocking where possible.

### 6.3 Ending a game
Checkmate, chess four-corners tour, checkers with no legal move, resign, draw by agreement, threefold repetition,
stalemate, 50-move rule (a draw; §9). **No automatic insufficient-material draw** (Q31 — the four-corners win means a
lone chess king can still win).

### 6.4 Both seats (solo testing)
One person may hold both seats; the board then flips to the side to move, and **Undo** is available (Q38: undo only
when one person is playing both sides). Undo removes the last move doc and restores the previous snapshot.

### 6.5 Clock (Q38: optional)
Off by default. Presets offered at creation: 5 min, 10 min, 15+10, 30 min (builder may adjust). Time is tracked as
remaining ms per side plus the server timestamp of the current turn's start. Chess's two-move opening turn is one
turn on the clock. When a side's time runs out, either client may record a loss on time.

### 6.6 Devices
Desktop-first, but the lobby and board must be usable on a phone browser (board scales to width, tap = click).

### 6.7 Rule variants (added 2026-12-22, for testing balance)
Four optional variants, each off by default; off is the standard rules above. A player ticks any of them under
Rules when creating an online game or starting a computer game:
- **One crown per arrival:** when a stack reaches chess's back rank, only its topmost pawn is crowned, once per move.
- **d7 and e7 start as pawns:** checkers starts with four kings (b7, c7, f7, g7) instead of six.
- **Chess opens with one move:** chess's opening turn is one move instead of two.
- **No two-square move from the back rank (added 2026-12-28):** checkers pawns on their back rank have no two-square
  move, so *di passaggio* never arises.

The rules travel with the game (`GameOptions.variants`, saved in the online game document and in the computer
game's link as `rules=one-crown,pawn-kings,one-move,no-double`). A standard game stores no variants field. Position codes
carry no rules: a game started from a position plays under the variants ticked with it. The lobby list and the game
screen name the variants in play. Balance runs with the Hard Search bot (1,600 games, 2026-12-20) put checkers' share
of decisive games at 82% under the standard rules and 56% with the first two variants together.

## 7. Testing

- **Engine:** every rule and every ruling in §9 gets tests, including edge cases (Tex's convention). The positions
  in the website's diagrams are recreated as tests and listed for the designers to check (Q41).
- **Security rules:** tested against the Firestore emulator with `@firebase/rules-unit-testing` if the emulator can
  run; otherwise a written manual checklist run once against the live project.
- **UI:** light — rendering smoke tests and the click-through of one full game per move type.
- **End to end:** before handing to the designers, two browsers play a scripted game covering every move type.

## 8. Setup Tex does (documented step by step in the README)

1. Create an empty **public** GitHub repo `TexBonham/chessckers-online` (Claude can't create repos, but can push to one
   once it exists).
2. Create a free Firebase project; enable Anonymous Auth and Cloud Firestore.
3. Paste the web config into `src/net/firebase-config.ts`; publish `firestore.rules` (console paste or Firebase CLI).
4. In the repo settings, turn on GitHub Pages from GitHub Actions.

## 9. Rules rulings (from the Q&A doc, answered 2026-12-06)

The website's Learn page is the ruleset. These rulings settle what it leaves open:

**Game end.** Four-corners win: corners a1, a8, h1, h8 of the 8×8 board (not transient), visits counted across the
whole game in any order, game ends the moment the fourth is reached (Q1). 50-move rule is a **draw**; the count
resets on any chess pawn move (reversed pawns included) or any piece dying (suicides included); 50 moves per side;
chess's two-move opening turn counts as one (Q2). No automatic insufficient-material draw (Q31). Stalemate of chess
is a draw (website).

**Board.** Notation: chess algebraic from chess's side, a1 at chess's bottom left; transient ring = file/rank 0 and 9;
stack moves record the number of pieces moved (Q3). Checker colours are cosmetic; mixed-colour stacks allowed (Q4).
Chess may use white or black pieces; layout is always White's (queen d1, king e1, king on the chess player's right)
(Q5). Checkers fill ranks 6–8; the six kings start on b7–g7 (Q6).

**Turns and forced captures.** Chess's first turn is any two legal moves, same piece allowed; only the position
after both counts for repetition (Q7). A stack has a forcing capture when its top piece alone could capture in normal
checkers (one-square jump over an adjacent enemy onto an empty on-board square, in a direction the top piece may
move); once forced, it may jump any distance (Q8). Any capture anywhere satisfies a forced capture, including
suicide, off-board, long stack jumps and sideways captures (Q9). Pawns and pawn-topped stacks capture forward only
(Q10). A chess piece landing on a stack captures the whole stack (Q11).

**Chains, suicide, transient squares.** Jumped pieces are removed immediately; a chain may cross a square again; no
180° reversals (Q12). Continuing from a transient square is always optional (Q13). Landing beyond the transient ring
does not stop the chain: the next jump starts from the landing point, as if the board went on, and continuing from
there is optional like from a transient square; the piece comes back to its return square only when the move ends
(Q14, revised 2026-12-17; it first read "chains continue only from transient squares", and on 2026-12-15 the chain
went on from the return square instead). The return square is the last on-board square passed over on the final
jump (always empty) (Q15). A stack's suicide capture kills the whole stack
(Q16). Suicide captures only into an enemy piece; a friendly piece on the landing square blocks; the piece on the
landing square may be the chess king, which survives (Q17).

**Stacks.** A multi-square jump needs at least one enemy and no friendly pieces on the squares passed; empty squares
allowed (Q18). A non-capturing stack move needs an empty path and may stop on a friendly stack (Q19). k pieces lifted
off the top move as a k-stack captained by their own top piece (Q20). A chain's locked distance is squares passed
over. A chain must go on only when its top piece has a capture of normal checkers' shape: an enemy right beside it and an
empty on-board square behind that enemy, at any locked distance; with the enemy one square further away it is not
forced. The chain then jumps its locked distance, so this forces it only when that jump is legal (a suicide counts);
when a friendly piece blocks it, the chain may end (Clarification G, as corrected 2026-12-19; the 2026-12-15 reading
put the enemy right before the landing instead). A forced chain may go on in any direction the top piece allows at
that distance (Q21).
The back-rank two-square move is for single pawns only, may end on a friendly piece (stacking), cannot pass over any
piece (Q22).

**Sideways moves.** Direction is set by the top piece before any flip (Q23). Sideways captures kill every jumped
enemy, may be suicide captures, and may land off the board with the normal return (Q24). They may cross empty
squares as well as enemies; a pawn-led stack may capture on its straight-forward sideways move (Q25). One king
flipped per square moved (website + intro video).

**Promotion.** A piece promoted mid-chain captures backwards for the rest of the chain and keeps its locked distance
(Q26). A single checker reaching chess's back rank by a sideways move stays a pawn, stranded, unless a king lands on
it (Q27). A king landing on a stranded all-pawn stack does not promote the pawns under it (Q28).

**Check.** The chess king is in check if any legal checkers move — any capture type, including later jumps in a
chain — would jump it (Q29). A piece on the landing square never stops a capture, so check ends only by moving the
king, capturing the attacker, or breaking the chain that reaches the king (Q30). Repetition counts stack height,
king/pawn order inside stacks and corners visited, not colours (Q32). No announcements; the game pops them up (Q33).

**Joke rules — both always on (Q34).** Promotion to an opposite-colour pawn (moves and captures backwards, may promote
again). *Claude's call, flag to designers:* a reversed pawn has no two-square move, promotes on reaching chess's own
back rank (rank 1) with the normal promotion choices, and counts as a chess pawn for the 50-move rule. *Di passaggio* — *builder's interpretation, flag to designers:* applies when a checkers pawn makes the
two-square back-rank move past a square where a chess pawn could have taken it; that chess pawn may take it as if it
had moved one square, on chess's very next move only.

**Scope.** Online multiplayer with a lobby (supersedes Q35's "two players on one device"). Hints on by default,
switchable (Q36). Input as in §6.1 (Q37). Resign, draw offers, optional clock; undo only with both seats (Q38).
Players choose sides (Q39). 2D placeholder art (Q40). Diagram positions recreated as tests (Q41).

## 10. Left to the builder
- UI library choice (none or something tiny), styling, piece drawings within "simple 2D".
- Exact move-wire format and notation details beyond §9's Q3 ruling.
- Clock presets and how the time-out is detected/claimed.
- Lobby page size, sort order, and the exact abandoned cut-off display.
- Internal engine structure and search strategy for check detection, as long as it is exhaustive and tested.
