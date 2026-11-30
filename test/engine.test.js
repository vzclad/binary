// Run: node test/engine.test.js
const E = require('../extension/src/engine.js');
const assert = require('assert');

function rng(seed) { return () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296; }

function randomWalk(n, seed, plant) {
  const r = rng(seed); const out = []; let p = 1.0;
  for (let i = 0; i < n; i++) {
    let o = p, c, h, l;
    const last = out.slice(-4).map(x => E.classify(x, 0.0005)).join('');
    if (plant && /BBB$/.test(last.slice(0, 3)) && false) { /* noop */ }
    // planted rule: after 3 rising candles, make a shooting star, then a strong rise
    if (plant && last.length === 4 && last.endsWith('S') && out.slice(-4, -1).every(x => x.c > x.o)) {
      c = o + 0.0008 + r() * 0.0003;
    } else if (plant && out.length >= 3 && out.slice(-3).every(x => x.c > x.o) && r() < 0.5) {
      c = o + 0.00005; h = o + 0.0006; l = o - 0.00002; // shooting star
    } else {
      c = o + (r() - 0.5) * 0.001;
    }
    h = h ?? Math.max(o, c) + r() * 0.0003;
    l = l ?? Math.min(o, c) - r() * 0.0003;
    out.push({ t: i * 60, o, h, l, c }); p = c;
  }
  return out;
}

// 1) pure random walk: validation win rate should be close to 50%, not a fake 80%
const rw = E.learn(randomWalk(6000, 7, false), 60);
console.log('random walk report:', rw.report);
assert(rw.report.oosWinRate < 0.6, 'random data must not look profitable');

// 2) planted pattern must be found
const pl = E.learn(randomWalk(6000, 11, true), 60);
console.log('planted report:', pl.report);
const found = Object.values(pl.rules).filter(r => r.key.startsWith('S') || r.key.endsWith('S') || r.key.split('|')[0].endsWith('S'))
  .filter(r => r.dir === 'BUY' && r.h === 1).sort((a, b) => b.lb - a.lb);
console.log('best planted rule:', found[0], E.describeKey(found[0].key));
assert(found.length && found[0].wr > 0.8, 'planted pattern should be learned');
assert(pl.report.oosWinRate > 0.6, 'planted pattern should survive validation');
console.log('OK');

// 3) pattern that wins, except in hours 0-8 UTC where it loses -> failure filter must find it
{
  const r = rng(5); const out = []; let p = 1.0;
  for (let i = 0; i < 20000; i++) {
    const o = p, t = i * 60, hour = (t % 86400) / 3600;
    let c, h, l;
    const dn2 = out.length > 2 && out[out.length - 1].c < out[out.length - 1].o && out[out.length - 2].c < out[out.length - 2].o;
    if (dn2 && r() < 0.85) c = hour < 8 ? o - 0.0008 : o + 0.0008;
    else c = o + (r() - 0.5) * 0.001;
    h = Math.max(o, c) + r() * 0.0003; l = Math.min(o, c) - r() * 0.0003;
    out.push({ t, o, h, l, c }); p = c;
  }
  const m = E.learn(out, 60);
  console.log('failure-filter report:', m.report.filters);
  const withHr = Object.values(m.rules).filter(x => (x.blocks || []).some(b => b.a === 'hr'));
  console.log('rules with hour block:', withHr.length, withHr[0] && withHr[0].blocks.map(E.describeBlock));
  assert(m.report.filters.used && m.report.filters.filteredWinRate >= m.report.filters.rawWinRate, 'filters must not hurt');
  assert(withHr.length > 0, 'hour block should be found');
  console.log('OK filters');
}

// 4) user's example: hammer -> any buy candle -> next candle up. Discover must find and prove it.
{
  const r = rng(11); const c = []; let p = 1.0;
  for (let i = 0; i < 20000; i++) {
    const o = p; let cl, h, l;
    const L = c.slice(-2).map(x => E.classify(x, 0.0005)).join('');
    if (L.length === 2 && L[0] === 'H' && 'bBE'.includes(L[1]) && r() < 0.75) cl = o + 0.0006;
    else if (r() < 0.04) { cl = o + 0.00005; h = o + 0.0001; l = o - 0.0007; } // hammer
    else cl = o + (r() - 0.5) * 0.001;
    h = h ?? Math.max(o, cl) + r() * 3e-4; l = l ?? Math.min(o, cl) - r() * 3e-4;
    c.push({ t: i * 60, o, h, l, c: cl }); p = cl;
  }
  const top = E.discover(E.learn(c, 60), 5)[0];
  console.log('discover #1:', top.name, top.dir, 'entry', top.e, 'expiry', top.h, top.proven);
  assert(top.proven && top.name.startsWith('hammer') && top.dir === 'BUY', 'user pattern should be discovered');
  console.log('OK discover');
}
