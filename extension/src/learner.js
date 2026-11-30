/*
 * Learns which INDICATOR COMBINATIONS give winning signals, from history.
 *
 * For every combination of 1, 2 or 3 conditions (e.g. "RSI14 < 30" + "Close below lower BB") it tests:
 *   - direction: BUY or SELL (whatever history says; if that is opposite to the indicators' normal
 *     meaning the signal is marked REVERSE = "ulti trade")
 *   - expiry: 1..H candles
 *   - method A "back candle":  signal on the closed candle, enter immediately
 *   - method B "next candle":  signal on the closed candle, wait for the next candle to close in the
 *                              signal direction (confirmation), then enter
 * History split (by time): 60% learn -> 20% choose -> 20% final test (never used for choosing).
 * A combination becomes ACTIVE only if on the choose part it wins >= minWin (default 70%) and passes a
 * false-discovery test (many combinations are tried, some look good by luck).
 * Everything is computed from closed candles only -> signals never repaint.
 */
(function (root) {
  'use strict';
  const I = root.Indicators || (typeof require !== 'undefined' ? require('./indicators.js') : null);

  const DEFAULTS = { H: 5, minTrain: 25, minVal: 15, minWin: 0.70, payout: 0.82, split: [0.6, 0.8], topPairs: 200, maxCands: 5000, warm: 210, q: 0.05 };

  // ---------- bit helpers ----------
  function pop32(v) { v = v - ((v >>> 1) & 0x55555555); v = (v & 0x33333333) + ((v >>> 2) & 0x33333333); return Math.imul((v + (v >>> 4)) & 0x0F0F0F0F, 0x01010101) >>> 24; }
  function toBits(a, W) { const b = new Uint32Array(W); for (let i = 0; i < a.length; i++) if (a[i]) b[i >>> 5] |= 1 << (i & 31); return b; }
  function rangeBits(W, from, to) { const b = new Uint32Array(W); for (let i = from; i < to; i++) b[i >>> 5] |= 1 << (i & 31); return b; }
  function popR(x, w0, w1) { let s = 0; for (let k = w0; k < w1; k++) s += pop32(x[k]); return s; }
  function popAnd(x, y, w0, w1) { let s = 0; for (let k = w0; k < w1; k++) s += pop32(x[k] & y[k]); return s; }

  // ---------- statistics ----------
  function wilson(w, n, z = 1.64) { if (!n) return 0; const p = w / n, d = 1 + z * z / n; return (p + z * z / (2 * n) - z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n))) / d; }
  function normCdf(z) { const t = 1 / (1 + 0.2316419 * Math.abs(z)), d = 0.3989423 * Math.exp(-z * z / 2); const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274)))); return z > 0 ? 1 - p : p; }
  function pLuck(w, n) { return n ? 1 - normCdf((w - 0.5 - n / 2) / Math.sqrt(n / 4)) : 1; }
  function bh(pvals, q) {
    const idx = pvals.map((p, i) => [p, i]).sort((a, b) => a[0] - b[0]), m = idx.length; let k = -1;
    idx.forEach(([p], r) => { if (p <= q * (r + 1) / m) k = r; });
    return new Set(idx.slice(0, k + 1).map(x => x[1]));
  }
  const breakEven = payout => 1 / (1 + payout);

  // ---------- candles of a higher timeframe from a lower one (only COMPLETE candles -> non-repaint) ----------
  function aggregate(base, baseTf, tf) {
    if (tf === baseTf) return base.slice();
    const out = []; let cur = null;
    for (const c of base) {
      const g = Math.floor(c.t / tf) * tf;
      if (!cur || cur.t !== g) { if (cur) out.push(cur); cur = { t: g, o: c.o, h: c.h, l: c.l, c: c.c, last: c.t }; }
      else { cur.h = Math.max(cur.h, c.h); cur.l = Math.min(cur.l, c.l); cur.c = c.c; cur.last = c.t; }
    }
    if (cur && cur.last + baseTf >= cur.t + tf) out.push(cur); // last group only if it is finished
    return out.map(({ t, o, h, l, c }) => ({ t, o, h, l, c }));
  }

  // ---------- one trade of a rule at signal candle i ----------
  // returns {entry, win} or null (no confirmation / no data / tie)
  function trade(rec, cs, i) {
    let e = i;
    if (rec.m === 'B') {
      if (i + 1 >= cs.length) return null;
      const g = cs[i + 1].c > cs[i + 1].o, r = cs[i + 1].c < cs[i + 1].o;
      if (rec.dir === 'BUY' ? !g : !r) return null;
      e = i + 1;
    }
    if (e + rec.h >= cs.length) return null;
    const a = cs[e].c, b = cs[e + rec.h].c;
    if (a === b) return null;
    return { entry: e, win: (b > a) === (rec.dir === 'BUY') };
  }
  function evalRange(X, rec, cs, from, to) {
    let w = 0, t = 0;
    for (let k = from >>> 5; k <= to >>> 5; k++) {
      let v = X[k];
      while (v) {
        const low = v & -v, i = (k << 5) + (31 - Math.clz32(low)); v ^= low;
        if (i < from || i > to) continue;
        const r = trade(rec, cs, i); if (!r) continue;
        t++; if (r.win) w++;
      }
    }
    return { w, t };
  }

  /** Learn one timeframe. candles: closed candles [{t,o,h,l,c}] sorted by time. */
  async function learn(cs, tf, opts) {
    const o = Object.assign({}, DEFAULTS, opts), H = o.H, n = cs.length;
    if (n < o.warm + 600) throw new Error(`kam az kam ${o.warm + 600} candles chahiye (${tf}s par ${n} hain)`);
    const yieldNow = o.yield || (() => null);
    const conds = I.computeConditions(cs), W = (n + 31) >>> 5;
    const last = n - H - 2;
    const a1 = o.warm + Math.floor((last - o.warm) * o.split[0]), a2 = o.warm + Math.floor((last - o.warm) * o.split[1]);
    const TR = rangeBits(W, o.warm, a1), w0 = o.warm >>> 5, w1 = ((a1 - 1) >>> 5) + 1;

    // outcome bitsets
    const mk = f => { const b = new Uint32Array(W); for (let i = 0; i < n; i++) if (f(i)) b[i >>> 5] |= 1 << (i & 31); return b; };
    const UA = [], DA = [], UB = [], DB = [];
    for (let h = 1; h <= H; h++) {
      UA.push(mk(i => i + h < n && cs[i + h].c > cs[i].c)); DA.push(mk(i => i + h < n && cs[i + h].c < cs[i].c));
      UB.push(mk(i => i + 1 + h < n && cs[i + 1 + h].c > cs[i + 1].c)); DB.push(mk(i => i + 1 + h < n && cs[i + 1 + h].c < cs[i + 1].c));
    }
    const G1 = mk(i => i + 1 < n && cs[i + 1].c > cs[i + 1].o), R1 = mk(i => i + 1 < n && cs[i + 1].c < cs[i + 1].o);

    const bits = conds.map(c => toBits(c.a, W));
    const usable = conds.map((c, i) => i).filter(i => popAnd(bits[i], TR, w0, w1) >= o.minTrain);
    const X = new Uint32Array(W), XG = new Uint32Array(W), XR = new Uint32Array(W);

    // best (method, direction, expiry) for the combination currently in X (train part only)
    function scoreX() {
      const cnt = popR(X, w0, w1);
      if (cnt < o.minTrain) return null;
      let best = null;
      const consider = (m, dir, h, w, t) => { if (t < o.minTrain) return; const lb = wilson(w, t); if (!best || lb > best.lb) best = { m, dir, h, w, t, lb }; };
      for (let h = 0; h < H; h++) { const u = popAnd(X, UA[h], w0, w1), d = popAnd(X, DA[h], w0, w1); consider('A', 'BUY', h + 1, u, u + d); consider('A', 'SELL', h + 1, d, u + d); }
      for (let k = w0; k < w1; k++) { XG[k] = X[k] & G1[k]; XR[k] = X[k] & R1[k]; }
      for (let h = 0; h < H; h++) {
        const bw = popAnd(XG, UB[h], w0, w1), bl = popAnd(XG, DB[h], w0, w1); consider('B', 'BUY', h + 1, bw, bw + bl);
        const sw = popAnd(XR, DB[h], w0, w1), sl = popAnd(XR, UB[h], w0, w1); consider('B', 'SELL', h + 1, sw, sw + sl);
      }
      return best;
    }
    const evaluated = [];
    const setX = ids => { for (let k = w0; k < w1; k++) { let v = TR[k]; for (const id of ids) v &= bits[id][k]; X[k] = v; } };
    let ops = 0;
    const tick = async () => { if (++ops % 400 === 0) await yieldNow(); };

    // singles + pairs
    for (let a = 0; a < usable.length; a++) {
      setX([usable[a]]); const s = scoreX(); if (s) evaluated.push({ ids: [usable[a]], ...s });
      for (let b = a + 1; b < usable.length; b++) {
        setX([usable[a], usable[b]]); const r = scoreX(); if (r) evaluated.push({ ids: [usable[a], usable[b]], ...r });
        await tick();
      }
    }
    // triples: extend the best pairs
    const pairs = evaluated.filter(e => e.ids.length === 2).sort((x, y) => y.lb - x.lb).slice(0, o.topPairs);
    const seen = new Set();
    for (const p of pairs) {
      for (const c of usable) {
        if (p.ids.includes(c)) continue;
        const ids = [...p.ids, c].sort((x, y) => x - y), key = ids.join(',');
        if (seen.has(key)) continue; seen.add(key);
        setX(ids); const r = scoreX(); if (r) evaluated.push({ ids, ...r });
        await tick();
      }
    }

    // candidates -> choose part (val) -> final test
    const be = breakEven(o.payout);
    const cands = evaluated.filter(e => e.lb > 0.5).sort((x, y) => y.lb - x.lb).slice(0, o.maxCands);
    const full = new Uint32Array(W);
    const fullX = ids => { for (let k = 0; k < W; k++) { let v = 0xFFFFFFFF; for (const id of ids) v &= bits[id][k]; full[k] = v; } return full; };
    for (const c of cands) {
      fullX(c.ids);
      c.val = evalRange(full, c, cs, a1, a2 - 1);
      c.test = evalRange(full, c, cs, a2, last);
      await tick();
    }
    const withVal = cands.filter(c => c.val.t >= o.minVal);
    const pass = bh(withVal.map(c => pLuck(c.val.w, c.val.t)), o.q);
    const selected = withVal.filter((c, i) => pass.has(i) && c.val.w / c.val.t >= o.minWin);

    // portfolio on the final test: all selected rules together, one trade per entry candle, conflicts skipped
    const byEntry = new Map();
    for (const c of selected) {
      fullX(c.ids);
      for (let k = a2 >>> 5; k <= last >>> 5; k++) {
        let v = full[k];
        while (v) {
          const low = v & -v, i = (k << 5) + (31 - Math.clz32(low)); v ^= low;
          if (i < a2 || i > last) continue;
          const r = trade(c, cs, i); if (!r) continue;
          const L = byEntry.get(r.entry) || []; L.push({ c, win: r.win }); byEntry.set(r.entry, L);
        }
      }
    }
    let pw = 0, pt = 0, conflicts = 0;
    for (const L of byEntry.values()) {
      if (new Set(L.map(x => x.c.dir)).size > 1) { conflicts++; continue; }
      L.sort((x, y) => y.c.val.w / y.c.val.t - x.c.val.w / x.c.val.t);
      pt++; if (L[0].win) pw++;
    }
    const days = Math.max((cs[last].t - cs[a2].t) / 86400, 1e-9);

    const describe = c => {
      const ids = c.ids.map(i => conds[i].id), names = c.ids.map(i => conds[i].name);
      const nat = Math.sign(c.ids.reduce((s, i) => s + conds[i].dir, 0));
      const want = c.dir === 'BUY' ? 1 : -1;
      return { ids, names, m: c.m, dir: c.dir, h: c.h, expirySec: c.h * tf, train: { w: c.w, t: c.t }, val: c.val, test: c.test,
        reverse: nat !== 0 && nat !== want, natural: nat === 1 ? 'BUY' : nat === -1 ? 'SELL' : '-' };
    };
    const active = selected.filter(c => !(c.test.t >= 10 && c.test.w / c.test.t < be)).map(describe);
    const top = withVal.slice().sort((x, y) => wilson(y.val.w, y.val.t) - wilson(x.val.w, x.val.t)).slice(0, 60).map(describe);
    const reverseTop = withVal.map(describe).filter(d => d.reverse).sort((x, y) => wilson(y.val.w, y.val.t) - wilson(x.val.w, x.val.t)).slice(0, 30);

    return {
      version: 1, tf, n, from: cs[0].t, to: cs[n - 1].t, opts: { H, minWin: o.minWin, payout: o.payout }, trainedAt: Date.now(),
      conditions: conds.length, active, top, reverseTop,
      report: { tested: evaluated.length, candidates: cands.length, selected: selected.length, active: active.length, breakEven: be,
        portfolio: { w: pw, t: pt, conflicts, perDay: pt / days, days } }
    };
  }

  /** Learn every timeframe that can be built from the base history (base, 2x, 3x, 5x, 15x, 30x). */
  async function learnAll(base, baseTf, opts, onStep) {
    const out = {};
    for (const k of [1, 2, 3, 5, 15, 30]) {
      const tf = baseTf * k;
      if (tf > 4 * 3600) continue;
      const cs = aggregate(base, baseTf, tf);
      if (cs.length < (opts.warm || DEFAULTS.warm) + 600) continue;
      if (onStep) onStep(tf, cs.length);
      try { out[tf] = await learn(cs, tf, opts); } catch (e) { out[tf] = { error: e.message, tf }; }
    }
    return out;
  }

  /** Live signals at the LAST closed candle. conds = computeConditions(cs) for the same closed candles. */
  function signalsNow(model, cs, conds) {
    const i = cs.length - 1, byId = new Map(conds.map(c => [c.id, c.a])), hits = [];
    for (const r of model.active || []) {
      const arrs = r.ids.map(id => byId.get(id)); if (arrs.some(a => !a)) continue;
      if (r.m === 'A') { if (arrs.every(a => a[i])) hits.push(r); }
      else if (i >= 1 && arrs.every(a => a[i - 1])) {
        const g = cs[i].c > cs[i].o, red = cs[i].c < cs[i].o;
        if (r.dir === 'BUY' ? g : red) hits.push(r);
      }
    }
    if (!hits.length) return [];
    if (new Set(hits.map(r => r.dir)).size > 1) return []; // indicators disagree -> no trade
    return hits.sort((x, y) => y.val.w / y.val.t - x.val.w / x.val.t);
  }

  const api = { DEFAULTS, learn, learnAll, signalsNow, aggregate, trade, wilson, pLuck, bh, breakEven };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Learner = api;
})(typeof self !== 'undefined' ? self : this);
