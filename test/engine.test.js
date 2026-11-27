'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const E = require('../engine.js');

const at = (r, c) => r * 8 + c;

/** Diagram rows top to bottom; dark squares are where (row + col) is odd. */
function diagram(rows, turn = E.BLACK, quietPlies = 0) {
    return E.stateFromDiagram(rows.join(''), turn, quietPlies);
}

const EMPTY_ROW = '........';

test('the opening position has 12 men a side and black has 7 moves', () => {
    const game = new E.Game();
    const counts = E.countPieces(game.state.board);
    assert.deepEqual(counts, { black: { men: 12, kings: 0 }, red: { men: 12, kings: 0 } });
    assert.equal(game.turn, E.BLACK);
    const notation = game.legalMoves.map(E.formatMove).sort();
    assert.deepEqual(notation, ['10-14', '10-15', '11-15', '11-16', '12-16', '9-13', '9-14']);
    assert.equal(game.result, null);
});

test('square numbers follow the standard 1-32 layout and round-trip', () => {
    assert.equal(E.squareNumber(at(0, 1)), 1);
    assert.equal(E.squareNumber(at(0, 7)), 4);
    assert.equal(E.squareNumber(at(1, 0)), 5);
    assert.equal(E.squareNumber(at(7, 6)), 32);
    assert.equal(E.squareNumber(at(0, 0)), null);
    for (let n = 1; n <= 32; n++) assert.equal(E.squareNumber(E.squareIndex(n)), n);
});

test('captures are compulsory', () => {
    const state = diagram([
        '.b......',
        EMPTY_ROW,
        '...b....',
        '....r...',
        EMPTY_ROW,
        EMPTY_ROW,
        EMPTY_ROW,
        EMPTY_ROW,
    ]);
    const moves = E.getLegalMoves(state);
    assert.equal(moves.length, 1);
    assert.deepEqual(moves[0], { from: at(2, 3), path: [at(4, 5)], captures: [at(3, 4)] });
});

test('a piece that starts jumping must keep jumping', () => {
    const state = diagram([
        '.b......',
        '..r.....',
        EMPTY_ROW,
        '....r...',
        EMPTY_ROW,
        EMPTY_ROW,
        EMPTY_ROW,
        EMPTY_ROW,
    ]);
    const moves = E.getLegalMoves(state);
    assert.equal(moves.length, 1);
    assert.deepEqual(moves[0].path, [at(2, 3), at(4, 5)]);
    assert.deepEqual(moves[0].captures, [at(1, 2), at(3, 4)]);
    assert.equal(E.formatMove(moves[0]), '1x10x19');
});

test('when two captures are possible, either may be chosen', () => {
    const state = diagram([
        EMPTY_ROW,
        EMPTY_ROW,
        '...b....',
        '..r.r...',
        EMPTY_ROW,
        EMPTY_ROW,
        EMPTY_ROW,
        EMPTY_ROW,
    ]);
    const landings = E.getLegalMoves(state).map((m) => m.path[0]).sort((a, b) => a - b);
    assert.deepEqual(landings, [at(4, 1), at(4, 5)]);
});

test('men cannot move or capture backward; kings can', () => {
    const rows = [
        EMPTY_ROW,
        EMPTY_ROW,
        EMPTY_ROW,
        '....r...',
        '...b....',
        EMPTY_ROW,
        EMPTY_ROW,
        EMPTY_ROW,
    ];
    const man = E.getLegalMoves(diagram(rows));
    assert.ok(man.every((m) => m.captures.length === 0));
    assert.deepEqual(man.map((m) => m.path[0]).sort((a, b) => a - b), [at(5, 2), at(5, 4)]);

    rows[4] = '...B....';
    const king = E.getLegalMoves(diagram(rows));
    assert.equal(king.length, 1);
    assert.deepEqual(king[0], { from: at(4, 3), path: [at(2, 5)], captures: [at(3, 4)] });
});

test('a man is crowned on the far row and its move ends there', () => {
    const state = diagram([
        EMPTY_ROW,
        EMPTY_ROW,
        EMPTY_ROW,
        EMPTY_ROW,
        EMPTY_ROW,
        '..b.....',
        '...r.r..',
        EMPTY_ROW,
    ]);
    const moves = E.getLegalMoves(state);
    assert.equal(moves.length, 1);
    assert.deepEqual(moves[0].path, [at(7, 4)]);
    const after = E.applyMove(state, moves[0]);
    assert.equal(after.board[at(7, 4)], E.BLACK_KING);
    assert.equal(after.board[at(6, 5)], E.RED_MAN, 'the new king may not jump on in the same move');
    assert.equal(after.turn, E.RED);
});

test('a king may circle back to its start square but never jumps a piece twice', () => {
    const state = diagram([
        EMPTY_ROW,
        EMPTY_ROW,
        '...B....',
        '..r.r...',
        EMPTY_ROW,
        '..r.r...',
        EMPTY_ROW,
        EMPTY_ROW,
    ]);
    const moves = E.getLegalMoves(state);
    const longest = Math.max(...moves.map((m) => m.captures.length));
    assert.equal(longest, 4);
    for (const m of moves) assert.equal(new Set(m.captures).size, m.captures.length);
    const loop = moves.find((m) => m.captures.length === 4);
    assert.equal(loop.path[loop.path.length - 1], at(2, 3));
    const after = E.applyMove(state, loop);
    assert.equal(after.board[at(2, 3)], E.BLACK_KING);
    assert.deepEqual(E.countPieces(after.board).red, { men: 0, kings: 0 });
});

test('looking for moves leaves the board untouched, and applyMove returns a new state', () => {
    const game = new E.Game();
    const before = game.state.board.slice();
    E.getLegalMoves(game.state);
    assert.deepEqual(game.state.board, before);
    E.applyMove(game.state, game.legalMoves[0]);
    assert.deepEqual(game.state.board, before);
    assert.equal(game.turn, E.BLACK);
});

test('the side with no pieces left loses', () => {
    const state = diagram(['.b......', EMPTY_ROW, EMPTY_ROW, EMPTY_ROW, EMPTY_ROW, EMPTY_ROW, EMPTY_ROW, EMPTY_ROW], E.RED);
    const game = new E.Game(state);
    assert.deepEqual(game.result, { winner: E.BLACK, reason: 'no-pieces' });
});

test('the side that cannot move loses even with pieces left', () => {
    const state = diagram([
        '.....r..',
        EMPTY_ROW,
        EMPTY_ROW,
        EMPTY_ROW,
        EMPTY_ROW,
        EMPTY_ROW,
        '.b......',
        'r.r.....',
    ]);
    const game = new E.Game(state);
    assert.deepEqual(game.result, { winner: E.RED, reason: 'blocked' });
});

test('forty moves each without a capture or a man moving is a draw', () => {
    const rows = ['.B......', EMPTY_ROW, EMPTY_ROW, EMPTY_ROW, EMPTY_ROW, EMPTY_ROW, EMPTY_ROW, '......R.'];
    const game = new E.Game(diagram(rows, E.BLACK, E.DRAW_QUIET_PLIES - 1));
    assert.equal(game.result, null);
    game.play({ from: at(0, 1), path: [at(1, 2)] });
    assert.deepEqual(game.result, { winner: null, reason: 'forty-moves' });

    // A man move resets the count.
    const withMan = diagram(['.B......', EMPTY_ROW, EMPTY_ROW, EMPTY_ROW, '...b....', EMPTY_ROW, EMPTY_ROW, '......R.'], E.BLACK, 50);
    assert.equal(E.applyMove(withMan, { from: at(4, 3), path: [at(5, 2)], captures: [] }).quietPlies, 0);
});

test('the same position a third time is a draw', () => {
    const rows = ['.B......', EMPTY_ROW, EMPTY_ROW, EMPTY_ROW, EMPTY_ROW, EMPTY_ROW, EMPTY_ROW, '......R.'];
    const game = new E.Game(diagram(rows));
    const shuffle = [
        { from: at(0, 1), path: [at(1, 2)] },
        { from: at(7, 6), path: [at(6, 5)] },
        { from: at(1, 2), path: [at(0, 1)] },
        { from: at(6, 5), path: [at(7, 6)] },
    ];
    for (const move of shuffle) game.play(move);
    assert.equal(game.repetitions(), 2);
    assert.equal(game.result, null);
    for (const move of shuffle) game.play(move);
    assert.deepEqual(game.result, { winner: null, reason: 'repetition' });
    assert.throws(() => game.play(shuffle[0]), /over/);
});

test('illegal moves are refused', () => {
    const game = new E.Game();
    assert.throws(() => game.play({ from: E.squareIndex(11), path: [E.squareIndex(19)] }), /Illegal/);
    assert.throws(() => game.play({ from: E.squareIndex(22), path: [E.squareIndex(18)] }), /Illegal/, 'red may not move first');
});

test('undo restores the previous position', () => {
    const game = new E.Game();
    const start = game.state.board.slice();
    game.play({ from: E.squareIndex(11), path: [E.squareIndex(15)] });
    game.play({ from: E.squareIndex(23), path: [E.squareIndex(19)] });
    assert.equal(game.undo(2), 2);
    assert.deepEqual(game.state.board, start);
    assert.equal(game.turn, E.BLACK);
    assert.equal(game.legalMoves.length, 7);
    assert.equal(game.undo(), 0);
});

test('a saved move list replays to the same position', () => {
    const game = new E.Game();
    const line = ['11-15', '22-18', '15x22', '25x18', '8-11'];
    for (const notation of line) {
        const move = game.legalMoves.find((m) => E.formatMove(m) === notation);
        assert.ok(move, `${notation} is legal`);
        game.play(move);
    }
    assert.equal(game.legalMoves.every((m) => m.captures.length === 0), true);

    const copy = E.Game.fromMoveList(JSON.parse(JSON.stringify(game.toMoveList())));
    assert.deepEqual(copy.state, game.state);
    assert.deepEqual(copy.moves.map(E.formatMove), line);
    assert.throws(() => E.Game.fromMoveList([[0, 9]]), /Illegal/);
});
