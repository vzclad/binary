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
    lengths: [1, 2, 3, 4, 5], // candle pattern length
    minPerWeek: 3,           // pattern must repeat at least this often per week
    maxHorizon: 5,           // check results 1..5 candles after entry (expiry)
    entryDelays: 3,          // entry 0, 1 or 2 candles after the pattern
    lookback: 20,            // structure lookback (higher high / lower low)
    minSamples: 20,          // minimum times a pattern must appear
    minWinRate: 0.58,        // minimum in-sample win rate
    payout: 0.82,            // platform payout, used for break-even
    trainSplit: 0.6,         // 60% learn, 20% choose, 20% final test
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

  // ---------- extra strategy context ----------
  function extraContext(candles, atr, r) {
    const n = candles.length;
    const m = new Array(n).fill('X'), w = new Array(n).fill('N'), lv = new Array(n).fill('N'), k = new Array(n).fill('N'), dv = new Array(n).fill('N');
    // candle size in seconds (median gap)
    const gaps = [];
    for (let i = 1; i < Math.min(n, 500); i++) gaps.push(candles[i].t - candles[i - 1].t);
    gaps.sort((a, b) => a - b);
    const tf = gaps[Math.floor(gaps.length / 2)] || 60;
    // multi-timeframe: trend of 5x and 15x candles, only from COMPLETED higher candles (no look-ahead)
    const htf = mult => {
      const res = new Array(n).fill('F');
      let gid = null, closes = [], e = null, prevE = [], cur = null;
      const kf = 2 / 11;
      for (let i = 0; i < n; i++) {
        const g = Math.floor(candles[i].t / (tf * mult));
        if (gid !== null && g !== gid) { // previous higher candle completed
          e = e === null ? cur : cur * kf + e * (1 - kf);
          prevE.push(e); if (prevE.length > 3) prevE.shift();
          closes.push(cur);
        }
        gid = g; cur = candles[i].c;
        if (prevE.length >= 3) {
          const sl = prevE[2] - prevE[0], last = closes[closes.length - 1];
          res[i] = sl > 0 && last > prevE[2] ? 'U' : sl < 0 && last < prevE[2] ? 'D' : 'F';
        }
      }
      return res;
    };
    const t5 = htf(5), t15 = htf(15);
    const piv = [];
    for (let i = 0; i < n; i++) {
      const c = candles[i], a = atr[i] || 1e-12;
      m[i] = t5[i] === t15[i] && t5[i] !== 'F' ? t5[i] + t15[i] : 'X';
      // sweep: wick breaks the last 20 high/low but closes back inside
      if (i >= 21) {
        let ph = -Infinity, pl = Infinity;
        for (let j = i - 20; j < i; j++) { ph = Math.max(ph, candles[j].h); pl = Math.min(pl, candles[j].l); }
        if (c.h > ph && c.c < ph) w[i] = 'bear';
        else if (c.l < pl && c.c > pl) w[i] = 'bull';
      }
      // S/R: pivots (2 left / 2 right) confirmed 2 candles later; level needs >= 2 touches within 0.3 ATR
      if (i >= 4) {
        const j = i - 2, cj = candles[j];
        const hi = [j - 2, j - 1, j + 1, j + 2].every(x => candles[x].h <= cj.h);
        const lo = [j - 2, j - 1, j + 1, j + 2].every(x => candles[x].l >= cj.l);
        if (hi) piv.push({ p: cj.h, i: j });
        if (lo) piv.push({ p: cj.l, i: j });
        while (piv.length && piv[0].i < i - 150) piv.shift();
      }
      for (const P of piv) {
        if (P.i > i - 3) continue;
        if (c.h >= P.p - 0.2 * a && c.l <= P.p + 0.2 * a) {
          let touches = 0;
          for (const Q of piv) if (Math.abs(Q.p - P.p) <= 0.3 * a) touches++;
          if (touches >= 2) { lv[i] = P.p >= c.c ? 'R' : 'S'; break; }
        }
      }
      // streak of same colour candles
      let cnt = 0; const dir = Math.sign(c.c - c.o);
      for (let j = i; j >= 0 && dir !== 0 && Math.sign(candles[j].c - candles[j].o) === dir; j--) cnt++;
      if (cnt >= 3) k[i] = (dir > 0 ? 'U' : 'D') + Math.min(cnt, 5);
      // RSI divergence: new 20-candle closing high/low but RSI weaker than its own 20-candle extreme
      if (i >= 20) {
        let mh = -Infinity, ml = Infinity, rh = -Infinity, rl = Infinity;
        for (let j = i - 20; j < i; j++) { mh = Math.max(mh, candles[j].c); ml = Math.min(ml, candles[j].c); rh = Math.max(rh, r[j]); rl = Math.min(rl, r[j]); }
        if (c.c > mh && r[i] < rh - 5) dv[i] = 'bear';
        else if (c.c < ml && r[i] > rl + 5) dv[i] = 'bull';
      }
    }
    // swing type of each candle: is it a new swing low / high, and higher or lower than the previous confirmed swing?
    // previous swings = pivots (2 left / 2 right) already confirmed before this candle -> no look-ahead
    const sw = new Array(n).fill('N');
    let lastLow = null, lastHigh = null;
    for (let i = 0; i < n; i++) {
      const j = i - 2;
      if (j >= 2 && j + 2 < n) {
        if ([j - 2, j - 1, j + 1, j + 2].every(x => candles[x].l >= candles[j].l)) lastLow = candles[j].l;
        if ([j - 2, j - 1, j + 1, j + 2].every(x => candles[x].h <= candles[j].h)) lastHigh = candles[j].h;
      }
      if (i < 10) continue;
      let lo = Infinity, hi = -Infinity;
      for (let q = i - 10; q < i; q++) { lo = Math.min(lo, candles[q].l); hi = Math.max(hi, candles[q].h); }
      const c = candles[i];
      if (c.l < lo && lastLow !== null) sw[i] = c.l < lastLow ? 'LL' : 'HL';
      else if (c.h > hi && lastHigh !== null) sw[i] = c.h > lastHigh ? 'HH' : 'LH';
    }
    return { m, w, lv, k, dv, sw };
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
    const X = extraContext(candles, atr, r);
    const F = new Array(n);
    const zones = []; // order blocks: {type:'D'|'S', l, h, at}
    for (let i = 0; i < n; i++) {
      const c = candles[i];
      // order block: last opposite candle before a strong 3-candle impulse (>= 2 ATR)
      if (i >= 3) {
        const move = c.c - candles[i - 2].o, a2 = 2 * (atr[i] || 0);
        if (a2 > 0 && Math.abs(move) >= a2) {
          const up = move > 0;
          for (let j = i - 3; j >= Math.max(0, i - 6); j--) {
            const cj = candles[j];
            if (up ? cj.c < cj.o : cj.c > cj.o) { zones.push({ type: up ? 'D' : 'S', l: cj.l, h: cj.h, at: i }); break; }
          }
          if (zones.length > 10) zones.shift();
        }
      }
      for (let z = zones.length - 1; z >= 0; z--) { // broken zones are removed
        const Z = zones[z];
        if ((Z.type === 'D' && c.c < Z.l) || (Z.type === 'S' && c.c > Z.h)) zones.splice(z, 1);
      }
      let zone = 'N';
      for (const Z of zones) if (Z.at < i - 2 && c.l <= Z.h && c.h >= Z.l) { zone = Z.type; break; }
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
      let code = classify(c, atr[i] || range0(c));
      if (i > 0) { // engulfing: body covers previous opposite body
        const p = candles[i - 1];
        const pb = Math.abs(p.c - p.o), cb = Math.abs(c.c - c.o);
        if (cb > pb && pb > 0 && Math.max(c.o, c.c) >= Math.max(p.o, p.c) && Math.min(c.o, c.c) <= Math.min(p.o, p.c)) {
          if (c.c > c.o && p.c < p.o) code = 'E'; else if (c.c < c.o && p.c > p.o) code = 'e';
        }
      }
      const vr = (c.h - c.l) / (atr[i] || 1e-12);
      F[i] = { code, st, tr, rs, bb: bp, z: zone, m: X.m[i], w: X.w[i], lv: X.lv[i], k: X.k[i], dv: X.dv[i], sw: X.sw[i], vol: vr > 1.5 ? 'H' : vr < 0.6 ? 'L' : 'N', hr: String(Math.floor(((c.t % 86400) / 3600) / 4)) };
    }
    return F;
  }
  function range0(c) { return c.h - c.l; }

  // ---------- keys (pattern + combination of strategy) ----------
  const LOOSE = { B: 'u', b: 'u', E: 'u', R: 'd', r: 'd', e: 'd', H: 'H', S: 'S', D: 'D' };
  function keysAt(F, i, o) {
    const out = [];
    if (i < WARMUP) return out;
    const f = F[i];
    for (const L of o.lengths) {
      if (i - L + 1 < 0) continue;
      let seq = '';
      for (let j = i - L + 1; j <= i; j++) seq += F[j].code;
      // strategy 1: pure candle pattern
      if (L >= 2) out.push(`${seq}`);
      // strategy 2: candle pattern + structure / indicator combination
      out.push(`${seq}|S:${f.st}`);
      out.push(`${seq}|Z:${f.z}`);
      out.push(`${seq}|S:${f.st}|Z:${f.z}`);
      out.push(`${seq}|S:${f.st}|R:${f.rs}`);
      out.push(`${seq}|T:${f.tr}|B:${f.bb}`);
      out.push(`${seq}|S:${f.st}|T:${f.tr}`);
      // new strategies
      out.push(`${seq}|M:${f.m}`);                 // multi-timeframe trend
      out.push(`${seq}|M:${f.m}|S:${f.st}`);
      out.push(`${seq}|W:${f.w}`);                 // false breakout / liquidity sweep
      out.push(`${seq}|L:${f.lv}`);                // support / resistance level
      out.push(`${seq}|L:${f.lv}|W:${f.w}`);
      out.push(`${seq}|H:${f.hr}|V:${f.vol}`);     // time + volatility
      out.push(`${seq}|K:${f.k}`);                 // streak of same colour candles
      out.push(`${seq}|D:${f.dv}`);                // RSI divergence
      // pattern that STARTS at a swing point (HH / HL / LH / LL) and continues with the next candles
      const first = F[i - L + 1];
      if (first.sw !== 'N') out.push(`${seq}|P:${first.sw}`);
      // loose candles: any buy / any sell / hammer / bear pin / doji
      if (L >= 2) {
        let cs = '';
        for (let j = i - L + 1; j <= i; j++) cs += LOOSE[F[j].code];
        out.push(`~${cs}`);
        out.push(`~${cs}|S:${f.st}`);
        if (first.sw !== 'N') out.push(`~${cs}|P:${first.sw}`);
      }
    }
    return out;
  }

  // result of a trade entered at the close of candle i+e, expiring h candles later
  function outcome(candles, i, h, e = 0) {
    const a = candles[i + e].c, b = candles[i + e + h].c;
    return b > a ? 1 : b < a ? -1 : 0;
  }

  function accumulate(stats, candles, F, from, to, o) {
    const H = o.maxHorizon, NE = o.entryDelays;
    for (let i = Math.max(from, WARMUP); i < to - 1; i++) {
      const keys = keysAt(F, i, o);
      for (const k of keys) {
        let s = stats[k];
        if (!s) s = stats[k] = { u: new Array(H * NE).fill(0), d: new Array(H * NE).fill(0), c: 0 };
        s.c++;
        for (let e = 0; e < NE; e++) for (let h = 1; h <= H && i + e + h < to; h++) {
          const r = outcome(candles, i, h, e);
          if (r > 0) s.u[e * H + h - 1]++; else if (r < 0) s.d[e * H + h - 1]++;
        }
      }
    }
    return stats;
  }

  function familyOf(k) { return k.includes('|') ? 'combo' : 'candle'; }
  const STRAT_TAGS = [['P:', 'swing start'], ['M:', 'multi-TF'], ['W:', 'sweep'], ['L:', 'S/R level'], ['H:', 'time/vol'], ['K:', 'streak'], ['D:', 'divergence'], ['Z:', 'supply/demand']];
  function strategyOf(k) {
    if (k[0] === '~') return k.includes('|P:') ? 'swing start' : k.includes('|') ? 'loose + structure' : 'loose candle';
    if (!k.includes('|')) return 'candle';
    for (const [t, name] of STRAT_TAGS) if (k.includes('|' + t)) return name;
    return 'indicator combo';
  }

  function wilsonLower(wins, n, z = 1.64) {
    if (!n) return 0;
    const p = wins / n, d = 1 + z * z / n;
    return (p + z * z / (2 * n) - z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n))) / d;
  }

  function breakEven(payout) { return 1 / (1 + payout); }

  // ---------- multiple-testing safe statistics ----------
  function normCdf(z) {
    const t = 1 / (1 + 0.2316419 * Math.abs(z)), d = 0.3989423 * Math.exp(-z * z / 2);
    const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
    return z > 0 ? 1 - p : p;
  }
  /** one-sided p-value: chance to get >= w wins out of n by pure luck (coin flip) */
  function pLuck(w, n) {
    if (!n) return 1;
    return 1 - normCdf((w - 0.5 - n / 2) / Math.sqrt(n / 4));
  }
  /** Benjamini-Hochberg: which of many tests are real at false-discovery rate q */
  function bhPass(pvals, q = 0.1) {
    const idx = pvals.map((p, i) => [p, i]).sort((a, b) => a[0] - b[0]), m = idx.length;
    let k = -1;
    idx.forEach(([p], r) => { if (p <= q * (r + 1) / m) k = r; });
    return new Set(idx.slice(0, k + 1).map(x => x[1]));
  }
  const MARGIN = 0.02; // win-rate must beat break-even by at least 2 points

  function buildRules(stats, o, weeks) {
    const rules = {};
    const be = breakEven(o.payout);
    for (const k in stats) {
      const s = stats[k];
      const perWeek = s.c / Math.max(weeks || 1, 1e-9);
      if (perWeek < o.minPerWeek) continue;
      let best = null;
      const H = o.maxHorizon;
      for (let x = 0; x < s.u.length; x++) { // x = entryDelay * H + (expiry - 1)
        const n = s.u[x] + s.d[x];
        if (n < o.minSamples) continue;
        const up = s.u[x] >= s.d[x];
        const w = up ? s.u[x] : s.d[x], wr = w / n;
        if (wr < o.minWinRate) continue;
        const lb = wilsonLower(w, n);
        if (lb <= be) continue;
        if (!best || lb > best.lb) best = { key: k, family: familyOf(k), dir: up ? 'BUY' : 'SELL', h: x % H + 1, e: Math.floor(x / H), n, wr, lb, perWeek };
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
      if (o.useBlocks !== false && blocked(F, i, r)) continue;
      hits.push(r);
    }
    if (!hits.length) return null;
    hits.sort((a, b) => b.lb - a.lb);
    const top = hits[0];
    const agree = hits.filter(r => r.dir === top.dir).length;
    const against = hits.length - agree;
    if (against >= agree) return null; // rules disagree -> no trade
    return { dir: top.dir, h: top.h, e: top.e || 0, wr: top.wr, n: top.n, key: top.key, matches: hits.length, agree, against };
  }

  // ---------- failure analysis: when does a winning pattern lose? ----------
  const ATTRS = ['st', 'tr', 'rs', 'bb', 'z', 'vol', 'hr', 'prev'];
  function attrsAt(F, i, key) {
    const L = key.split('|')[0].replace('~', '').length, f = F[i];
    const p = F[i - L];
    return { st: f.st, tr: f.tr, rs: f.rs, bb: f.bb, z: f.z, vol: f.vol, hr: f.hr, prev: p ? p.code : '-' };
  }
  function blocked(F, i, r) {
    if (!r.blocks || !r.blocks.length) return false;
    const a = attrsAt(F, i, r.key);
    return r.blocks.some(b => a[b.a] === b.v);
  }
  /** For every rule, find conditions where it mostly loses -> block them. */
  function computeBlocks(rules, candles, F, from, to, o) {
    const be = breakEven(o.payout), acc = {};
    for (let i = Math.max(from, WARMUP); i < to - 1; i++) {
      for (const k of keysAt(F, i, o)) {
        const r = rules[k];
        if (!r || i + (r.e || 0) + r.h >= to) continue;
        const res = outcome(candles, i, r.h, r.e || 0);
        if (res === 0) continue;
        const win = (res > 0) === (r.dir === 'BUY');
        const a = attrsAt(F, i, k), m = acc[k] || (acc[k] = {});
        for (const name of ATTRS) {
          const id = name + ':' + a[name], x = m[id] || (m[id] = { w: 0, l: 0 });
          win ? x.w++ : x.l++;
        }
      }
    }
    for (const k in rules) {
      const r = rules[k], m = acc[k] || {};
      r.blocks = [];
      for (const id in m) {
        const x = m[id], n = x.w + x.l;
        if (n >= 8 && x.w / n < be && x.w / n < r.wr - 0.15) {
          const [a, v] = id.split(':');
          r.blocks.push({ a, v, w: x.w, l: x.l });
        }
      }
    }
  }

  /**
   * Learn from history. candles: [{t,o,h,l,c}] sorted by time. tf: seconds per candle.
   */
  function learn(candles, tf, opts) {
    const o = Object.assign({}, DEFAULTS, opts);
    const n = candles.length;
    if (n < WARMUP + 100) throw new Error(`Need at least ${WARMUP + 100} candles, got ${n}`);
    const F = features(candles, o);
    // 3-way split: 60% learn, 20% choose (validate), last 20% final test never used for choosing
    const a1 = Math.floor(n * o.trainSplit), a2 = Math.floor(n * (o.trainSplit + (1 - o.trainSplit) / 2));
    const wk = (x, y) => (candles[y - 1].t - candles[x].t) / 604800;
    const trainRules = buildRules(accumulate({}, candles, F, 0, a1, o), o, wk(0, a1));
    computeBlocks(trainRules, candles, F, 0, a1, o);
    function evalRange(from, to, useBlocks, oosMap) {
      const per = {}, strat = {}; let t = 0, w = 0;
      const opt = Object.assign({}, o, { onlyValidated: !!oosMap, useBlocks });
      for (let i = from; i < to - 1; i++) {
        const sig = signalFrom(F, i, trainRules, opt, oosMap);
        if (!sig || i + sig.e + sig.h >= to) continue;
        const r = outcome(candles, i, sig.h, sig.e);
        if (r === 0) continue;
        const win = (r > 0) === (sig.dir === 'BUY');
        t++; if (win) w++;
        const rec = per[sig.key] || (per[sig.key] = { w: 0, l: 0 });
        win ? rec.w++ : rec.l++;
        const st = strat[strategyOf(sig.key)] || (strat[strategyOf(sig.key)] = { w: 0, l: 0 });
        win ? st.w++ : st.l++;
      }
      return { per, strat, t, w };
    }
    const raw = evalRange(a1, a2, false), filt = evalRange(a1, a2, true);
    const rawWr = raw.t ? raw.w / raw.t : 0, filtWr = filt.t ? filt.w / filt.t : 0;
    const filtersHelp = filt.t >= 10 && filtWr > rawWr;
    const oos = (filtersHelp ? filt : raw).per;
    const be = breakEven(o.payout);
    for (const k in oos) {
      const r = oos[k], t = r.w + r.l;
      r.validated = t >= o.minOosTrades && r.w / t > be;
    }
    // every learned pattern on its own, on the final test part (for the Discover list)
    const final = {};
    for (let i = a2; i < n - 1; i++) {
      for (const k of keysAt(F, i, o)) {
        const r = trainRules[k];
        if (!r || i + (r.e || 0) + r.h >= n) continue;
        const res = outcome(candles, i, r.h, r.e || 0);
        if (res === 0) continue;
        const f = final[k] || (final[k] = { w: 0, l: 0, dir: r.dir, e: r.e || 0, h: r.h, wr: r.wr, n: r.n, perWeek: r.perWeek });
        (res > 0) === (r.dir === 'BUY') ? f.w++ : f.l++;
      }
    }
    // final honest test: only validated rules, on data never used for learning or choosing
    const test = evalRange(a2, n, filtersHelp, oos);
    const trades = test.t, wins = test.w;

    // final rules from all data for live use; validation flags from the choose step
    const stats = accumulate({}, candles, F, 0, n, o);
    const rules = buildRules(stats, o, wk(0, n));
    computeBlocks(rules, candles, F, 0, n, o);
    if (!filtersHelp) for (const k in rules) rules[k].blocks = [];
    for (const k in rules) rules[k].strategy = strategyOf(k);
    for (const k in oos) if (!rules[k]) oos[k].validated = false;
    const validated = Object.keys(rules).filter(k => oos[k] && oos[k].validated).length;
    // only strategies that ALSO win on the final test may give live signals
    const sEntries = Object.entries(test.strat).filter(([, v]) => v.w + v.l >= 20);
    const sPass = bhPass(sEntries.map(([, v]) => pLuck(v.w, v.w + v.l)), 0.05);
    const allowed = sEntries.filter(([, v], i) => sPass.has(i) && v.w / (v.w + v.l) >= be + MARGIN).map(([k]) => k);

    return {
      version: 1, tf, opts: o, trainedAt: Date.now(),
      candles: n, from: candles[0].t, to: candles[n - 1].t,
      rules, oos, validated, allowed, final,
      report: { rules: Object.keys(rules).length, validated,
        candleRules: Object.values(rules).filter(r => r.family === 'candle').length,
        comboRules: Object.values(rules).filter(r => r.family === 'combo').length, oosTrades: trades, oosWins: wins,
        oosWinRate: trades ? wins / trades : 0, breakEven: be,
        filters: { used: filtersHelp, rawTrades: raw.t, rawWinRate: rawWr, filteredTrades: filt.t, filteredWinRate: filtWr },
        strategies: test.strat, allowed }
    };
  }

  /** Signal for the last closed candle. */
  function signal(model, candles) {
    if (!model || candles.length < WARMUP + 5) return null;
    const F = features(candles, model.opts);
    let rules = model.rules;
    if (model.allowed) { // keep only strategies that passed the final test ...
      rules = {};
      for (const k in model.rules) if (model.allowed.includes(strategyOf(k))) rules[k] = model.rules[k];
      // ... plus every single pattern proven on its own (✅ in Discover), with its own entry/expiry
      if (!model._proven) model._proven = discover(model, 100000).filter(d => d.proven);
      for (const d of model._proven) {
        const f = model.final[d.key];
        rules[d.key] = { key: d.key, family: familyOf(d.key), strategy: d.strategy, dir: f.dir, e: f.e, h: f.h, n: f.n, wr: f.wr,
          lb: wilsonLower(f.w, f.w + f.l), blocks: (model.rules[d.key] || {}).blocks || [] };
      }
    }
    const sig = signalFrom(F, candles.length - 1, rules, model.opts, model.oos);
    if (!sig) return null;
    const v = model.oos[sig.key];
    return Object.assign(sig, {
      expirySec: sig.h * model.tf, entryDelaySec: sig.e * model.tf,
      oosWinRate: v ? v.w / Math.max(1, v.w + v.l) : null,
      describe: describeKey(sig.key)
    });
  }

  const CODE_NAMES = { u: 'any buy', d: 'any sell', E: 'bull engulfing', e: 'bear engulfing', B: 'strong buy', b: 'buy', R: 'strong sell', r: 'sell', D: 'doji', H: 'hammer/pin (bull)', S: 'shooting star/pin (bear)' };
  const CTX_NAMES = {
    'S:HH': 'at higher high', 'S:LL': 'at lower low', 'S:M': 'mid range',
    'T:U': 'uptrend', 'T:D': 'downtrend', 'T:F': 'flat',
    'R:OB': 'RSI overbought', 'R:OS': 'RSI oversold', 'R:N': 'RSI neutral',
    'M:UU': '5x+15x TF uptrend', 'M:DD': '5x+15x TF downtrend', 'M:X': 'higher TF mixed',
    'W:bear': 'bearish sweep (fake breakout up)', 'W:bull': 'bullish sweep (fake breakout down)', 'W:N': 'no sweep',
    'L:R': 'at resistance level', 'L:S': 'at support level', 'L:N': 'no S/R level',
    'V:H': 'high volatility', 'V:L': 'low volatility', 'V:N': 'normal volatility',
    'D:bear': 'bearish RSI divergence', 'D:bull': 'bullish RSI divergence', 'D:N': 'no divergence',
    'P:LL': 'starts at lower low', 'P:HL': 'starts at higher low', 'P:HH': 'starts at higher high', 'P:LH': 'starts at lower high',
    'Z:D': 'in demand/order block', 'Z:S': 'in supply/order block', 'Z:N': 'no zone',
    'B:A': 'close above BB', 'B:U': 'close below BB', 'B:tA': 'touched upper BB', 'B:tU': 'touched lower BB', 'B:I': 'inside BB'
  };
  function describeKey(key) {
    const [seq0, ...ctx] = key.split('|');
    const seq = seq0.replace('~', '');
    const nm = c => CTX_NAMES[c] || (c.startsWith('H:') ? `hours ${c.slice(2) * 4}-${c.slice(2) * 4 + 4} UTC` : c.startsWith('K:') ? (c === 'K:N' ? 'no streak' : `${c[3]} ${c[2] === 'U' ? 'green' : 'red'} candles in a row`) : c);
    return seq.split('').map(ch => CODE_NAMES[ch] || ch).join(' → ') + (ctx.length ? ' | ' + ctx.map(nm).join(', ') : '');
  }

  const ATTR_NAMES = { st: 'structure', tr: 'trend', rs: 'RSI', bb: 'Bollinger', z: 'zone', vol: 'volatility', hr: 'hour block (UTC/4h)', prev: 'candle before pattern' };
  function describeBlock(b) {
    const v = b.a === 'prev' ? (CODE_NAMES[b.v] || b.v) : b.a === 'vol' ? ({ H: 'high', L: 'low', N: 'normal' }[b.v]) :
      b.a === 'hr' ? `${b.v * 4}:00-${b.v * 4 + 4}:00` : (CTX_NAMES[{ st: 'S', tr: 'T', rs: 'R', bb: 'B', z: 'Z' }[b.a] + ':' + b.v] || b.v);
    return `skip when ${ATTR_NAMES[b.a]} = ${v} (${b.w}W/${b.l}L)`;
  }

  // ---------- manual pattern check (user-defined sequence) ----------
  // tokens: H hammer, S shooting star/bear pin, P any pin, B strong bull, R strong bear,
  //         b any bull (incl. strong/engulfing/hammer), r any bear, D doji
  const TOKENS = { H: 'H', S: 'S', P: 'HS', B: 'BE', R: 'Re', b: 'BbEH', r: 'RreS', D: 'D' };
  function checkPattern(candles, tokens, dir, opts) {
    const o = Object.assign({}, DEFAULTS, opts), F = features(candles, o), n = candles.length, H = o.maxHorizon;
    const L = tokens.length, cut = Math.floor(n * 0.8);
    const blank = () => ({ w: new Array(H).fill(0), l: new Array(H).fill(0) });
    const all = blank(), recent = blank(), byCtx = {}, last = [];
    const grid = Array.from({ length: H * o.entryDelays }, () => ({ w: 0, l: 0 }));
    let count = 0;
    for (let i = Math.max(L, WARMUP); i < n - 1; i++) {
      let ok = true;
      for (let k = 0; k < L && ok; k++) ok = (TOKENS[tokens[k]] || tokens[k]).includes(F[i - L + 1 + k].code);
      if (!ok) continue;
      count++;
      const ctx = 'S:' + F[i].st, c = byCtx[ctx] || (byCtx[ctx] = blank());
      for (let h = 1; h <= H && i + h < n; h++) {
        const r = outcome(candles, i, h);
        if (r === 0) continue;
        const win = (r > 0) === (dir === 'BUY');
        for (const x of i >= cut ? [all, recent, c] : [all, c]) win ? x.w[h - 1]++ : x.l[h - 1]++;
      }
      for (let e = 0; e < o.entryDelays; e++) for (let h = 1; h <= H && i + e + h < n; h++) { // entry x expiry grid
        const r = outcome(candles, i, h, e);
        if (r === 0) continue;
        const g = grid[e * H + h - 1];
        (r > 0) === (dir === 'BUY') ? g.w++ : g.l++;
      }
      const r1 = i + 1 < n ? outcome(candles, i, 1) : 0;
      last.push({ t: candles[i].t, res: r1 === 0 ? 'DRAW' : (r1 > 0) === (dir === 'BUY') ? 'WIN' : 'LOSS' });
    }
    const weeks = (candles[n - 1].t - candles[0].t) / 604800;
    return { count, grid, H, NE: o.entryDelays, perWeek: count / Math.max(weeks, 1e-9), all, recent, byCtx, last: last.slice(-10).reverse(), breakEven: breakEven(o.payout) };
  }

  /** Discovered patterns ranked for people: proven first (learn + choose + final test all good). */
  function discover(model, limit = 20) {
    const be = breakEven(model.opts.payout), out = [];
    // candidates: chosen on the learn part, passed the choose part; judged once on the untouched final part
    const cands = [];
    for (const k in model.final || {}) {
      const f = model.final[k], v = model.oos[k] || { w: 0, l: 0 }, ft = f.w + f.l;
      if (ft >= 5) cands.push({ k, f, v, ft });
    }
    // many patterns are tested at once -> control false discoveries (Benjamini-Hochberg, 10%)
    const strong = cands.filter(c => c.ft >= 15 && c.v.validated);
    const pass = bhPass(strong.map(c => pLuck(c.f.w, c.ft)), 0.05);
    const provenSet = new Set(strong.filter((c, i) => pass.has(i) && c.f.w / c.ft >= be + MARGIN).map(c => c.k));
    for (const { k, f, v, ft } of cands) {
      const proven = provenSet.has(k);
      const promising = !proven && ft >= 10 && pLuck(f.w, ft) < 0.05 && f.w / ft > be && v.w + v.l >= 5 && v.w / (v.w + v.l) > be;
      if (!proven && !promising) continue;
      out.push({ key: k, name: describeKey(k), strategy: strategyOf(k), dir: f.dir, e: f.e || 0, h: f.h, perWeek: f.perWeek,
        learnWr: f.wr, learnN: f.n, finalW: f.w, finalL: f.l, proven, pLuck: pLuck(f.w, ft), score: (proven ? 1 : 0) + wilsonLower(f.w, ft) });
    }
    return out.sort((a, b) => b.score - a.score).slice(0, limit);
  }

  /**
   * Full scan: EVERY candle sequence (1-5 candles, exact + loose), anywhere / at higher high / at lower low,
   * and what the market did 1..5 candles after it. Nothing filtered except very rare patterns.
   */
  function fullScan(candles, opts) {
    const o = Object.assign({}, DEFAULTS, opts), F = features(candles, o), n = candles.length, H = o.maxHorizon;
    const cut = Math.floor(n * 0.8), map = {};
    const add = (key, i) => {
      const x = map[key] || (map[key] = { c: 0, up: new Array(H).fill(0), dn: new Array(H).fill(0), fup: new Array(H).fill(0), fdn: new Array(H).fill(0) });
      x.c++;
      for (let h = 1; h <= H && i + h < n; h++) {
        const r = outcome(candles, i, h);
        if (r > 0) { x.up[h - 1]++; if (i >= cut) x.fup[h - 1]++; } else if (r < 0) { x.dn[h - 1]++; if (i >= cut) x.fdn[h - 1]++; }
      }
    };
    for (let i = WARMUP; i < n - 1; i++) {
      const place = F[i].st === 'HH' ? 'higher high' : F[i].st === 'LL' ? 'lower low' : 'mid';
      for (let L = 1; L <= 5; L++) {
        let ex = '', lo = '';
        for (let j = i - L + 1; j <= i; j++) { ex += F[j].code; lo += LOOSE[F[j].code]; }
        for (const seq of L === 1 ? [ex] : [ex, '~' + lo]) { add(seq + '|any', i); add(seq + '|' + place, i); }
      }
    }
    const weeks = (candles[n - 1].t - candles[0].t) / 604800, be = breakEven(o.payout), rows = [];
    for (const k in map) {
      const x = map[k];
      if (x.c < 10) continue;
      const [seq, place] = k.split('|');
      let best = null;
      for (let h = 0; h < H; h++) {
        const t = x.up[h] + x.dn[h]; if (!t) continue;
        const up = x.up[h] >= x.dn[h], w = up ? x.up[h] : x.dn[h];
        if (!best || w / t > best.wr) best = { dir: up ? 'BUY' : 'SELL', h: h + 1, wr: w / t, t, lb: wilsonLower(w, t) };
      }
      if (!best) continue;
      const fw = best.dir === 'BUY' ? x.fup[best.h - 1] : x.fdn[best.h - 1], ft = x.fup[best.h - 1] + x.fdn[best.h - 1];
      rows.push({ pattern: describeKey(seq), seq, place, count: x.c, perWeek: x.c / Math.max(weeks, 1e-9),
        buyWin: x.up.map((u, h) => (u + x.dn[h]) ? u / (u + x.dn[h]) : null), n: x.up.map((u, h) => u + x.dn[h]),
        best, finalWr: ft ? fw / ft : null, finalT: ft, edge: best.lb > be });
    }
    return rows.sort((a, b) => b.best.lb - a.best.lb);
  }

  /** Indexes where a key happened (for saving pattern images). */
  function occurrences(candles, model, key, limit = 5) {
    const F = features(candles, model.opts), out = [];
    for (let i = candles.length - 2; i >= WARMUP && out.length < limit; i--) if (keysAt(F, i, model.opts).includes(key)) out.push(i);
    return out;
  }

  /** Merge two sorted candle lists by time (dedupe; newer wins). */
  function mergeCandles(a, b) {
    const m = new Map();
    for (const c of a) m.set(c.t, c);
    for (const c of b) m.set(c.t, c);
    return Array.from(m.values()).sort((x, y) => x.t - y.t);
  }

  const api = { pLuck, bhPass, fullScan, discover, checkPattern, TOKENS, strategyOf, describeBlock, occurrences, familyOf, DEFAULTS, classify, features, keysAt, learn, signal, describeKey, mergeCandles, breakEven, wilsonLower };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.BinaryEngine = api;
})(typeof self !== 'undefined' ? self : this);
