/*
 * Checkers rules engine: American checkers / English draughts on an 8x8 board.
 *
 * Pure logic, no DOM. It runs as a classic <script> in the browser (exposed as
 * window.CheckersEngine) and as a CommonJS module in Node (for the tests).
 *
 * Board: a flat array of 64 numbers, index = row * 8 + col, row 0 at the top.
 * Black starts on rows 0-2 and moves down; red starts on rows 5-7 and moves up.
 * Pieces only stand on dark squares, where (row + col) is odd.
 *
 * Rules implemented:
 *   - Black moves first.
 *   - Men move one square diagonally forward; kings move forward or backward.
 *   - Captures are compulsory. A capture is a whole sequence of jumps by one
 *     piece: once a piece starts jumping it must keep jumping while it can.
 *     Any capturing sequence may be chosen (not necessarily the longest).
 *   - A piece cannot be jumped twice in one sequence, and captured pieces stay
 *     on the board (blocking) until the sequence ends.
 *   - A man that reaches the far row is crowned and its move ends there.
 *   - The side to move loses when it has no legal move (no pieces, or blocked).
 *   - Draw after 40 moves by each side with no capture and no man moving, or
 *     when the same position (same side to move) occurs for the third time.
 */
(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) {
        module.exports = api;
    } else {
        root.CheckersEngine = api;
    }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
    'use strict';

    const BLACK = 'black';
    const RED = 'red';

    const EMPTY = 0;
    const BLACK_MAN = 1;
    const BLACK_KING = 2;
    const RED_MAN = 3;
    const RED_KING = 4;

    /** 40 moves by each side without a capture or a man moving. */
    const DRAW_QUIET_PLIES = 80;

    // Directions: 0 up-left, 1 up-right, 2 down-left, 3 down-right ("up" is toward row 0).
    const DIRS = [[-1, -1], [-1, 1], [1, -1], [1, 1]];
    const UP = [0, 1];
    const DOWN = [2, 3];
    const ALL = [0, 1, 2, 3];

    // STEP[i][d]: the neighbouring square in direction d, or -1 off the board.
    // JUMP[i][d]: the square two steps away in direction d, or -1.
    const STEP = [];
    const JUMP = [];
    for (let i = 0; i < 64; i++) {
        const r = i >> 3;
        const c = i & 7;
        STEP[i] = DIRS.map(([dr, dc]) => (onBoard(r + dr, c + dc) ? (r + dr) * 8 + (c + dc) : -1));
        JUMP[i] = DIRS.map(([dr, dc]) => (onBoard(r + 2 * dr, c + 2 * dc) ? (r + 2 * dr) * 8 + (c + 2 * dc) : -1));
    }

    function onBoard(r, c) {
        return r >= 0 && r < 8 && c >= 0 && c < 8;
    }

    function isDarkSquare(index) {
        return (((index >> 3) + (index & 7)) & 1) === 1;
    }

    function colorOf(piece) {
        if (piece === BLACK_MAN || piece === BLACK_KING) return BLACK;
        if (piece === RED_MAN || piece === RED_KING) return RED;
        return null;
    }

    function isKing(piece) {
        return piece === BLACK_KING || piece === RED_KING;
    }

    function opponent(color) {
        return color === BLACK ? RED : BLACK;
    }

    /** The row on which a man of this colour is crowned. */
    function crowningRow(color) {
        return color === BLACK ? 7 : 0;
    }

    function kingOf(color) {
        return color === BLACK ? BLACK_KING : RED_KING;
    }

    function directionsOf(piece) {
        if (isKing(piece)) return ALL;
        return piece === BLACK_MAN ? DOWN : UP;
    }

    function createInitialState() {
        const board = new Array(64).fill(EMPTY);
        for (let i = 0; i < 64; i++) {
            if (!isDarkSquare(i)) continue;
            const r = i >> 3;
            if (r < 3) board[i] = BLACK_MAN;
            else if (r > 4) board[i] = RED_MAN;
        }
        return { board, turn: BLACK, quietPlies: 0 };
    }

    /**
     * Build a state from a picture of the board, for tests and puzzles.
     * Rows top to bottom; per square: "." empty, "b"/"B" black man/king, "r"/"R" red man/king.
     * Whitespace is ignored, so light squares can be written as "." too.
     */
    function stateFromDiagram(diagram, turn = BLACK, quietPlies = 0) {
        const chars = diagram.replace(/\s+/g, '');
        if (chars.length !== 64) throw new Error(`A diagram needs 64 squares, got ${chars.length}`);
        const codes = { '.': EMPTY, b: BLACK_MAN, B: BLACK_KING, r: RED_MAN, R: RED_KING };
        const board = [];
        for (let i = 0; i < 64; i++) {
            const piece = codes[chars[i]];
            if (piece === undefined) throw new Error(`Unknown square "${chars[i]}" at ${i}`);
            if (piece !== EMPTY && !isDarkSquare(i)) throw new Error(`Piece on a light square at ${i}`);
            board.push(piece);
        }
        return { board, turn, quietPlies };
    }

    // Scratch space for the jump search: marks pieces already captured in the current sequence.
    const taken = new Uint8Array(64);

    function collectJumps(board, from, at, color, dirs, isMan, path, captures, out) {
        let extended = false;
        for (let k = 0; k < dirs.length; k++) {
            const d = dirs[k];
            const to = JUMP[at][d];
            if (to < 0 || board[to] !== EMPTY) continue;
            const over = STEP[at][d];
            const victim = board[over];
            if (victim === EMPTY || taken[over] || colorOf(victim) === color) continue;

            extended = true;
            path.push(to);
            captures.push(over);
            taken[over] = 1;
            if (isMan && (to >> 3) === crowningRow(color)) {
                // Crowning ends the move, even if the new king could jump again.
                out.push({ from, path: path.slice(), captures: captures.slice() });
            } else {
                collectJumps(board, from, to, color, dirs, isMan, path, captures, out);
            }
            path.pop();
            captures.pop();
            taken[over] = 0;
        }
        if (!extended && path.length > 0) {
            out.push({ from, path: path.slice(), captures: captures.slice() });
        }
    }

    /**
     * Every legal move for the side to move. A move is
     * { from, path: [landing squares...], captures: [captured squares...] }.
     * If any capture exists, only captures are returned.
     */
    function getLegalMoves(state) {
        const board = state.board;
        const color = state.turn;
        const jumps = [];
        for (let i = 0; i < 64; i++) {
            const piece = board[i];
            if (piece === EMPTY || colorOf(piece) !== color) continue;
            // Lift the piece so a king's sequence may pass over or land on its own start square.
            board[i] = EMPTY;
            collectJumps(board, i, i, color, directionsOf(piece), !isKing(piece), [], [], jumps);
            board[i] = piece;
        }
        if (jumps.length > 0) return jumps;

        const steps = [];
        for (let i = 0; i < 64; i++) {
            const piece = board[i];
            if (piece === EMPTY || colorOf(piece) !== color) continue;
            const dirs = directionsOf(piece);
            for (let k = 0; k < dirs.length; k++) {
                const to = STEP[i][dirs[k]];
                if (to >= 0 && board[to] === EMPTY) steps.push({ from: i, path: [to], captures: [] });
            }
        }
        return steps;
    }

    /** Apply a legal move and return the new state. The input state is not changed. */
    function applyMove(state, move) {
        const board = state.board.slice();
        const piece = board[move.from];
        const color = colorOf(piece);
        board[move.from] = EMPTY;
        for (let k = 0; k < move.captures.length; k++) board[move.captures[k]] = EMPTY;
        const to = move.path[move.path.length - 1];
        board[to] = !isKing(piece) && (to >> 3) === crowningRow(color) ? kingOf(color) : piece;
        const progress = move.captures.length > 0 || !isKing(piece);
        return {
            board,
            turn: opponent(state.turn),
            quietPlies: progress ? 0 : state.quietPlies + 1,
        };
    }

    function samePath(a, b) {
        if (a.length !== b.length) return false;
        for (let k = 0; k < a.length; k++) if (a[k] !== b[k]) return false;
        return true;
    }

    /** Find the legal move with this start square and landing path, or null. */
    function findMove(moves, from, path) {
        for (const move of moves) {
            if (move.from === from && samePath(move.path, path)) return move;
        }
        return null;
    }

    /** Official checkers square number (1-32) of a dark square, or null for a light one. */
    function squareNumber(index) {
        if (!isDarkSquare(index)) return null;
        return (index >> 3) * 4 + ((index & 7) >> 1) + 1;
    }

    /** Board index of an official square number (1-32). */
    function squareIndex(number) {
        const n = number - 1;
        const r = Math.floor(n / 4);
        const c = (n % 4) * 2 + (r % 2 === 0 ? 1 : 0);
        return r * 8 + c;
    }

    /** Standard notation: "11-15" for a move, "15x24" or "6x15x22" for captures. */
    function formatMove(move) {
        const squares = [move.from, ...move.path].map(squareNumber);
        if (move.captures.length === 0) return `${squares[0]}-${squares[squares.length - 1]}`;
        return squares.join('x');
    }

    function countPieces(board) {
        const counts = { black: { men: 0, kings: 0 }, red: { men: 0, kings: 0 } };
        for (const piece of board) {
            if (piece === BLACK_MAN) counts.black.men++;
            else if (piece === BLACK_KING) counts.black.kings++;
            else if (piece === RED_MAN) counts.red.men++;
            else if (piece === RED_KING) counts.red.kings++;
        }
        return counts;
    }

    function positionKey(state) {
        return state.turn + ':' + state.board.join('');
    }

    /**
     * A game in progress: the history of positions, the moves played,
     * the legal moves now, and the result once the game is over.
     */
    class Game {
        constructor(start) {
            this.reset(start);
        }

        reset(start = createInitialState()) {
            this.states = [{ board: start.board.slice(), turn: start.turn, quietPlies: start.quietPlies }];
            this.moves = [];
            this._refresh();
        }

        get state() {
            return this.states[this.states.length - 1];
        }

        get turn() {
            return this.state.turn;
        }

        get legalMoves() {
            return this._legal;
        }

        /** null while the game goes on; otherwise { winner, reason } (winner null for a draw). */
        get result() {
            return this._result;
        }

        get lastMove() {
            return this.moves.length ? this.moves[this.moves.length - 1] : null;
        }

        /** Play a move given as { from, path }. Throws if it is not legal. Returns the full move. */
        play(move) {
            if (this._result) throw new Error('The game is over');
            const legal = findMove(this._legal, move.from, move.path);
            if (!legal) throw new Error('Illegal move');
            this.states.push(applyMove(this.state, legal));
            this.moves.push(legal);
            this._refresh();
            return legal;
        }

        /** Take back up to `count` moves. Returns how many were taken back. */
        undo(count = 1) {
            const n = Math.min(count, this.moves.length);
            for (let k = 0; k < n; k++) {
                this.states.pop();
                this.moves.pop();
            }
            if (n > 0) this._refresh();
            return n;
        }

        /** How many times the current position has occurred (including now). */
        repetitions() {
            const key = positionKey(this.state);
            let count = 0;
            for (let k = this.states.length - 1; k >= 0; k--) {
                if (positionKey(this.states[k]) === key) count++;
                // Nothing before a capture or a man move can come back.
                if (this.states[k].quietPlies === 0) break;
            }
            return count;
        }

        /** The moves as plain arrays [from, ...path], for saving. */
        toMoveList() {
            return this.moves.map((m) => [m.from, ...m.path]);
        }

        /** Replay a saved move list. Throws if any move in it is illegal. */
        static fromMoveList(list, start) {
            const game = new Game(start);
            for (const [from, ...path] of list) game.play({ from, path });
            return game;
        }

        _refresh() {
            this._legal = getLegalMoves(this.state);
            this._result = this._computeResult();
        }

        _computeResult() {
            const s = this.state;
            if (this._legal.length === 0) {
                const hasPieces = s.board.some((p) => colorOf(p) === s.turn);
                return { winner: opponent(s.turn), reason: hasPieces ? 'blocked' : 'no-pieces' };
            }
            if (s.quietPlies >= DRAW_QUIET_PLIES) return { winner: null, reason: 'forty-moves' };
            if (this.repetitions() >= 3) return { winner: null, reason: 'repetition' };
            return null;
        }
    }

    return {
        BLACK,
        RED,
        EMPTY,
        BLACK_MAN,
        BLACK_KING,
        RED_MAN,
        RED_KING,
        DRAW_QUIET_PLIES,
        STEP,
        JUMP,
        isDarkSquare,
        colorOf,
        isKing,
        opponent,
        createInitialState,
        stateFromDiagram,
        getLegalMoves,
        applyMove,
        findMove,
        squareNumber,
        squareIndex,
        formatMove,
        countPieces,
        positionKey,
        Game,
    };
});
