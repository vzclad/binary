// Run: node test/learner.test.js
const L = require('../extension/src/learner.js');
const assert = require('assert');

function rng(seed) { return () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296; }
// generator with optional planted behaviour; plant(ctx) may return a forced close move
function gen(n, seed, plant) {
  const r = rng(seed), cs = []; let p = 1.1;
  for (let i = 0; i < n; i++) {
    const o = p;
    let move = plant ? plant(cs, r) : null;
    if (move == null) move = (r() - 0.5) * 0.002;
    const c = o + move;
    cs.push({ t: i * 60, o, h: Math.max(o, c) + r() * 5e-4, l: Math.min(o, c) - r() * 5e-4, c }); p = c;
  }
  return cs;
}
const lowerBB = cs => { const k = cs.slice(-20).map(x => x.c); const m = k.reduce((a, b) => a + b) / 20; const sd = Math.sqrt(k.reduce((a, b) => a + (b - m) ** 2, 0) / 20); return m - 2 * sd; };
const red = x => x.c < x.o, green = x => x.c > x.o;

(async () => {
  // 1) random market: nothing may become active
  {
    const t0 = Date.now();
    const m = await L.learn(gen(20000, 5), 60, {});
    console.log('random:', JSON.stringify(m.report), `${Date.now() - t0}ms`);
    assert.strictEqual(m.active.length, 0, 'random data must give no active combos');
  }
  // 2) planted: 2 red candles closing below lower BB -> next 2 candles up (80%)
  let pending = 0;
  const plantA = (cs, r) => {
    if (pending > 0) { pending--; return 0.0012; }
    if (cs.length > 25) {
      const a = cs[cs.length - 1], b = cs[cs.length - 2];
      if (red(a) && red(b) && a.c < lowerBB(cs) && r() < 0.8) { pending = 1; return 0.0012; }
    }
    return null;
  };
  {
    const m = await L.learn(gen(20000, 9, plantA), 60, {});
    console.log('planted A:', JSON.stringify(m.report));
    const best = m.active[0];
    console.log(' #1', best && `${best.dir} ${best.m} exp ${best.h} | ${best.names.join(' + ')} | val ${best.val.w}/${best.val.t} test ${best.test.w}/${best.test.t}`);
    assert(m.active.length > 0 && m.active.some(a => a.dir === 'BUY' && a.names.some(x => /BB/.test(x))), 'planted BB rule must be found');
    assert(m.report.portfolio.t > 0 && m.report.portfolio.w / m.report.portfolio.t >= 0.7, 'portfolio test should be >= 70%');
  }
  // 2b) LIVE replay on unseen candles: candle by candle, only closed candles, like the extension does
  {
    const all = gen(23000, 9, plantA), I = require('../extension/src/indicators.js');
    const m = await L.learn(all.slice(0, 20000), 60, {});
    let w = 0, t = 0;
    for (let i = 20000; i < 22990; i++) {
      const win = all.slice(i - 1500, i + 1);            // closed candles up to i
      const sig = L.signalsNow(m, win, I.computeConditions(win))[0];
      if (!sig) continue;
      const e = i, a = all[e].c, b2 = all[e + sig.h] && all[e + sig.h].c; // entry now at close of candle i
      if (b2 === undefined || a === b2) continue;
      t++; if ((b2 > a) === (sig.dir === 'BUY')) w++;
    }
    console.log(`live replay on unseen data: ${t} signals, ${w} wins (${(w / t * 100).toFixed(1)}%)`);
    assert(t > 20 && w / t >= 0.65, 'live signals on unseen data should keep winning');
  }
  // 3) planted reverse: 3 green candles (normally BUY) -> next candle DOWN (78%)
  {
    const plantR = (cs, r) => { const k = cs.slice(-3); return k.length === 3 && k.every(green) && r() < 0.78 ? -0.0012 : null; };
    const m = await L.learn(gen(20000, 13, plantR), 60, {});
    const rev = m.active.filter(a => a.reverse);
    console.log('planted reverse:', JSON.stringify(m.report), '#1 reverse:', rev[0] && `${rev[0].dir} (normally ${rev[0].natural}) ${rev[0].names.join(' + ')} val ${rev[0].val.w}/${rev[0].val.t}`);
    assert(rev.length > 0 && rev[0].dir === 'SELL', 'reverse rule must be found as SELL');
  }
  console.log('OK learner');
})().catch(e => { console.error(e); process.exit(1); });
