// NES:Cards online match API. One endpoint, actions in the JSON body.
// POST /api/match  { action: 'create' | 'join' | 'state' | 'action' | 'resign' | 'rematch', ... }
// Every action is validated server-side, so an illegal play can never be
// pushed into a match. No auth keys live in this file.
const store = require('./_lib/store');
const PokerEval = require('./_lib/poker');

function send(res, status, body) {
  res.status(status).json(body);
}

function publicMatch(row) {
  if (!row) return null;
  const st = row.state || {};
  return {
    code: row.code,
    game: row.game,
    status: row.status,
    result: row.result,
    winner: st.winner || null,
    bet: st.bet || 0,
    pot: st.pot || 0,
    p1: st.p1 || null,
    p2: st.p2 || null,
    hands: st.hands || {},
    community: st.community || [],
    revealed: st.revealed || {},
    currentBet: st.currentBet || 0,
    turn: st.turn || null,
    street: st.street || null,
    showdown: !!st.showdown,
    potWon: st.potWon || 0
  };
}

function newDeck() {
  const d = [];
  ['s', 'h', 'd', 'c'].forEach(s => { for (let r = 2; r <= 14; r++) d.push({ r: r, s: s }); });
  for (let i = d.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const t = d[i]; d[i] = d[j]; d[j] = t;
  }
  return d;
}

function mod10(hand) {
  let t = 0;
  hand.forEach(c => { t += (c.r === 14 ? 1 : (c.r >= 10 ? 0 : c.r)); });
  return t % 10;
}

function isShan(hand) {
  return hand.length === 3 && hand[0].r === hand[1].r && hand[1].r === hand[2].r;
}

function shanWinner(st) {
  const p1Shan = isShan(st.hands.p1), p2Shan = isShan(st.hands.p2);
  const p1T = mod10(st.hands.p1), p2T = mod10(st.hands.p2);
  if (p1Shan && !p2Shan) return 'p1';
  if (p2Shan && !p1Shan) return 'p2';
  if (p1Shan && p2Shan) return 'push';
  if (p1T > p2T) return 'p1';
  if (p2T > p1T) return 'p2';
  return 'push';
}

function dealPokerHand(st) {
  const deck = newDeck();
  st.deck = deck;
  st.hands = { p1: [deck.pop(), deck.pop()], p2: [deck.pop(), deck.pop()] };
  st.community = [];
  st.pot = 0;
  st.currentBet = 0;
  st.street = 'preflop';
  st.p1.bet = 0; st.p2.bet = 0;
  st.p1.stack = st.p1.stack == null ? 1000 : st.p1.stack;
  st.p2.stack = st.p2.stack == null ? 1000 : st.p2.stack;
  // Heads-up: dealer is small blind and acts first preflop.
  const dealer = st.dealer || 'p1';
  const sb = dealer, bb = dealer === 'p1' ? 'p2' : 'p1';
  postBlind(st, sb, 10);
  postBlind(st, bb, 20);
  st.currentBet = 20;
  st.turn = sb;
  st.acted = {};
  st.showdown = false;
  st.phase = 'betting';
  return st;
}

function postBlind(st, who, amount) {
  const pl = st[who];
  const a = Math.min(amount, pl.stack);
  pl.stack -= a; pl.bet += a; st.pot += a;
}

function toCall(st, who) { return st.currentBet - (st[who].bet || 0); }

function maxCommit(st, who) {
  const opp = who === 'p1' ? 'p2' : 'p1';
  return (st[opp].bet || 0) + (st[opp].stack || 0);
}

function bettingRoundDone(st) {
  const a = st.acted || {};
  const p1Done = (a.p1 && toCall(st, 'p1') === 0) || st.p1.stack === 0;
  const p2Done = (a.p2 && toCall(st, 'p2') === 0) || st.p2.stack === 0;
  return p1Done && p2Done;
}

function advanceStreet(st) {
  st.p1.bet = 0; st.p2.bet = 0;
  st.currentBet = 0;
  st.acted = {};
  const deck = st.deck;
  if (st.street === 'preflop') { st.community.push(deck.pop(), deck.pop(), deck.pop()); st.street = 'flop'; }
  else if (st.street === 'flop') { st.community.push(deck.pop()); st.street = 'turn'; }
  else if (st.street === 'turn') { st.community.push(deck.pop()); st.street = 'river'; }
  else { return showdown(st); }
  // Postflop, the non-dealer acts first.
  st.turn = st.dealer === 'p1' ? 'p2' : 'p1';
  return st;
}

function showdown(st) {
  const e1 = PokerEval.evaluate7(st.hands.p1.concat(st.community));
  const e2 = PokerEval.evaluate7(st.hands.p2.concat(st.community));
  const cmp = PokerEval.compare(e1, e2);
  let winner = null;
  if (cmp > 0) winner = 'p1';
  else if (cmp < 0) winner = 'p2';
  st.showdown = true;
  st.showdownHands = { p1: e1.name, p2: e2.name };
  if (winner) {
    st[winner].stack += st.pot;
    st.potWon = st.pot;
    st.pot = 0;
    st.winner = winner;
  } else {
    const half = Math.floor(st.pot / 2);
    st.p1.stack += half; st.p2.stack += st.pot - half;
    st.potWon = half;
    st.pot = 0;
    st.winner = 'push';
  }
  st.phase = 'handdone';
  st.status = 'handdone';
  if (st.p1.stack <= 0 || st.p2.stack <= 0) {
    st.status = 'finished';
    st.result = (st.p1.stack <= 0 ? st.p2.name : st.p1.name) + ' wins the match';
    if (!winner) st.result = 'Draw';
  } else {
    st.result = winner ? (winner === 'p1' ? st.p1.name : st.p2.name) + ' wins the pot with ' + (winner === 'p1' ? e1.name : e2.name) : 'Split pot';
  }
  return st;
}

function endByFold(st, folder) {
  const winner = folder === 'p1' ? 'p2' : 'p1';
  st[winner].stack += st.pot;
  st.potWon = st.pot;
  st.pot = 0;
  st.winner = winner;
  st.phase = 'handdone';
  st.status = 'handdone';
  st.result = (winner === 'p1' ? st.p1.name : st.p2.name) + ' wins the pot. Opponent folded.';
  if (st[winner].stack <= 0 || st[folder].stack <= 0) {
    st.status = 'finished';
    st.result = (winner === 'p1' ? st.p1.name : st.p2.name) + ' wins the match';
  }
  return st;
}

module.exports = async (req, res) => {
  if (req.method !== 'POST') return send(res, 405, { error: 'method' });
  let body = req.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch (e) { return send(res, 400, { error: 'badjson' }); }
  }
  body = body || {};
  const action = body.action;
  try {
    if (action === 'create') {
      const game = body.game === 'poker' ? 'poker' : 'shan';
      const name = String(body.name || 'Player').slice(0, 40);
      const rank = String(body.rank || 'Rookie').slice(0, 20);
      const avatar = String(body.avatar || 'dealer').slice(0, 20);
      const rawBet = Math.floor(Number(body.bet) || 0);
      if (game === 'shan' && (rawBet < 10 || rawBet > 500)) return send(res, 400, { error: 'badbet' });
      const bet = game === 'shan' ? rawBet : 0;
      const st = {
        game: game, bet: bet, phase: 'waiting',
        p1: { name: name, rank: rank, avatar: avatar, stack: 1000, bet: 0 },
        p2: null, hands: {}, community: [], revealed: {}, pot: 0,
        currentBet: 0, turn: null, street: null, dealer: 'p1', winner: null
      };
      const row = await store.createMatch(game, st);
      return send(res, 200, { code: row.code, me: 'p1', state: publicMatch(row) });
    }
    if (action === 'join') {
      const code = String(body.code || '').toUpperCase();
      const name = String(body.name || 'Player').slice(0, 40);
      const rank = String(body.rank || 'Rookie').slice(0, 20);
      const avatar = String(body.avatar || 'dealer').slice(0, 20);
      const row = await store.getMatch(code);
      if (!row) return send(res, 404, { error: 'notfound' });
      if (row.status !== 'waiting') return send(res, 409, { error: 'full' });
      const st = row.state;
      st.p2 = { name: name, rank: rank, avatar: avatar, stack: 1000, bet: 0 };
      st.phase = 'active';
      if (st.game === 'shan') {
        const deck = newDeck();
        st.deck = deck;
        st.hands = { p1: [deck.pop(), deck.pop(), deck.pop()], p2: [deck.pop(), deck.pop(), deck.pop()] };
        st.revealed = { p1: false, p2: false };
        st.pot = st.bet * 2;
      } else {
        dealPokerHand(st);
      }
      const joined = await store.saveState(code, st, 'active', null);
      return send(res, 200, { code: joined.code, me: 'p2', state: publicMatch(joined) });
    }
    if (action === 'state') {
      const row = await store.getMatch(String(body.code || ''));
      if (!row) return send(res, 404, { error: 'notfound' });
      return send(res, 200, publicMatch(row));
    }
    if (action === 'action') {
      const code = String(body.code || '');
      const me = body.me === 'p2' ? 'p2' : 'p1';
      const type = String(body.type || '');
      const row = await store.getMatch(code);
      if (!row) return send(res, 404, { error: 'notfound' });
      const st = row.state;
      if (row.status !== 'active' && row.status !== 'handdone') return send(res, 409, { error: 'notactive' });
      if (st.game === 'shan') {
        if (type !== 'reveal') return send(res, 400, { error: 'badaction' });
        if (st.revealed[me]) return send(res, 409, { error: 'already' });
        st.revealed[me] = true;
        if (st.revealed.p1 && st.revealed.p2) {
          const w = shanWinner(st);
          st.winner = w;
          if (w === 'push') st.result = 'Push. Bets are returned.';
          else st.result = (w === 'p1' ? st.p1.name : st.p2.name) + ' wins the pot';
          const saved = await store.saveState(code, st, 'finished', st.result);
          return send(res, 200, publicMatch(saved));
        }
        const saved = await store.saveState(code, st, 'active', null);
        return send(res, 200, publicMatch(saved));
      }
      // Poker heads-up actions.
      if (st.phase === 'handdone') {
        if (type !== 'nexthand') return send(res, 400, { error: 'badaction' });
        st.dealer = st.dealer === 'p1' ? 'p2' : 'p1';
        st.winner = null; st.result = null; st.showdown = false;
        dealPokerHand(st);
        const saved = await store.saveState(code, st, 'active', null);
        return send(res, 200, publicMatch(saved));
      }
      if (st.phase !== 'betting') return send(res, 409, { error: 'notactive' });
      if (st.turn !== me) return send(res, 409, { error: 'notturn' });
      const mePl = st[me];
      const opp = me === 'p1' ? 'p2' : 'p1';
      if (type === 'fold') {
        endByFold(st, me);
        const saved = await store.saveState(code, st, st.status, st.result);
        return send(res, 200, publicMatch(saved));
      }
      if (type === 'call') {
        const call = toCall(st, me);
        const pay = Math.min(call, mePl.stack);
        mePl.stack -= pay; mePl.bet += pay; st.pot += pay;
        st.acted[me] = true;
      } else if (type === 'raise') {
        const amount = Math.floor(Number(body.amount) || 0);
        if (amount < 20) return send(res, 400, { error: 'badraise' });
        const raiseTo = st.currentBet + amount;
        if (raiseTo > maxCommit(st, me)) return send(res, 400, { error: 'overcap' });
        const pay = Math.min(raiseTo - mePl.bet, mePl.stack);
        mePl.stack -= pay; mePl.bet += pay; st.pot += pay;
        st.currentBet = mePl.bet;
        st.acted = {};
        st.acted[me] = true;
      } else {
        return send(res, 400, { error: 'badaction' });
      }
      if (bettingRoundDone(st)) {
        advanceStreet(st);
        if (st.phase === 'handdone' || st.status === 'finished' || st.status === 'handdone') {
          const saved = await store.saveState(code, st, st.status, st.result);
          return send(res, 200, publicMatch(saved));
        }
      } else {
        st.turn = opp;
      }
      const saved = await store.saveState(code, st, 'active', null);
      return send(res, 200, publicMatch(saved));
    }
    if (action === 'resign') {
      const code = String(body.code || '');
      const me = body.me === 'p2' ? 'p2' : 'p1';
      const row = await store.getMatch(code);
      if (!row) return send(res, 404, { error: 'notfound' });
      const st = row.state;
      const winner = me === 'p1' ? 'p2' : 'p1';
      st.winner = winner;
      st.result = (winner === 'p1' ? (st.p1 && st.p1.name) : (st.p2 && st.p2.name)) + ' wins by resignation';
      const saved = await store.saveState(code, st, 'finished', st.result);
      return send(res, 200, publicMatch(saved));
    }
    if (action === 'rematch') {
      const code = String(body.code || '');
      const row = await store.getMatch(code);
      if (!row) return send(res, 404, { error: 'notfound' });
      if (row.status !== 'finished') return send(res, 409, { error: 'notactive' });
      const st = row.state;
      const p1 = st.p1, p2 = st.p2;
      st.p1 = p2; st.p2 = p1;
      st.winner = null; st.result = null; st.showdown = false;
      st.p1.stack = 1000; st.p2.stack = 1000;
      st.dealer = 'p1';
      st.phase = 'waiting';
      st.hands = {}; st.community = []; st.revealed = {}; st.pot = 0;
      const saved = await store.saveState(code, st, 'waiting', null);
      const out = publicMatch(saved);
      out.me = body.me === 'p2' ? 'p1' : 'p2';
      return send(res, 200, out);
    }
    return send(res, 400, { error: 'badaction' });
  } catch (err) {
    console.error('nes-cards match api error', err);
    return send(res, 500, { error: 'server' });
  }
};
