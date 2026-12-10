/* ---------------- Poker hand evaluator ----------------
   evaluate7(cards) takes 7 cards {r: 2..14, s: 's'|'h'|'d'|'c'} and returns
   { cat: 0..8, name: 'High card'.., tie: [ranks...], cards: best 5 }.
   Categories: 0 high card, 1 pair, 2 two pair, 3 trips, 4 straight,
   5 flush, 6 full house, 7 quads, 8 straight flush (royal = straight flush A high).
   The server carries an identical copy in api/_lib/poker.js so both sides agree. */
module.exports = (() => {
  const CAT_NAMES = ['High card', 'Pair', 'Two pair', 'Three of a kind', 'Straight', 'Flush', 'Full house', 'Four of a kind', 'Straight flush'];
  const CAT_KEYS = ['high', 'pair', 'twoPair', 'trips', 'straight', 'flush', 'fullHouse', 'quads', 'straightFlush'];
  function straightHigh(ranks) {
    const uniq = Array.from(new Set(ranks)).sort((a, b) => b - a);
    if (uniq.indexOf(14) >= 0) uniq.push(1);
    for (let i = 0; i + 4 < uniq.length; i++) {
      if (uniq[i] - uniq[i + 4] === 4) return uniq[i];
    }
    return 0;
  }
  function eval5(cards) {
    const ranks = cards.map(c => c.r).sort((a, b) => b - a);
    const flush = cards.every(c => c.s === cards[0].s);
    const sh = straightHigh(ranks);
    const counts = {};
    ranks.forEach(r => { counts[r] = (counts[r] || 0) + 1; });
    const groups = Object.keys(counts).map(Number).sort((a, b) => (counts[b] - counts[a]) || (b - a));
    const byCount = {};
    groups.forEach(r => { (byCount[counts[r]] = byCount[counts[r]] || []).push(r); });
    if (flush && sh) return { cat: 8, tie: [sh] };
    if (byCount[4]) return { cat: 7, tie: [byCount[4][0], groups.filter(r => r !== byCount[4][0])[0]] };
    if (byCount[3] && byCount[2]) return { cat: 6, tie: [byCount[3][0], byCount[2][0]] };
    if (flush) return { cat: 5, tie: ranks.slice(0, 5) };
    if (sh) return { cat: 4, tie: [sh] };
    if (byCount[3]) return { cat: 3, tie: [byCount[3][0]].concat(groups.filter(r => r !== byCount[3][0]).slice(0, 2)) };
    if (byCount[2] && byCount[2].length >= 2) return { cat: 2, tie: [byCount[2][0], byCount[2][1], groups.filter(r => byCount[2].indexOf(r) < 0)[0]] };
    if (byCount[2]) return { cat: 1, tie: [byCount[2][0]].concat(groups.filter(r => r !== byCount[2][0]).slice(0, 3)) };
    return { cat: 0, tie: ranks.slice(0, 5) };
  }
  function compare(a, b) {
    if (a.cat !== b.cat) return a.cat - b.cat;
    for (let i = 0; i < Math.max(a.tie.length, b.tie.length); i++) {
      const d = (a.tie[i] || 0) - (b.tie[i] || 0);
      if (d) return d;
    }
    return 0;
  }
  function combos(arr, k) {
    const out = [];
    (function rec(start, cur) {
      if (cur.length === k) { out.push(cur.slice()); return; }
      for (let i = start; i < arr.length; i++) { cur.push(arr[i]); rec(i + 1, cur); cur.pop(); }
    })(0, []);
    return out;
  }
  function evaluate7(cards) {
    let best = null, bestCards = null;
    combos(cards, 5).forEach(c5 => {
      const e = eval5(c5);
      if (!best || compare(e, best) > 0) { best = e; bestCards = c5; }
    });
    best.name = CAT_NAMES[best.cat];
    if (best.cat === 8 && best.tie[0] === 14) best.name = 'Royal flush';
    best.key = CAT_KEYS[best.cat];
    best.cards = bestCards;
    return best;
  }
  return { evaluate7: evaluate7, compare: compare, CAT_NAMES: CAT_NAMES, CAT_KEYS: CAT_KEYS };
})();
