# 3D view and graphics pass — design

Status: draft for Tex's approval, 2026-12-09.

## Intent

Playtesters asked for nicer graphics and a 3D option. Tex will supply CAD models of the pieces later; until then the 3D
view uses placeholder shapes. Nothing about the rules or the online protocol changes.

## Decisions (Tex, 2026-12-09)

- A **real 3D view** (option 1), switched on with a toggle; the flat board stays the default.
- **All four graphics changes**: a raised frame round the board, soft shadows under pieces, checkers with a rim so stacks
  read better, and moves that slide instead of jumping.

## Approaches considered

1. **Real 3D scene (chosen).** three.js draws the board and pieces with a tilted camera; clicks are mapped back to
   squares. CAD models load in later. About 150 KB more to download, but only when 3D is switched on.
2. 3D-looking images on the flat board: pieces pre-rendered from the models. Lighter, but the board stays flat and every
   model change means re-rendering images.

## How it works

- **One controller, two renderers.** The 3D view is a second renderer beside `renderBoard`. It takes the same state and
  `BoardOptions` and reports clicks as the same `{ f, r }` grid positions, including the margin cells used for off-board
  landings. The input controller, the count column, the action bar and the move list are unchanged.
- **Loaded on demand.** `three` is imported dynamically the first time 3D is switched on, so the 2D site does not grow.
- **The toggle** sits with Flip board and Hints ("3D: on/off"). The choice is remembered like the hints choice. If the
  browser cannot do WebGL, the toggle says so and the flat board stays.
- **The scene.** A board slab with the 8×8 squares and the transient ring in the same colours as 2D, inside the raised
  frame. The camera looks down at about 50° from the player's side and turns with Flip board; it does not orbit in this
  pass. Labels sit outside the ring, as in 2D. Targets, the selected square, the last move and threat hints appear as
  rings and outlines on the squares, following the Hints switch.
- **Placeholder pieces.** Chess pieces are lathe-turned profiles, one per kind (the knight gets a block head). The reversed
  pawn is drawn upside down, as in 2D. Checkers are rimmed discs stacked in their real order, with a gold band marking a
  king.
- **CAD later.** Pieces come from a small model registry (`kind → model`). Placeholders and loaded models fill the same
  slot, so swapping in the CAD files is a data change. glTF/GLB loads directly; STEP, STL or OBJ files are converted to
  GLB first.
- **Drawing on demand.** The scene redraws when the state, selection or size changes, and during a slide, not on a
  constant loop.
- **Sliding moves.** After each move the moved piece slides from its old square to its new one (along each hop of a jump
  chain) in about 0.25 s, in both views. Reduced-motion settings turn the slide off.
- **2D polish.** A raised frame round the grid, a soft shadow under each piece, and a rim on every checker disc.

## Testing

- Unit tests for the pure parts: grid ↔ world coordinates in both orientations, which model each piece uses, stack heights,
  the slide path for each move type, and the remembered toggle.
- jsdom has no WebGL: the 3D module is never imported in unit tests except through a stub.
- Headless Chrome (software WebGL): screenshots of the 3D view in both orientations, and a click-through game in 3D that
  checks clicks land on the right squares, including an off-board landing.

## Assumptions (mine; please check)

1. The camera is fixed (tilted, turning only with Flip board); orbiting the view is left for later.
2. The 2D flat board stays the default; 3D is opt-in per player.
3. Placeholder pieces use the existing piece colours (white or black chess, red or black checkers), not new materials.
4. Sliding applies to every move shown, including the computer's replies and the opponent's online moves.
5. Your CAD files will be one model per piece kind (K, Q, R, B, N, P, checker); any format is fine.
6. No sound effects in this pass.

## Not in this pass

Orbit camera, textures from photos (wood, felt), sound, and the real CAD models.
