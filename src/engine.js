/*
 * Pattern learning engine.
 * Works in the browser (window.BinaryEngine) and in Node (module.exports).
 *
 * Idea:
 *  1. Every candle gets a short code (strong buy, doji, pin bar, ...).
 *  2. Every candle gets a context: market structure (higher high / lower low zone),
 *     trend (EMA 20/50), RSI zone, Bollinger position.
 *  3. Sequences of 1-4 candle codes + context combinations become "keys".
 *  4. For each key we count what happened 1..N candles later (that is the win/expiry time).
 *  5. Keys with enough samples and a high win-rate become rules.
 *  6. Rules are checked on unseen data (last 30% of history). Only rules that still work
 *     there are marked "validated". This protects against learning random noise.
 */
(function (root) {
  'use strict';

  const DEFAULTS = {
    lengths: [1, 2, 3, 4],   // candle pattern length
    maxHorizon: 5,           // check results 1..5 candles after signal
    lookback: 20,            // structure lookback (higher high / lower low)
    minSamples: 20,          // minimum times a pattern must appear
    minWinRate: 0.58,        // minimum in-sample win rate
    payout: 0.82,            // platform payout, used for break-even
    trainSplit: 0.7,         // first 70% train, last 30% validation
    minOosTrades: 10,        // minimum validation trades for a rule to be validated
    onlyValidated: true      // signals only from validated rules
  };

  const WARMUP = 50;

  // ---------- indicators ----------
  function ema(vals, p) {
    const k = 2 / (p + 1), out = new Array(vals.length);
    let e = vals[0];
    for (let i = 0; i < vals.length; i++) { e = i ? vals[i] * k + e * (1 - k) : vals[0]; out[i] = e; }
    return out;
  }

  function rsi(closes, p = 14) {
    const n = closes.length, out = new Array(n).fill(50);
    let g = 0, l = 0;
    for (let i = 1; i < n; i++) {
      const d = closes[i] - closes[i - 1], up = Math.max(d, 0), dn = Math.max(-d, 0);
      if (i <= p) { g += up; l += dn; if (i === p) { g /= p; l /= p; } else continue; }
      else { g = (g * (p - 1) + up) / p; l = (l * (p - 1) + dn) / p; }
      out[i] = l === 0 ? 100 : 100 - 100 / (1 + g / l);
    }
    return out;
  }

  function rollingMean(vals, p) {
    const out = new Array(vals.length); let s = 0;
    for (let i = 0; i < vals.length; i++) {
      s += vals[i]; if (i >= p) s -= vals[i - p];
      out[i] = s / Math.min(i + 1, p);
    }
    return out;
  }

  function bollinger(closes, p = 20, k = 2) {
    const mid = rollingMean(closes, p), up = [], lo = [];
    for (let i = 0; i < closes.length; i++) {
      const a = Math.max(0, i - p + 1); let v = 0;
      for (let j = a; j <= i; j++) v += (closes[j] - mid[i]) ** 2;
      const sd = Math.sqrt(v / (i - a + 1));
      up.push(mid[i] + k * sd); lo.push(mid[i] - k * sd);
    }
    return { mid, up, lo };
  }

  // ---------- candle classification ----------
  // B/R = strong bull/bear, b/r = normal bull/bear, D = doji, H = hammer (bull pin), S = shooting star (bear pin)
  function classify(c, atr) {
    const range = c.h - c.l;
    if (range <= 0) return 'D';
    const body = Math.abs(c.c - c.o);
    const upper = c.h - Math.max(c.o, c.c), lower = Math.min(c.o, c.c) - c.l;
    if (body <= 0.1 * range) return 'D';
    if (lower >= 2 * body && upper <= body) return 'H';
    if (upper >= 2 * body && lower <= body) return 'S';
    const strong = body >= 0.6 * range && body >= 0.8 * atr;
    if (c.c > c.o) return strong ? 'B' : 'b';
    return strong ? 'R' : 'r';
  }

  function features(candles, opts) {
    const o = Object.assign({}, DEFAULTS, opts);
    const n = candles.length;
    const closes = candles.map(c => c.c);
    const ranges = candles.map(c => c.h - c.l);
    const atr = rollingMean(ranges, 14);
    const e20 = ema(closes, 20), e50 = ema(closes, 50);
    const r = rsi(closes, 14);
    const bb = bollinger(closes, 20, 2);
    const F = new Array(n);
    for (let i = 0; i < n; i++) {
      const c = candles[i];
      // structure: did the last 3 candles touch the highest high / lowest low of the lookback before them?
      let st = 'M';
      const a = i - 2 - o.lookback;
      if (a >= 0) {
        let ph = -Infinity, pl = Infinity, rh = -Infinity, rl = Infinity;
        for (let j = a; j < i - 2; j++) { ph = Math.max(ph, candles[j].h); pl = Math.min(pl, candles[j].l); }
        for (let j = i - 2; j <= i; j++) { rh = Math.max(rh, candles[j].h); rl = Math.min(rl, candles[j].l); }
        if (rh >= ph && rl > pl) st = 'HH';
        else if (rl <= pl && rh < ph) st = 'LL';
      }
      const slope = i > 3 ? e20[i] - e20[i - 3] : 0;
      const tr = e20[i] > e50[i] && slope > 0 ? 'U' : e20[i] < e50[i] && slope < 0 ? 'D' : 'F';
      const rs = r[i] >= 70 ? 'OB' : r[i] <= 30 ? 'OS' : 'N';
      const bp = c.c > bb.up[i] ? 'A' : c.c < bb.lo[i] ? 'U' : (c.h >= bb.up[i] ? 'tA' : c.l <= bb.lo[i] ? 'tU' : 'I');
      F[i] = { code: classify(c, atr[i] || range0(c)), st, tr, rs, bb: bp };
    }
    return F;
  }
  function range0(c) { return c.h - c.l; }

  // ---------- keys (pattern + combination of strategy) ----------
  function keysAt(F, i, o) {
    const out = [];
    if (i < WARMUP) return out;
    const f = F[i];
    for (const L of o.lengths) {
      if (i - L + 1 < 0) continue;
      let seq = '';
      for (let j = i - L + 1; j <= i; j++) seq += F[j].code;
      if (L >= 2) out.push(`${seq}`);
      out.push(`${seq}|S:${f.st}`);
      out.push(`${seq}|S:${f.st}|R:${f.rs}`);
      out.push(`${seq}|T:${f.tr}|B:${f.bb}`);
      out.push(`${seq}|S:${f.st}|T:${f.tr}`);
    }
    return out;
  }

  function outcome(candles, i, h) {
    const a = candles[i].c, b = candles[i + h].c;
    return b > a ? 1 : b < a ? -1 : 0;
  }

  function accumulate(stats, candles, F, from, to, o) {
    const H = o.maxHorizon;
    for (let i = Math.max(from, WARMUP); i < to - 1; i++) {
      const keys = keysAt(F, i, o);
      for (const k of keys) {
        let s = stats[k];
        if (!s) s = stats[k] = { u: new Array(H).fill(0), d: new Array(H).fill(0) };
        for (let h = 1; h <= H && i + h < to; h++) {
          const r = outcome(candles, i, h);
          if (r > 0) s.u[h - 1]++; else if (r < 0) s.d[h - 1]++;
        }
      }
    }
    return stats;
  }

  function wilsonLower(wins, n, z = 1.64) {
    if (!n) return 0;
    const p = wins / n, d = 1 + z * z / n;
    return (p + z * z / (2 * n) - z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n))) / d;
  }

  function breakEven(payout) { return 1 / (1 + payout); }

  function buildRules(stats, o) {
    const rules = {};
    const be = breakEven(o.payout);
    for (const k in stats) {
      const s = stats[k];
      let best = null;
      for (let h = 0; h < s.u.length; h++) {
        const n = s.u[h] + s.d[h];
        if (n < o.minSamples) continue;
        const up = s.u[h] >= s.d[h];
        const w = up ? s.u[h] : s.d[h], wr = w / n;
        if (wr < o.minWinRate) continue;
        const lb = wilsonLower(w, n);
        if (lb <= be) continue;
        if (!best || lb > best.lb) best = { key: k, dir: up ? 'BUY' : 'SELL', h: h + 1, n, wr, lb };
      }
      if (best) rules[k] = best;
    }
    return rules;
  }

  function signalFrom(F, i, rules, o, oos) {
    const keys = keysAt(F, i, o);
    const hits = [];
    for (const k of keys) {
      const r = rules[k];
      if (!r) continue;
      if (o.onlyValidated && oos && !(oos[k] && oos[k].validated)) continue;
      hits.push(r);
    }
    if (!hits.length) return null;
    hits.sort((a, b) => b.lb - a.lb);
    const top = hits[0];
    const agree = hits.filter(r => r.dir === top.dir).length;
    const against = hits.length - agree;
    if (against >= agree) return null; // rules disagree -> no trade
    return { dir: top.dir, h: top.h, wr: top.wr, n: top.n, key: top.key, matches: hits.length, agree, against };
  }

  /**
   * Learn from history. candles: [{t,o,h,l,c}] sorted by time. tf: seconds per candle.
   */
  function learn(candles, tf, opts) {
    const o = Object.assign({}, DEFAULTS, opts);
    const n = candles.length;
    if (n < WARMUP + 100) throw new Error(`Need at least ${WARMUP + 100} candles, got ${n}`);
    const F = features(candles, o);
    const split = Math.floor(n * o.trainSplit);

    // 1) train on first part, test on the rest (out-of-sample)
    const trainStats = accumulate({}, candles, F, 0, split, o);
    const trainRules = buildRules(trainStats, o);
    const oos = {};
    let trades = 0, wins = 0;
    for (let i = split; i < n - 1; i++) {
      const sig = signalFrom(F, i, trainRules, Object.assign({}, o, { onlyValidated: false }), null);
      if (!sig || i + sig.h >= n) continue;
      const r = outcome(candles, i, sig.h);
      if (r === 0) continue;
      const win = (r > 0) === (sig.dir === 'BUY');
      trades++; if (win) wins++;
      const rec = oos[sig.key] || (oos[sig.key] = { w: 0, l: 0 });
      win ? rec.w++ : rec.l++;
    }
    const be = breakEven(o.payout);
    for (const k in oos) {
      const r = oos[k], t = r.w + r.l;
      r.validated = t >= o.minOosTrades && r.w / t > be;
    }

    // 2) final rules from all data (more samples), validation flags from step 1
    const stats = accumulate({}, candles, F, 0, n, o);
    const rules = buildRules(stats, o);
    for (const k in oos) if (!rules[k]) oos[k].validated = false;
    const validated = Object.keys(rules).filter(k => oos[k] && oos[k].validated).length;

    return {
      version: 1, tf, opts: o, trainedAt: Date.now(),
      candles: n, from: candles[0].t, to: candles[n - 1].t,
      rules, oos, validated,
      report: { rules: Object.keys(rules).length, validated, oosTrades: trades, oosWins: wins,
        oosWinRate: trades ? wins / trades : 0, breakEven: be }
    };
  }

  /** Signal for the last closed candle. */
  function signal(model, candles) {
    if (!model || candles.length < WARMUP + 5) return null;
    const F = features(candles, model.opts);
    const sig = signalFrom(F, candles.length - 1, model.rules, model.opts, model.oos);
    if (!sig) return null;
    const v = model.oos[sig.key];
    return Object.assign(sig, {
      expirySec: sig.h * model.tf,
      oosWinRate: v ? v.w / Math.max(1, v.w + v.l) : null,
      describe: describeKey(sig.key)
    });
  }

  const CODE_NAMES = { B: 'strong buy', b: 'buy', R: 'strong sell', r: 'sell', D: 'doji', H: 'hammer/pin (bull)', S: 'shooting star/pin (bear)' };
  const CTX_NAMES = {
    'S:HH': 'at higher high', 'S:LL': 'at lower low', 'S:M': 'mid range',
    'T:U': 'uptrend', 'T:D': 'downtrend', 'T:F': 'flat',
    'R:OB': 'RSI overbought', 'R:OS': 'RSI oversold', 'R:N': 'RSI neutral',
    'B:A': 'close above BB', 'B:U': 'close below BB', 'B:tA': 'touched upper BB', 'B:tU': 'touched lower BB', 'B:I': 'inside BB'
  };
  function describeKey(key) {
    const [seq, ...ctx] = key.split('|');
    return seq.split('').map(ch => CODE_NAMES[ch] || ch).join(' → ') +
      (ctx.length ? ' | ' + ctx.map(c => CTX_NAMES[c] || c).join(', ') : '');
  }

  /** Merge two sorted candle lists by time (dedupe; newer wins). */
  function mergeCandles(a, b) {
    const m = new Map();
    for (const c of a) m.set(c.t, c);
    for (const c of b) m.set(c.t, c);
    return Array.from(m.values()).sort((x, y) => x.t - y.t);
  }

  const api = { DEFAULTS, classify, features, keysAt, learn, signal, describeKey, mergeCandles, breakEven, wilsonLower };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.BinaryEngine = api;
})(typeof self !== 'undefined' ? self : this);
