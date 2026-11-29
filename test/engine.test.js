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
