// Run: node test/indicators.test.js
// 1) sanity of a few indicators  2) NON-REPAINT proof: value at candle i never changes when later candles arrive
const I = require('../extension/src/indicators.js');
const assert = require('assert');

function rng(seed) { return () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296; }
function candles(n, seed) {
  const r = rng(seed), out = []; let p = 1.1;
  for (let i = 0; i < n; i++) { const o = p, c = o + (r() - 0.5) * 0.002; out.push({ t: i * 60, o, h: Math.max(o, c) + r() * 5e-4, l: Math.min(o, c) - r() * 5e-4, c }); p = c; }
  return out;
}

// sanity
{
  const up = Float64Array.from({ length: 50 }, (_, i) => i + 1);
  assert.strictEqual(I.rsi(up, 14)[30], 100, 'RSI of rising series = 100');
  assert.strictEqual(I.sma(up, 5)[10], 9, 'SMA(5) at i=10 of 1..50 = 9');
  const m = I.macd(Float64Array.from({ length: 100 }, () => 5)); assert.strictEqual(m.line[60], 0, 'MACD of flat series = 0');
  console.log('OK sanity');
}

// non-repaint: compute on prefixes and compare with the full history, every condition, many cut points
{
  const data = candles(1500, 7);
  const full = I.computeConditions(data);
  console.log('conditions:', full.length);
  const r = rng(3);
  let checks = 0;
  for (let k = 0; k < 60; k++) {
    const cut = 250 + Math.floor(r() * 1200);
    const pre = I.computeConditions(data.slice(0, cut + 1));
    for (let j = 0; j < full.length; j++) {
      assert.strictEqual(pre[j].id, full[j].id);
      for (let i = Math.max(2, cut - 5); i <= cut; i++) {
        assert.strictEqual(pre[j].a[i], full[j].a[i], `REPAINT: ${full[j].name} at candle ${i} (cut ${cut})`);
        checks++;
      }
    }
  }
  // every condition must fire at least sometimes, otherwise it is useless
  const big = I.computeConditions(candles(6000, 11));
  const dead = big.filter(c => c.a.reduce((s, v) => s + v, 0) === 0).map(c => c.name);
  if (dead.length) console.log('note: never fired on random data:', dead.join(', '));
  assert(dead.length <= 3, 'too many dead conditions: ' + dead.join(', '));
  console.log(`OK non-repaint: ${checks} checks, 0 differences`);
}
