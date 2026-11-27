# Checkers

Checkers in the browser, with American rules (English draughts), a computer
opponent at three levels, and a two-player mode on one screen. Plain HTML, CSS
and JavaScript: no build step and no dependencies.

## Play

Open `index.html` in a browser. It works straight from the file system.

- Click a piece, then a marked square. A gold dot is a move and a gold ring is a jump.
- Keyboard: arrow keys move around the board, Enter or Space picks up and puts
  down, Esc puts a piece back (also in the middle of a multi-jump), Ctrl+Z undoes.
- **Undo move** takes back your last move (and the computer's reply).
  **Show a hint** asks the computer for your best move and stripes it on the board.
- The game is saved in the browser, so a reload carries on where you left off.

## Rules

- Black moves first. Men move one square diagonally forward.
- Captures are compulsory. A capture is the whole sequence of jumps with one
  piece: keep jumping while you can. Any capturing sequence may be chosen.
- A man reaching the far row is crowned, and that ends its move. Kings move and
  capture backward as well.
- You lose when you have no legal move: no pieces left, or all blocked.
- Draw after 40 moves each with no capture and no man moving, or when the same
  position comes up a third time.

Squares carry the standard 1-32 numbers, and the scoresheet uses standard
notation: `11-15` for a move, `15x22` or `6x15x24` for captures.

## Computer levels

| Level  | How it plays |
|--------|--------------|
| Easy   | Looks two moves ahead without following exchanges through, and now and then plays a random move. |
| Medium | Searches five moves ahead, following every capture sequence to the end, and varies among near-equal moves. |
| Hard   | Searches as deep as it can in 0.9 s (about 12 moves from the opening). |

## Files

| File | What it is |
|------|------------|
| `engine.js` | The rules: moves, multi-jumps, crowning, game end, draws, notation. No DOM. |
| `ai.js` | The computer player: alpha-beta search with an evaluation of material, position and endgame play. |
| `app.js` | The page: board, pieces and animation, clicks and keys, computer turns, saving. |
| `index.html`, `style.css` | Markup and styles. |
| `test/` | Tests for the engine and the computer player. |

## Tests

Needs Node 20 or later.

```sh
npm run check   # syntax check of every script, then the tests
npm test        # tests only
```
