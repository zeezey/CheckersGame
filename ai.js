/*
 * Computer player for the checkers engine.
 *
 * Negamax search with alpha-beta pruning. At the search horizon, positions
 * with a capture pending are searched further (captures are compulsory, so
 * stopping in the middle of an exchange would misjudge it). Quiet moves are
 * ordered by a history heuristic. "Hard" deepens iteratively until its time
 * budget runs out; "easy" and "medium" search to a fixed depth and choose
 * among the moves that score close to the best one, so games vary.
 *
 * Exposed as window.CheckersAI in the browser and as a CommonJS module in Node.
 */
(function (root, factory) {
    const isNode = typeof module === 'object' && module.exports;
    const engine = isNode ? require('./engine.js') : root.CheckersEngine;
    const api = factory(engine);
    if (isNode) {
        module.exports = api;
    } else {
        root.CheckersAI = api;
    }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (E) {
    'use strict';

    const WIN = 100000;
    const INF = WIN + 1000;
    const MAX_PLY = 64;
    const TIMEOUT = { timeout: true };

    const MAN_VALUE = 100;
    const KING_VALUE = 150;

    /**
     * depth:      plies searched (hard: the deepest it may go).
     * timeMs:     hard's time budget; easy and medium are not timed.
     * margin:     choose at random among moves within this many points of the best.
     * quiescence: keep searching pending captures past the horizon.
     * blunder:    chance of playing a random legal move instead.
     */
    const LEVELS = {
        easy: { depth: 2, margin: 30, quiescence: false, blunder: 0.15 },
        medium: { depth: 5, margin: 12, quiescence: true, blunder: 0 },
        hard: { depth: 40, timeMs: 900, margin: 0, quiescence: true, blunder: 0 },
    };

    // Piece-square tables, from black's point of view (black moves toward row 7).
    const MAN_BLACK = new Array(64).fill(0);
    const MAN_RED = new Array(64).fill(0);
    const KING_TABLE = new Array(64).fill(0);
    for (let i = 0; i < 64; i++) {
        if (!E.isDarkSquare(i)) continue;
        const r = i >> 3;
        const c = i & 7;
        let v = r * 3; // advancing toward the crowning row
        if (r === 0) v += c === 1 || c === 5 ? 12 : 4; // home row guard; squares 1 and 3 form the "bridge"
        if ((r === 3 || r === 4) && c >= 2 && c <= 5) v += 6; // centre
        if (c === 0 || c === 7) v -= 2; // edge men are safe but do little
        MAN_BLACK[i] = v;
        MAN_RED[63 - i] = v; // red's table is black's, turned around
        const dist = Math.abs(r - 3.5) + Math.abs(c - 3.5);
        KING_TABLE[i] = Math.round(12 - dist * 2.5); // kings belong in the middle
    }

    /** Static score of a position, positive when black stands better. */
    function evaluateForBlack(board) {
        let blackMen = 0;
        let blackKings = 0;
        let redMen = 0;
        let redKings = 0;
        let positional = 0;
        for (let i = 0; i < 64; i++) {
            const p = board[i];
            if (p === E.EMPTY) continue;
            if (p === E.BLACK_MAN) {
                blackMen++;
                positional += MAN_BLACK[i];
            } else if (p === E.BLACK_KING) {
                blackKings++;
                positional += KING_TABLE[i];
            } else if (p === E.RED_MAN) {
                redMen++;
                positional -= MAN_RED[i];
            } else {
                redKings++;
                positional -= KING_TABLE[i];
            }
        }
        const blackMaterial = blackMen * MAN_VALUE + blackKings * KING_VALUE;
        const redMaterial = redMen * MAN_VALUE + redKings * KING_VALUE;
        const diff = blackMaterial - redMaterial;
        let score = diff + positional;

        // When ahead, trading pieces makes the lead count for more.
        score += Math.round((diff * 500) / (blackMaterial + redMaterial + 200));

        // In the endgame the side that is ahead should hunt with its kings
        // instead of shuffling, or the game drifts into a forty-move draw.
        const pieces = blackMen + blackKings + redMen + redKings;
        if (pieces <= 8 && diff !== 0) {
            const hunter = diff > 0 ? E.BLACK : E.RED;
            score += (diff > 0 ? -1 : 1) * 3 * huntDistance(board, hunter);
        }
        return score;
    }

    /** Sum, over the hunter's kings, of the distance to the nearest enemy piece. */
    function huntDistance(board, hunter) {
        let total = 0;
        for (let i = 0; i < 64; i++) {
            const p = board[i];
            if (!E.isKing(p) || E.colorOf(p) !== hunter) continue;
            let nearest = 8;
            for (let j = 0; j < 64; j++) {
                const q = board[j];
                if (q === E.EMPTY || E.colorOf(q) === hunter) continue;
                const d = Math.max(Math.abs((i >> 3) - (j >> 3)), Math.abs((i & 7) - (j & 7)));
                if (d < nearest) nearest = d;
            }
            total += nearest;
        }
        return total;
    }

    /** Static score from the point of view of the side to move. */
    function evaluate(state) {
        const s = evaluateForBlack(state.board);
        return state.turn === E.BLACK ? s : -s;
    }

    function landing(move) {
        return move.path[move.path.length - 1];
    }

    function orderMoves(moves, ctx) {
        if (moves.length < 2) return;
        const key = (m) => m.captures.length * 100000 + ctx.history[m.from * 64 + landing(m)];
        moves.sort((a, b) => key(b) - key(a));
    }

    function negamax(state, depth, alpha, beta, ply, ctx) {
        if ((++ctx.nodes & 1023) === 0 && ctx.now() > ctx.deadline) throw TIMEOUT;

        const moves = E.getLegalMoves(state);
        if (moves.length === 0) return -WIN + ply; // no move: lost (sooner is worse)
        if (state.quietPlies >= E.DRAW_QUIET_PLIES) return 0;

        if (depth <= 0) {
            const capturePending = moves[0].captures.length > 0;
            if (!capturePending || !ctx.quiescence || ply >= MAX_PLY) return evaluate(state);
        }

        orderMoves(moves, ctx);
        const nextDepth = depth > 0 ? depth - 1 : 0;
        let best = -INF;
        for (const move of moves) {
            const score = -negamax(E.applyMove(state, move), nextDepth, -beta, -alpha, ply + 1, ctx);
            if (score > best) {
                best = score;
                if (score > alpha) {
                    alpha = score;
                    if (alpha >= beta) {
                        if (move.captures.length === 0 && depth > 0) {
                            ctx.history[move.from * 64 + landing(move)] += depth * depth;
                        }
                        break;
                    }
                }
            }
        }
        return best;
    }

    function newContext(level, now, deadline) {
        return {
            nodes: 0,
            now,
            deadline,
            quiescence: level.quiescence,
            history: new Int32Array(64 * 64),
        };
    }

    function shuffle(list, random) {
        for (let i = list.length - 1; i > 0; i--) {
            const j = Math.floor(random() * (i + 1));
            [list[i], list[j]] = [list[j], list[i]];
        }
        return list;
    }

    /** Exact score of every root move at a fixed depth. */
    function scoreAllMoves(state, moves, depth, ctx) {
        return moves.map((move) => ({
            move,
            score: -negamax(E.applyMove(state, move), depth - 1, -INF, INF, 1, ctx),
        }));
    }

    /** Best root move at one depth (scores of the other moves are only bounds). */
    function searchRoot(state, moves, depth, ctx) {
        let alpha = -INF;
        let best = { move: moves[0], score: -INF };
        for (const move of moves) {
            const score = -negamax(E.applyMove(state, move), depth - 1, -INF, -alpha, 1, ctx);
            if (score > best.score) best = { move, score };
            if (score > alpha) alpha = score;
        }
        return best;
    }

    /**
     * Choose a move for the side to move.
     * options: { level: 'easy'|'medium'|'hard', random: () => [0,1), timeMs, now: () => ms }
     * Returns { move, score, depth, nodes } or null if there is no legal move.
     */
    function chooseMove(state, options = {}) {
        const level = LEVELS[options.level] || LEVELS.medium;
        const random = options.random || Math.random;
        const now = options.now || (() => Date.now());

        const moves = E.getLegalMoves(state);
        if (moves.length === 0) return null;
        if (moves.length === 1) return { move: moves[0], score: 0, depth: 0, nodes: 0 };

        shuffle(moves, random); // equal moves come out in a different order each game

        if (level.blunder && random() < level.blunder) {
            return { move: moves[0], score: 0, depth: 0, nodes: 0 };
        }

        if (level.margin > 0) {
            const ctx = newContext(level, now, Infinity);
            const scored = scoreAllMoves(state, moves, level.depth, ctx);
            const best = Math.max(...scored.map((s) => s.score));
            // Never pass up a forced win, and never walk into a forced loss by chance.
            const margin = Math.abs(best) > WIN - 1000 ? 0 : level.margin;
            const pool = scored.filter((s) => s.score >= best - margin);
            const pick = pool[Math.floor(random() * pool.length)];
            return { move: pick.move, score: pick.score, depth: level.depth, nodes: ctx.nodes };
        }

        const timeMs = options.timeMs ?? level.timeMs ?? Infinity;
        const start = now();
        const ctx = newContext(level, now, start + timeMs);
        let result = { move: moves[0], score: 0, depth: 0, nodes: 0 };
        for (let depth = 1; depth <= level.depth; depth++) {
            try {
                const best = searchRoot(state, moves, depth, ctx);
                result = { move: best.move, score: best.score, depth, nodes: ctx.nodes };
                // Search the best move first at the next depth.
                moves.splice(moves.indexOf(best.move), 1);
                moves.unshift(best.move);
            } catch (err) {
                if (err !== TIMEOUT) throw err;
                break;
            }
            if (Math.abs(result.score) > WIN - 1000) break; // a forced win or loss is settled
            if (now() - start > timeMs * 0.4) break; // the next depth would not finish in time
        }
        result.nodes = ctx.nodes;
        return result;
    }

    return { LEVELS, WIN, chooseMove, evaluate, evaluateForBlack };
});
