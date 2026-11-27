'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const E = require('../engine.js');
const AI = require('../ai.js');

const at = (r, c) => r * 8 + c;
const EMPTY_ROW = '........';
const diagram = (rows, turn = E.BLACK) => E.stateFromDiagram(rows.join(''), turn);

/** Small seeded random number generator, so games are repeatable. */
function seeded(seed) {
    let a = seed >>> 0;
    return function () {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

/** Never takes the random-blunder branch, always picks the last of equal moves. */
const steady = () => 0.99;

test('returns null when there is no legal move', () => {
    const state = diagram(['.b......', EMPTY_ROW, EMPTY_ROW, EMPTY_ROW, EMPTY_ROW, EMPTY_ROW, EMPTY_ROW, EMPTY_ROW], E.RED);
    assert.equal(AI.chooseMove(state, { level: 'hard' }), null);
});

test('plays the only legal move without searching', () => {
    const state = diagram(['.b......', EMPTY_ROW, '...b....', '....r...', EMPTY_ROW, EMPTY_ROW, EMPTY_ROW, EMPTY_ROW]);
    const choice = AI.chooseMove(state, { level: 'hard' });
    assert.deepEqual(choice.move.path, [at(4, 5)]);
    assert.equal(choice.nodes, 0);
});

for (const level of ['easy', 'medium', 'hard']) {
    test(`${level}: does not hand over a man for nothing`, () => {
        // Moving to (4,3) lets red's man on (5,4) jump it; (4,1) is safe.
        const state = diagram([
            EMPTY_ROW,
            EMPTY_ROW,
            EMPTY_ROW,
            '..b.....',
            EMPTY_ROW,
            '....r...',
            EMPTY_ROW,
            '..r.....',
        ]);
        const choice = AI.chooseMove(state, { level, random: steady });
        assert.deepEqual(choice.move.path, [at(4, 1)]);
    });

    test(`${level}: chooses the capture that wins more`, () => {
        // Left: one man. Right: a double jump.
        const state = diagram([
            EMPTY_ROW,
            EMPTY_ROW,
            '...b....',
            '..r.r...',
            EMPTY_ROW,
            '......r.',
            EMPTY_ROW,
            EMPTY_ROW,
        ]);
        const choice = AI.chooseMove(state, { level, random: steady });
        assert.equal(choice.move.captures.length, 2);
    });
}

test('hard stays within its time budget', () => {
    const game = new E.Game();
    const started = Date.now();
    const choice = AI.chooseMove(game.state, { level: 'hard', timeMs: 300 });
    const elapsed = Date.now() - started;
    assert.ok(choice.move);
    assert.ok(choice.depth >= 4, `searched to depth ${choice.depth}`);
    assert.ok(elapsed < 600, `took ${elapsed} ms`);
});

/** Play a whole game between two levels; returns the result and the number of moves. */
function playOut(blackLevel, redLevel, random) {
    const game = new E.Game();
    while (!game.result) {
        const level = game.turn === E.BLACK ? blackLevel : redLevel;
        const choice = AI.chooseMove(game.state, { level, random, timeMs: 60 });
        game.play(choice.move);
        if (game.moves.length > 400) throw new Error('game did not end');
    }
    return { result: game.result, plies: game.moves.length };
}

test('computer games always reach a result', () => {
    for (let seed = 1; seed <= 3; seed++) {
        const { result } = playOut('medium', 'medium', seeded(seed));
        assert.ok(['no-pieces', 'blocked', 'forty-moves', 'repetition'].includes(result.reason));
    }
});

test('medium beats easy', () => {
    let wins = 0;
    let losses = 0;
    for (let seed = 1; seed <= 6; seed++) {
        const mediumIsBlack = seed % 2 === 0;
        const { result } = mediumIsBlack
            ? playOut('medium', 'easy', seeded(seed))
            : playOut('easy', 'medium', seeded(seed));
        const mediumColor = mediumIsBlack ? E.BLACK : E.RED;
        if (result.winner === mediumColor) wins++;
        else if (result.winner) losses++;
    }
    assert.ok(wins >= 5 && losses === 0, `medium won ${wins} and lost ${losses} of 6`);
});
