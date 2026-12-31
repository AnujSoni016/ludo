/* Ludo rules engine: pure functions, no DOM. Works in the browser and in Node (for tests).
 *
 * Token progress values (relative to the token's own colour):
 *   -1        in the yard (home base)
 *   0 .. 50   on the shared 52-square track (0 = the colour's start square)
 *   51 .. 55  in the colour's private home column
 *   56        reached the centre (finished)
 */
(function (root) {
  'use strict';

  const COLORS = ['red', 'green', 'yellow', 'blue']; // clockwise play order
  const START = { red: 0, green: 13, yellow: 26, blue: 39 };
  const SAFE = new Set([0, 8, 13, 21, 26, 34, 39, 47]); // start squares + star squares
  const HOME = -1;
  const LAST_TRACK = 50;
  const FINISH = 56;
  const TRACK_LEN = 52;

  const clone = (s) => JSON.parse(JSON.stringify(s));

  /** Absolute track index (0..51) for a token, or null when not on the shared track. */
  function trackIndex(color, p) {
    return p >= 0 && p <= LAST_TRACK ? (START[color] + p) % TRACK_LEN : null;
  }

  function createGame(players) {
    if (!Array.isArray(players) || players.length < 2 || players.length > 4) throw new Error('Need 2 to 4 players');
    const used = new Set();
    for (const p of players) {
      if (!COLORS.includes(p.color) || used.has(p.color)) throw new Error('Each player needs a different colour');
      used.add(p.color);
    }
    const sorted = players.slice().sort((a, b) => COLORS.indexOf(a.color) - COLORS.indexOf(b.color));
    return {
      v: 1,
      players: sorted.map((p) => ({
        name: String(p.name || p.color).slice(0, 14),
        color: p.color,
        type: p.type === 'cpu' ? 'cpu' : 'human',
        tokens: [HOME, HOME, HOME, HOME],
      })),
      current: 0,
      phase: 'roll', // 'roll' | 'move' | 'over'
      dice: null,
      sixes: 0, // consecutive sixes in the current turn
      winner: null,
      turn: 1,
    };
  }

  function canMove(p, dice) {
    if (p === FINISH) return false;
    if (p === HOME) return dice === 6;
    return p + dice <= FINISH; // exact roll needed for the centre
  }

  function movableTokens(s) {
    if (s.phase !== 'move') return [];
    const out = [];
    s.players[s.current].tokens.forEach((p, i) => { if (canMove(p, s.dice)) out.push(i); });
    return out;
  }

  function nextTurn(s) {
    s.current = (s.current + 1) % s.players.length;
    s.sixes = 0;
    s.phase = 'roll';
    s.turn++;
  }

  /** Apply a dice roll. Returns { state, outcome, player, movable }.
   *  outcome: 'move' | 'noMove' (turn passes) | 'noMoveExtra' (a 6 with no move: roll again) | 'threeSixes' */
  function roll(state, value) {
    if (state.phase !== 'roll') throw new Error('Not time to roll');
    if (!Number.isInteger(value) || value < 1 || value > 6) throw new Error('Bad dice value');
    const s = clone(state);
    const player = s.current;
    s.dice = value;
    if (value === 6) {
      s.sixes++;
      if (s.sixes >= 3) { nextTurn(s); return { state: s, outcome: 'threeSixes', player, movable: [] }; }
    } else {
      s.sixes = 0;
    }
    s.phase = 'move';
    const movable = movableTokens(s);
    if (movable.length === 0) {
      if (value === 6) { s.phase = 'roll'; return { state: s, outcome: 'noMoveExtra', player, movable }; }
      nextTurn(s);
      return { state: s, outcome: 'noMove', player, movable };
    }
    return { state: s, outcome: 'move', player, movable };
  }

  /** Move token `ti` of the current player by the rolled value. */
  function move(state, ti) {
    if (state.phase !== 'move') throw new Error('Not time to move');
    if (!movableTokens(state).includes(ti)) throw new Error('That token cannot move');
    const s = clone(state);
    const me = s.current;
    const pl = s.players[me];
    const from = pl.tokens[ti];
    const d = s.dice;
    let to, path;
    if (from === HOME) { to = 0; path = [0]; }
    else { to = from + d; path = []; for (let k = from + 1; k <= to; k++) path.push(k); }
    pl.tokens[ti] = to;

    const captures = [];
    const idx = trackIndex(pl.color, to);
    if (idx !== null && !SAFE.has(idx)) {
      s.players.forEach((op, pi) => {
        if (pi === me) return;
        op.tokens.forEach((q, qi) => {
          if (trackIndex(op.color, q) === idx) { captures.push({ player: pi, token: qi, from: q }); op.tokens[qi] = HOME; }
        });
      });
    }

    const reached = to === FINISH;
    const won = pl.tokens.every((p) => p === FINISH);
    let extra = false;
    if (won) {
      s.phase = 'over';
      s.winner = me;
    } else {
      extra = d === 6 || captures.length > 0 || reached;
      if (extra) { s.phase = 'roll'; if (d !== 6) s.sixes = 0; }
      else nextTurn(s);
    }
    return { state: s, player: me, token: ti, from, to, path, captures, reached, won, extra };
  }

  /** How many opponent tokens could land on absolute track index `idx` with one roll. */
  function threatsAt(s, me, idx) {
    let n = 0;
    s.players.forEach((op, pi) => {
      if (pi === me) return;
      op.tokens.forEach((q) => {
        if (q < 0 || q > LAST_TRACK) return;
        const dist = (idx - trackIndex(op.color, q) + TRACK_LEN) % TRACK_LEN;
        if (dist >= 1 && dist <= 6 && q + dist <= LAST_TRACK) n++;
      });
    });
    return n;
  }

  /** Computer player: score every legal move and pick the best. */
  function chooseMove(state, rnd = Math.random) {
    const mv = movableTokens(state);
    if (!mv.length) return null;
    const me = state.current;
    const color = state.players[me].color;
    let best = mv[0], bestScore = -Infinity;
    for (const ti of mv) {
      const r = move(state, ti);
      let sc = 0;
      if (r.won) sc += 10000;
      for (const c of r.captures) sc += 120 + Math.max(0, c.from);
      if (r.reached) sc += 90;
      if (r.from === HOME) sc += 70;
      const toIdx = trackIndex(color, r.to);
      const fromIdx = trackIndex(color, r.from);
      if (toIdx !== null) sc += SAFE.has(toIdx) ? 20 : -35 * threatsAt(r.state, me, toIdx);
      else if (r.to > LAST_TRACK && r.from <= LAST_TRACK) sc += 30; // into the home column
      if (fromIdx !== null && !SAFE.has(fromIdx)) sc += 25 * threatsAt(state, me, fromIdx);
      sc += r.to * 0.4 + rnd() * 2;
      if (sc > bestScore) { bestScore = sc; best = ti; }
    }
    return best;
  }

  /** Check a saved game before trusting it. */
  function isValidState(s) {
    try {
      if (!s || s.v !== 1 || !Array.isArray(s.players)) return false;
      if (s.players.length < 2 || s.players.length > 4) return false;
      const used = new Set();
      for (const p of s.players) {
        if (!COLORS.includes(p.color) || used.has(p.color)) return false;
        used.add(p.color);
        if (typeof p.name !== 'string' || !['human', 'cpu'].includes(p.type)) return false;
        if (!Array.isArray(p.tokens) || p.tokens.length !== 4) return false;
        if (!p.tokens.every((t) => Number.isInteger(t) && t >= HOME && t <= FINISH)) return false;
      }
      if (!Number.isInteger(s.current) || s.current < 0 || s.current >= s.players.length) return false;
      if (!['roll', 'move', 'over'].includes(s.phase)) return false;
      if (s.phase === 'move' && (!Number.isInteger(s.dice) || movableTokens(s).length === 0)) return false;
      if (s.phase === 'over' && s.winner == null) return false;
      if (!Number.isInteger(s.sixes) || s.sixes < 0 || s.sixes > 2) return false;
      return true;
    } catch (e) { return false; }
  }

  const api = { COLORS, START, SAFE, HOME, LAST_TRACK, FINISH, TRACK_LEN,
    trackIndex, createGame, canMove, movableTokens, roll, move, threatsAt, chooseMove, isValidState };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Ludo = api;
})(typeof self !== 'undefined' ? self : this);
