/*
 * Checkers: the page. Draws the board, takes clicks and keys, animates moves,
 * runs the computer's turn, and saves the game in localStorage so a reload
 * carries on where you left off. The rules live in engine.js, the computer
 * player in ai.js.
 */
(function () {
    'use strict';

    const E = window.CheckersEngine;
    const AI = window.CheckersAI;

    const STORAGE_KEY = 'checkers.v2';
    const COMPUTER_PAUSE_MS = 450; // the computer never answers faster than this, so its move can be followed
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const stepMs = () => (reducedMotion.matches ? 0 : 200);
    const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const nextFrame = (fn) => requestAnimationFrame(() => setTimeout(fn, 20));

    const $ = (id) => document.getElementById(id);
    const els = {
        board: $('board'),
        pieces: $('pieces'),
        seatTop: $('seat-top'),
        seatBottom: $('seat-bottom'),
        status: $('status'),
        note: $('note'),
        undo: $('undo'),
        hint: $('hint'),
        moves: $('moves'),
        movesEmpty: $('moves-empty'),
        movesScroll: $('moves-scroll'),
        form: $('new-game'),
        formNote: $('form-note'),
        result: $('result'),
        resultTitle: $('result-title'),
        resultDetail: $('result-detail'),
        playAgain: $('play-again'),
        closeResult: $('close-result'),
    };

    const CROWN =
        '<svg class="crown" viewBox="0 0 24 24" aria-hidden="true" focusable="false">' +
        '<path d="M3.5 16.8 2 7.6l5.3 4L12 4.6l4.7 7 5.3-4-1.5 9.2z"/>' +
        '<rect x="4" y="18.3" width="16" height="2.3" rx=".6"/></svg>';

    // The setup of the game on the board. The level may change mid-game; the rest is fixed per game.
    let setup = { opponent: 'computer', side: E.BLACK, level: 'medium' };
    let game = new E.Game();
    let token = 0; // bumped by a new game or an undo, so a computer move still in flight is dropped
    let thinking = false; // the computer is choosing a move
    let animating = false; // a piece is sliding
    let selection = null; // { from, at, step, moves }: the piece picked up and the moves it can still make
    let hint = null; // a suggested move, marked on the board
    let note = ''; // one line of feedback under the status
    let resultDismissed = false;
    let flipped = false; // true when black sits at the bottom
    let focusIndex = -1; // the board square that holds keyboard focus
    let historyVersion = 0;
    let renderedHistory = -1;

    const cells = new Array(64);
    const pieceEls = new Map(); // square index -> piece element

    // ---- Who is who -------------------------------------------------------

    const capitalize = (s) => s.charAt(0).toUpperCase() + s.slice(1);
    const vsComputer = () => setup.opponent === 'computer';
    const isComputerTurn = () => vsComputer() && !game.result && game.turn !== setup.side;
    const busy = () => thinking || animating;
    const canHumanMove = () => !busy() && !game.result && !isComputerTurn();
    // The picked-up piece has left its square (the move is under way but not yet played).
    const underway = () => selection !== null && selection.step > 0;
    // ...and it has more jumps to make.
    const midJump = () => underway() && selection.moves.some((m) => m.path.length > selection.step);

    function seatName(color) {
        if (!vsComputer()) return capitalize(color);
        return color === setup.side ? 'You' : 'Computer';
    }

    function displayPos(i) {
        const r = i >> 3;
        const c = i & 7;
        return flipped ? [7 - r, 7 - c] : [r, c];
    }

    function indexAt(displayRow, displayCol) {
        return flipped ? (7 - displayRow) * 8 + (7 - displayCol) : displayRow * 8 + displayCol;
    }

    // ---- Board and pieces -------------------------------------------------

    function buildBoard() {
        flipped = vsComputer() && setup.side === E.BLACK;
        els.board.textContent = '';
        for (let dr = 0; dr < 8; dr++) {
            const row = document.createElement('div');
            row.className = 'rank';
            row.setAttribute('role', 'row');
            for (let dc = 0; dc < 8; dc++) {
                const i = indexAt(dr, dc);
                const cell = document.createElement('div');
                cell.setAttribute('role', 'gridcell');
                cell.className = 'square ' + (E.isDarkSquare(i) ? 'dark' : 'light');
                cell.dataset.index = String(i);
                cell.tabIndex = -1;
                if (E.isDarkSquare(i)) {
                    const num = document.createElement('span');
                    num.className = 'num';
                    num.setAttribute('aria-hidden', 'true');
                    num.textContent = String(E.squareNumber(i));
                    cell.appendChild(num);
                }
                cells[i] = cell;
                row.appendChild(cell);
            }
            els.board.appendChild(row);
        }
        for (const el of pieceEls.values()) el.remove();
        pieceEls.clear();
        if (focusIndex < 0 || !E.isDarkSquare(focusIndex)) focusIndex = indexAt(7, 0);
        cells[focusIndex].tabIndex = 0;
    }

    function makePiece(piece) {
        const el = document.createElement('div');
        el.className = 'piece ' + E.colorOf(piece);
        el.innerHTML = '<span class="checker under"></span><span class="checker top">' + CROWN + '</span>';
        return el;
    }

    function place(el, i) {
        const [r, c] = displayPos(i);
        el.style.setProperty('--r', String(r));
        el.style.setProperty('--c', String(c));
    }

    /** Make the piece elements match the game's position. */
    function syncPieces() {
        const board = game.state.board;
        for (let i = 0; i < 64; i++) {
            const piece = board[i];
            let el = pieceEls.get(i);
            if (el && (piece === E.EMPTY || !el.classList.contains(E.colorOf(piece)))) {
                el.remove();
                pieceEls.delete(i);
                el = null;
            }
            if (piece === E.EMPTY) continue;
            if (!el) {
                el = makePiece(piece);
                els.pieces.appendChild(el);
                pieceEls.set(i, el);
            } else if (!el.classList.contains('king') && E.isKing(piece)) {
                el.classList.add('crowned'); // a man just became a king
            }
            place(el, i);
            el.classList.toggle('king', E.isKing(piece));
            el.classList.remove('taken', 'moving');
        }
    }

    /** Slide a piece one hop; a captured piece fades but stays until the move is complete. */
    function animateStep(from, to, captured) {
        const el = pieceEls.get(from);
        if (el) {
            pieceEls.delete(from);
            pieceEls.set(to, el);
            el.classList.add('moving');
            place(el, to);
        }
        if (captured !== null && captured !== undefined) {
            const victim = pieceEls.get(captured);
            if (victim) victim.classList.add('taken');
        }
        return delay(stepMs()).then(() => el && el.classList.remove('moving'));
    }

    // ---- Drawing ------------------------------------------------------------

    function selectionTargets() {
        const targets = new Set();
        if (!selection) return targets;
        for (const m of selection.moves) {
            if (m.path.length > selection.step) targets.add(m.path[selection.step]);
        }
        return targets;
    }

    function pieceName(piece) {
        return `${E.colorOf(piece)} ${E.isKing(piece) ? 'king' : 'man'}`;
    }

    function renderBoard() {
        const board = game.state.board;
        const humanTurn = canHumanMove();
        const capturing = game.legalMoves.length > 0 && game.legalMoves[0].captures.length > 0;
        const last = game.lastMove;
        const lastSquares = new Set(last ? [last.from, ...last.path] : []);
        const targets = busy() ? new Set() : selectionTargets();
        const movable = new Set(humanTurn && !midJump() ? game.legalMoves.map((m) => m.from) : []);
        const mustJump = humanTurn && capturing && !selection;
        const hintSquares = new Set(hint ? [hint.from, ...hint.path] : []);
        const taken = new Set(selection ? selection.moves[0].captures.slice(0, selection.step) : []);

        for (let i = 0; i < 64; i++) {
            const cell = cells[i];
            if (!E.isDarkSquare(i)) {
                cell.setAttribute('aria-label', 'Light square');
                continue;
            }
            const selected = selection !== null && selection.at === i;
            const flags = {
                last: lastSquares.has(i),
                selected,
                target: targets.has(i),
                capture: targets.has(i) && capturing,
                must: mustJump && movable.has(i),
                movable: movable.has(i) || targets.has(i),
                hint: hintSquares.has(i),
            };
            for (const [name, on] of Object.entries(flags)) cell.classList.toggle(name, on);
            cell.setAttribute('aria-selected', selected ? 'true' : 'false');

            // Describe what is shown, which mid-jump is not yet the game's position.
            let piece = board[i];
            if (underway()) {
                if (i === selection.at) piece = board[selection.from];
                else if (i === selection.from) piece = E.EMPTY;
            }
            const parts = [`Square ${E.squareNumber(i)}`, piece ? pieceName(piece) : 'empty'];
            if (taken.has(i)) parts.push('captured');
            if (selected) parts.push('picked up');
            if (flags.target) parts.push(capturing ? 'jump here' : 'move here');
            if (flags.must) parts.push('can jump');
            if (flags.hint) parts.push('hint');
            if (flags.last) parts.push('last move');
            cell.setAttribute('aria-label', parts.join(', '));
        }

        for (const [square, el] of pieceEls) {
            el.classList.toggle('lifted', selection !== null && square === selection.at);
        }
    }

    function renderSeat(el, color, counts) {
        const own = counts[color];
        const other = counts[E.opponent(color)];
        const captured = 12 - other.men - other.kings;
        const toMove = !game.result && game.turn === color;
        el.className = `seat ${color}${toMove ? ' to-move' : ''}`;
        el.textContent = '';

        const chip = document.createElement('span');
        chip.className = 'chip';
        const name = document.createElement('span');
        name.className = 'seat-name';
        name.textContent = seatName(color);
        const flag = document.createElement('span');
        flag.className = 'seat-flag';
        flag.textContent = thinking && toMove ? 'thinking' : 'to move';
        const tally = document.createElement('span');
        tally.className = 'seat-tally';
        const total = own.men + own.kings;
        tally.textContent = `${total} ${total === 1 ? 'piece' : 'pieces'}` +
            (own.kings ? `, ${own.kings} ${own.kings === 1 ? 'king' : 'kings'}` : '');

        const caps = document.createElement('span');
        caps.className = 'captures';
        if (captured > 0) {
            caps.setAttribute('aria-label', `Captured ${captured}`);
            for (let k = 0; k < captured; k++) {
                const mini = document.createElement('span');
                mini.className = 'mini ' + E.opponent(color);
                caps.appendChild(mini);
            }
        }
        el.append(chip, name, flag, tally, caps);
    }

    function renderSeats() {
        const counts = E.countPieces(game.state.board);
        const topColor = flipped ? E.RED : E.BLACK;
        renderSeat(els.seatTop, topColor, counts);
        renderSeat(els.seatBottom, E.opponent(topColor), counts);
    }

    function describeResult(result) {
        if (!result.winner) {
            return {
                title: 'Draw',
                detail: result.reason === 'repetition'
                    ? 'The same position came up three times.'
                    : 'Forty moves each without a capture or a man moving.',
            };
        }
        const loser = E.opponent(result.winner);
        const lack = result.reason === 'no-pieces' ? 'pieces' : 'moves';
        if (vsComputer()) {
            return result.winner === setup.side
                ? { title: 'You win', detail: `The computer has no ${lack} left.` }
                : { title: 'The computer wins', detail: `You have no ${lack} left.` };
        }
        return { title: `${capitalize(result.winner)} wins`, detail: `${capitalize(loser)} has no ${lack} left.` };
    }

    function statusText() {
        if (game.result) {
            const { title, detail } = describeResult(game.result);
            return `${title}. ${detail}`;
        }
        if (thinking) return 'The computer is thinking…';
        const capturing = game.legalMoves[0].captures.length > 0;
        if (vsComputer()) {
            if (midJump()) return 'Keep jumping.';
            return capturing ? 'Your move. You must jump.' : 'Your move.';
        }
        const name = capitalize(game.turn);
        if (midJump()) return `${name}: keep jumping.`;
        return capturing ? `${name} must jump.` : `${name} to move.`;
    }

    function undoCount() {
        const total = game.moves.length;
        if (!vsComputer()) return total > 0 ? 1 : 0;
        // Go back to the latest position where it was your turn, taking back at least one of your moves.
        for (let n = 1; n <= total; n++) {
            if (game.states[total - n].turn === setup.side) return n;
        }
        return 0;
    }

    function renderMoves() {
        if (renderedHistory === historyVersion) return;
        renderedHistory = historyVersion;
        const moves = game.moves;
        els.moves.textContent = '';
        // Every game starts from the opening position, so black has the even plies.
        for (let k = 0; k < moves.length; k += 2) {
            const tr = document.createElement('tr');
            const th = document.createElement('th');
            th.scope = 'row';
            th.textContent = String(k / 2 + 1);
            tr.appendChild(th);
            for (const ply of [k, k + 1]) {
                const td = document.createElement('td');
                if (ply < moves.length) {
                    td.textContent = E.formatMove(moves[ply]);
                    if (ply === moves.length - 1) td.className = 'latest';
                }
                tr.appendChild(td);
            }
            els.moves.appendChild(tr);
        }
        els.movesEmpty.hidden = moves.length > 0;
        els.movesScroll.scrollTop = els.movesScroll.scrollHeight;
    }

    function renderResult() {
        const show = game.result !== null && !resultDismissed && !busy();
        if (show) {
            const { title, detail } = describeResult(game.result);
            els.resultTitle.textContent = title;
            els.resultDetail.textContent = detail;
            if (els.result.hidden) {
                els.result.hidden = false;
                els.playAgain.focus({ preventScroll: true });
            }
        } else {
            els.result.hidden = true;
        }
    }

    function renderForm() {
        const values = readForm();
        const friend = values.opponent === 'friend';
        for (const fs of els.form.querySelectorAll('[data-computer-only]')) fs.hidden = friend;
        const pending = values.opponent !== setup.opponent || (!friend && values.side !== setup.side);
        els.formNote.hidden = !pending;
        els.form.classList.toggle('pending', pending);
    }

    function setText(el, text) {
        if (el.textContent !== text) el.textContent = text;
    }

    function render() {
        renderBoard();
        renderSeats();
        renderMoves();
        // Live regions: write only on change, so screen readers do not repeat unchanged text.
        setText(els.status, statusText());
        setText(els.note, note);
        els.undo.disabled = animating || undoCount() === 0;
        els.hint.disabled = !canHumanMove() || midJump();
        renderForm();
        renderResult();
    }

    // ---- Playing --------------------------------------------------------------

    function setFocus(i, moveFocus) {
        if (cells[focusIndex]) cells[focusIndex].tabIndex = -1;
        focusIndex = i;
        cells[i].tabIndex = 0;
        if (moveFocus) cells[i].focus();
    }

    function activate(i) {
        setFocus(i, false);
        if (!canHumanMove()) return;
        note = '';

        if (selection && selectionTargets().has(i)) {
            advance(i);
            return;
        }
        if (midJump()) {
            note = 'Finish the jump on a marked square, or press Esc to start the move again.';
            render();
            return;
        }

        const piece = game.state.board[i];
        if (piece !== E.EMPTY && E.colorOf(piece) === game.turn) {
            if (selection && selection.from === i) {
                selection = null; // clicking the picked-up piece puts it back
            } else {
                const moves = game.legalMoves.filter((m) => m.from === i);
                if (moves.length > 0) {
                    selection = { from: i, at: i, step: 0, moves };
                    if (hint && hint.from !== i) hint = null;
                } else {
                    selection = null;
                    note = game.legalMoves[0].captures.length > 0
                        ? 'A jump is available, and jumps are compulsory. The pieces that can jump are ringed.'
                        : 'That piece has no moves.';
                }
            }
        } else {
            selection = null;
        }
        render();
    }

    async function advance(i) {
        const step = selection.step;
        const moves = selection.moves.filter((m) => m.path[step] === i);
        const captured = moves[0].captures.length > 0 ? moves[0].captures[step] : null;
        const from = selection.at;
        selection = { from: selection.from, at: i, step: step + 1, moves };
        hint = null;

        const mine = token;
        animating = true;
        render();
        await animateStep(from, i, captured);
        if (mine !== token) return;
        animating = false;

        const complete = moves.find((m) => m.path.length === step + 1);
        if (complete) {
            selection = null;
            commit(complete);
        } else {
            render(); // more jumps to make with this piece
        }
    }

    function cancelSelection() {
        if (!selection || busy()) return;
        if (underway()) {
            // Slide the piece back to where the move started; nothing has been played yet.
            const el = pieceEls.get(selection.at);
            if (el) {
                pieceEls.delete(selection.at);
                pieceEls.set(selection.from, el);
            }
        }
        selection = null;
        note = '';
        syncPieces();
        render();
    }

    function commit(move) {
        game.play(move);
        historyVersion++;
        selection = null;
        hint = null;
        resultDismissed = false;
        syncPieces();
        save();
        render();
        computerTurn();
    }

    function computerTurn() {
        if (!isComputerTurn() || thinking) return;
        const mine = token;
        thinking = true;
        render();
        const started = performance.now();
        // Give the browser a frame to show "thinking" before the search holds the page.
        nextFrame(async () => {
            if (mine !== token) return;
            const choice = AI.chooseMove(game.state, { level: setup.level });
            await delay(Math.max(0, COMPUTER_PAUSE_MS - (performance.now() - started)));
            if (mine !== token || !choice) return;

            const move = choice.move;
            animating = true;
            render();
            let at = move.from;
            for (let k = 0; k < move.path.length; k++) {
                await animateStep(at, move.path[k], move.captures.length > 0 ? move.captures[k] : null);
                if (mine !== token) return;
                at = move.path[k];
            }
            animating = false;
            thinking = false;
            note = `The computer played ${E.formatMove(move)}.`;
            commit(move);
        });
    }

    function undo() {
        if (animating) return;
        const n = undoCount();
        if (n === 0) return;
        token++;
        thinking = false;
        game.undo(n);
        historyVersion++;
        selection = null;
        hint = null;
        resultDismissed = false;
        note = n > 1 ? 'Your last move and the computer’s reply were undone.' : 'Move undone.';
        syncPieces();
        save();
        render();
        computerTurn();
    }

    function showHint() {
        if (!canHumanMove() || midJump()) return;
        const mine = token;
        const ply = game.moves.length;
        note = 'Looking for a good move…';
        render();
        nextFrame(() => {
            if (mine !== token || ply !== game.moves.length || !canHumanMove()) return;
            const choice = AI.chooseMove(game.state, { level: 'hard', timeMs: 500 });
            if (!choice) return;
            hint = choice.move;
            selection = {
                from: hint.from,
                at: hint.from,
                step: 0,
                moves: game.legalMoves.filter((m) => m.from === hint.from),
            };
            note = `Hint: ${E.formatMove(hint)}, striped on the board.`;
            render();
        });
    }

    function newGame(values) {
        token++;
        thinking = false;
        animating = false;
        setup = { opponent: values.opponent, side: values.side, level: values.level };
        game = new E.Game();
        historyVersion++;
        selection = null;
        hint = null;
        note = '';
        resultDismissed = false;
        buildBoard();
        syncPieces();
        save();
        render();
        computerTurn();
    }

    // ---- Settings and saving ----------------------------------------------------

    function readForm() {
        const f = els.form.elements;
        return { opponent: f.opponent.value, side: f.side.value, level: f.level.value };
    }

    function writeForm(values) {
        const f = els.form.elements;
        f.opponent.value = values.opponent;
        f.side.value = values.side;
        f.level.value = values.level;
    }

    function save() {
        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify({ setup, moves: game.toMoveList() }));
        } catch {
            // Storage can be unavailable (private browsing, file:// in some browsers); the game still works.
        }
    }

    function load() {
        let data = null;
        try {
            data = JSON.parse(localStorage.getItem(STORAGE_KEY));
        } catch {
            return;
        }
        if (!data || typeof data !== 'object') return;
        const s = data.setup || {};
        if (['computer', 'friend'].includes(s.opponent) && [E.BLACK, E.RED].includes(s.side) && AI.LEVELS[s.level]) {
            setup = { opponent: s.opponent, side: s.side, level: s.level };
        }
        if (Array.isArray(data.moves)) {
            try {
                game = E.Game.fromMoveList(data.moves);
            } catch {
                game = new E.Game(); // a saved game that no longer replays: start fresh
            }
        }
    }

    // ---- Events -----------------------------------------------------------------

    els.board.addEventListener('click', (e) => {
        const cell = e.target.closest('.square');
        if (cell) activate(Number(cell.dataset.index));
    });

    els.board.addEventListener('keydown', (e) => {
        let [r, c] = displayPos(focusIndex);
        switch (e.key) {
            case 'ArrowUp': r--; break;
            case 'ArrowDown': r++; break;
            case 'ArrowLeft': c--; break;
            case 'ArrowRight': c++; break;
            case 'Home': c = 0; break;
            case 'End': c = 7; break;
            case 'Enter':
            case ' ':
                e.preventDefault();
                activate(focusIndex);
                return;
            default:
                return;
        }
        e.preventDefault();
        r = Math.min(7, Math.max(0, r));
        c = Math.min(7, Math.max(0, c));
        setFocus(indexAt(r, c), true);
    });

    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
            if (!els.result.hidden) {
                resultDismissed = true;
                render();
                cells[focusIndex].focus();
            } else {
                cancelSelection();
            }
            return;
        }
        const inField = e.target instanceof HTMLElement && e.target.matches('input, textarea, select');
        if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z' && !inField) {
            e.preventDefault();
            undo();
        }
    });

    els.pieces.addEventListener('animationend', (e) => {
        const piece = e.target.closest('.piece');
        if (piece) piece.classList.remove('crowned');
    });

    els.undo.addEventListener('click', undo);
    els.hint.addEventListener('click', showHint);

    els.form.addEventListener('change', (e) => {
        if (e.target.name === 'level') {
            setup.level = readForm().level;
            save();
        }
        renderForm();
    });

    els.form.addEventListener('submit', (e) => {
        e.preventDefault();
        newGame(readForm());
    });

    els.playAgain.addEventListener('click', () => {
        newGame(setup);
        cells[focusIndex].focus();
    });

    els.closeResult.addEventListener('click', () => {
        resultDismissed = true;
        render();
        cells[focusIndex].focus();
    });

    // ---- Start --------------------------------------------------------------------

    load();
    writeForm(setup);
    buildBoard();
    syncPieces();
    render();
    computerTurn();
})();
