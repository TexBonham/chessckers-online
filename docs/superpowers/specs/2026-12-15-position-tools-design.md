# Position Tools — Design

Date: 2026-12-15 · Owner: Tex Bonham · Status: for review

## 1. Intent

Tex tests rules and bots by playing specific positions. Today every game starts from the opening, so reaching a
situation (a chain that leaves the board, a stranded pawn, a forced capture) means playing up to it, and a bug report
is a screenshot that has to be rebuilt by hand. Two uses, both wanted:

- **Set up a situation by hand** to try a rule or a bot on it.
- **Capture a position from a real game** to replay it, keep it, continue it elsewhere, or send it with a bug report.

### Goals
- A position code: text that carries everything needed to carry on from a position, copied from any game and
  pasted into a new one.
- A board editor on the practice board.
- Positions saved by name in the browser.
- Practice and computer games can start from a position; online games can too, as an option ("continue online").

### Non-goals
- Saving positions to the account or sharing them through the server (the code is the sharing mechanism).
- Mid-move states: a code is always between moves, never in the middle of a chain.
- Changing how a normal game starts. The standard opening stays the default everywhere.

### Anti-goals
- Two ways of describing a position that can disagree. The editor, saved positions and online starts all read and
  write the same code.
- An online game whose start cannot be checked: both players' browsers must reach the same state from the stored
  start and the move log, as they do today.

## 2. Approaches

Considered: (a) a position code only, (b) an editor only, (c) both. Tex chose **both**: the code covers capturing and
sending positions, the editor covers building them, and the editor saves through the code. For online play Tex chose
a custom start as **an option, not the default**.

## 3. Design

### 3.1 The position code
A single line of text, versioned so codes written today keep loading after rule changes add fields:

`ck1/<board>/<side to move>/<chess moves left>/<castling>/<corners>/<quiet turns>/<turn>/<di passaggio>/<chess colour>/<turn had reset>`

- **Board:** the 10×10 grid including the transient ring, rank 9 down to rank 0, files z to i, in run-length form
  like chess FEN. Chess pieces by letter (reversed pawns marked); a checkers stack lists its pieces bottom to top,
  each with colour and pawn/king.
- **Everything else that changes play:** whose turn, whether chess is in its two-move opening turn, castling rights,
  corners visited, the 50-move count, the turn number, a pending di passaggio, the chess colour, and the mid-turn
  reset flag of chess's opening turn.
- **Not carried:** repetition history (it starts fresh at the loaded position) and results.
- Decoding is strict: a malformed or impossible code is rejected with a message saying what is wrong, never loaded
  half-way.

The engine owns the code (`encodePosition` / `decodePosition` next to the rules), so the editor, the UI and the
online path share one implementation.

### 3.2 Copy and load
- **Copy position** on every game screen (practice, computer, online, watching) copies the code of the position on
  the board.
- **Load position** on the practice board replaces the game with a pasted code or a saved position (asks first if
  moves have been made).
- **Play vs computer** gains "Start from": the opening (default), a pasted code or a saved position, plus the side to
  play as now.

### 3.3 Board editor (practice board)
- "Set up position" switches the practice board into editing: a palette of chess pieces (including a reversed pawn)
  and checkers (pawn or king, red or black), plus an eraser.
- Clicking a square places the chosen piece. A checker placed on a checkers stack goes on top of it; the eraser
  takes the top piece off a stack, or the whole chess piece.
- Settings beside the board: side to move, chess's opening two-move turn, castling, corners visited, chess colour.
- Checks before play: exactly one chess king; chess pieces only on the 8×8 board. A position that is already over
  (for example chess has no legal move) is allowed but says so.
- "Play from here" leaves editing and plays the position on the practice board; "Copy code" and "Save" are there too.
- The editor has its own address (`#/setup`), and every screen passes positions through a `start` parameter on its
  address, so a position can also be shared as a link.

### 3.4 Saved positions
- Kept in this browser (local storage) as name + code + date, newest first.
- Reachable from Load position, the editor and Play vs computer's "Start from". Rename and delete in place.

### 3.5 Online: start from a position (option)
- The create-game form gets a collapsed "Start from a position" option (off by default) that takes a code or a saved
  position. Practice and computer games get **Continue online**, which opens that form with the current position.
- The game document stores the start as `startCode` (the position code itself, so there is still only one way of
  describing a position) next to the existing snapshot. It is written at creation and never changes. Both browsers replay the move log from it, and the integrity check compares against it, exactly as
  they do from the opening today. A game without `startCode` behaves exactly as now.
- Firestore rules: allow `startCode` on create; when it is present, the first side to move may be either side
  (today chess must move first); updates may never change it.
- The lobby marks such games ("custom start") so a joiner knows before taking a seat.

## 4. Constraints
- Old online games, saved games and existing tests must behave exactly as before; nothing about the standard start
  changes.
- The code must round-trip every state the engine can produce: encode then decode gives back the same state
  (repetition history apart).
- Mobile: the editor palette must fit beside or under the board on a phone.

## 5. Left to the builder
- Exact characters of the board encoding and of each field, as long as it is one line, survives copy-paste through
  chat and email (no spaces or quotes), and is versioned.
- Palette layout and icons, reusing the existing piece drawings.
- Wording of buttons and messages, matching the site's tone.

## 6. Calls I made (check these)
1. A code never carries repetition history; repetition counts start at the loaded position.
2. Editor checks are limited to one chess king and chess pieces on the 8×8; anything else the engine can play is
   allowed, so odd test positions stay possible.
3. Saved positions live in the browser only, not in the account.
4. The server rules cannot run the engine, so they do not check that an online start position is legal. The
   integrity check still catches a move log or snapshot that disagrees with the stored start, and a joiner sees the
   "custom start" mark and the board before taking a seat.
5. The editor does not edit the 50-move count, the turn number or a pending di passaggio: a new setup starts them at
   zero / one / none, and a position loaded into the editor keeps its own.
6. When a code and a form disagree (the code's chess colour against Play vs computer's colour choice), the code
   wins, and the form shows the code's choice.
7. Undo on the practice board stops at the loaded position; move numbers continue from the code's turn number.
