/*
 * Indicators + conditions. NON-REPAINT by design:
 *  - every value at candle i uses only candles 0..i (no future data, no centred windows, no zigzag)
 *  - fractals are used only after their 2 confirming candles closed
 *  - Ichimoku cloud at i uses spans computed at i-26 (that is what the chart shows at i)
 * test/indicators.test.js proves this: values for candle i are identical with and without later candles.
 * Works in browser (self.Indicators) and Node (module.exports).
 */
(function (root) {
  'use strict';
  const nanArr = n => new Float64Array(n).fill(NaN);
  const isN = Number.isNaN;

  // ---------- basic moving averages (NaN-aware, causal) ----------
  function sma(x, p) {
    const n = x.length, out = nanArr(n); let s = 0, k = 0;
    for (let i = 0; i < n; i++) {
      const v = x[i];
      if (isN(v)) { s = 0; k = 0; continue; }
      s += v; k++;
      if (k > p) { s -= x[i - p]; k = p; }
      if (k === p) out[i] = s / p;
    }
    return out;
  }
  function ema(x, p) {
    const n = x.length, out = nanArr(n), a = 2 / (p + 1); let e = NaN, k = 0;
    for (let i = 0; i < n; i++) {
      const v = x[i]; if (isN(v)) continue;
      e = isN(e) ? v : v * a + e * (1 - a); k++;
      if (k >= p) out[i] = e;
    }
    return out;
  }
  function rma(x, p) { // Wilder smoothing, seeded with SMA
    const n = x.length, out = nanArr(n); let r = NaN, k = 0, s = 0;
    for (let i = 0; i < n; i++) {
      const v = x[i]; if (isN(v)) continue;
      k++;
      if (k < p) { s += v; continue; }
      if (k === p) { s += v; r = s / p; } else r = (r * (p - 1) + v) / p;
      out[i] = r;
    }
    return out;
  }
  function sum(x, p) { const m = sma(x, p); for (let i = 0; i < m.length; i++) m[i] *= p; return m; }
  function highest(x, p) {
    const n = x.length, out = nanArr(n);
    for (let i = p - 1; i < n; i++) { let m = -Infinity; for (let j = i - p + 1; j <= i; j++) { if (isN(x[j])) { m = NaN; break; } if (x[j] > m) m = x[j]; } out[i] = m; }
    return out;
  }
  function lowest(x, p) {
    const n = x.length, out = nanArr(n);
    for (let i = p - 1; i < n; i++) { let m = Infinity; for (let j = i - p + 1; j <= i; j++) { if (isN(x[j])) { m = NaN; break; } if (x[j] < m) m = x[j]; } out[i] = m; }
    return out;
  }
  const map2 = (a, b, f) => { const o = nanArr(a.length); for (let i = 0; i < a.length; i++) o[i] = f(a[i], b[i], i); return o; };

  // ---------- indicators ----------
  function rsi(c, p) {
    const n = c.length, g = nanArr(n), l = nanArr(n);
    for (let i = 1; i < n; i++) { const d = c[i] - c[i - 1]; g[i] = d > 0 ? d : 0; l[i] = d < 0 ? -d : 0; }
    const ag = rma(g, p), al = rma(l, p);
    return map2(ag, al, (a, b) => isN(a) || isN(b) ? NaN : b === 0 ? 100 : 100 - 100 / (1 + a / b));
  }
  function stoch(h, l, c, kp, dp, sm) {
    const hh = highest(h, kp), ll = lowest(l, kp);
    const raw = map2(hh, ll, (H, L, i) => isN(H) || isN(L) ? NaN : H === L ? 50 : (c[i] - L) / (H - L) * 100);
    const k = sma(raw, sm); return { k, d: sma(k, dp) };
  }
  function stochRsi(c) {
    const r = rsi(c, 14), hh = highest(r, 14), ll = lowest(r, 14);
    const raw = map2(hh, ll, (H, L, i) => isN(H) || isN(L) ? NaN : H === L ? 50 : (r[i] - L) / (H - L) * 100);
    const k = sma(raw, 3); return { k, d: sma(k, 3) };
  }
  function cci(h, l, c, p) {
    const n = c.length, tp = nanArr(n); for (let i = 0; i < n; i++) tp[i] = (h[i] + l[i] + c[i]) / 3;
    const m = sma(tp, p), out = nanArr(n);
    for (let i = p - 1; i < n; i++) { let md = 0; for (let j = i - p + 1; j <= i; j++) md += Math.abs(tp[j] - m[i]); md /= p; out[i] = md === 0 ? 0 : (tp[i] - m[i]) / (0.015 * md); }
    return out;
  }
  function willr(h, l, c, p) { const hh = highest(h, p), ll = lowest(l, p); return map2(hh, ll, (H, L, i) => isN(H) ? NaN : H === L ? -50 : (H - c[i]) / (H - L) * -100); }
  function macd(c) {
    const line = map2(ema(c, 12), ema(c, 26), (a, b) => a - b), sig = ema(line, 9);
    return { line, sig, hist: map2(line, sig, (a, b) => a - b) };
  }
  function boll(c, p, k) {
    const m = sma(c, p), n = c.length, up = nanArr(n), lo = nanArr(n), bw = nanArr(n);
    for (let i = p - 1; i < n; i++) { let v = 0; for (let j = i - p + 1; j <= i; j++) v += (c[j] - m[i]) ** 2; const sd = Math.sqrt(v / p); up[i] = m[i] + k * sd; lo[i] = m[i] - k * sd; bw[i] = m[i] ? (up[i] - lo[i]) / m[i] : NaN; }
    return { m, up, lo, bw };
  }
  function trueRange(h, l, c) { const n = c.length, tr = nanArr(n); for (let i = 0; i < n; i++) tr[i] = i ? Math.max(h[i] - l[i], Math.abs(h[i] - c[i - 1]), Math.abs(l[i] - c[i - 1])) : h[i] - l[i]; return tr; }
  function atr(h, l, c, p) { return rma(trueRange(h, l, c), p); }
  function adx(h, l, c, p) {
    const n = c.length, pdm = nanArr(n), mdm = nanArr(n);
    for (let i = 1; i < n; i++) { const up = h[i] - h[i - 1], dn = l[i - 1] - l[i]; pdm[i] = up > dn && up > 0 ? up : 0; mdm[i] = dn > up && dn > 0 ? dn : 0; }
    const tr = trueRange(h, l, c); tr[0] = NaN;
    const a = rma(tr, p), sp = rma(pdm, p), sm = rma(mdm, p);
    const pdi = map2(sp, a, (x, y) => y ? 100 * x / y : NaN), mdi = map2(sm, a, (x, y) => y ? 100 * x / y : NaN);
    const dx = map2(pdi, mdi, (x, y) => x + y ? 100 * Math.abs(x - y) / (x + y) : 0);
    return { pdi, mdi, adx: rma(dx, p) };
  }
  function psar(h, l) {
    const n = h.length, sar = nanArr(n), dir = new Int8Array(n);
    if (n < 2) return { sar, dir };
    let up = h[1] >= h[0], ep = up ? h[0] : l[0], s = up ? l[0] : h[0], af = 0.02;
    for (let i = 1; i < n; i++) {
      s = s + af * (ep - s);
      if (up) {
        s = Math.min(s, l[i - 1], i > 1 ? l[i - 2] : l[i - 1]);
        if (l[i] < s) { up = false; s = ep; ep = l[i]; af = 0.02; }
        else if (h[i] > ep) { ep = h[i]; af = Math.min(af + 0.02, 0.2); }
      } else {
        s = Math.max(s, h[i - 1], i > 1 ? h[i - 2] : h[i - 1]);
        if (h[i] > s) { up = true; s = ep; ep = h[i]; af = 0.02; }
        else if (l[i] < ep) { ep = l[i]; af = Math.min(af + 0.02, 0.2); }
      }
      sar[i] = s; dir[i] = up ? 1 : -1;
    }
    return { sar, dir };
  }
  function supertrend(h, l, c, p, mult) {
    const n = c.length, a = atr(h, l, c, p), dir = new Int8Array(n);
    let fu = NaN, fd = NaN, d = 1;
    for (let i = 0; i < n; i++) {
      if (isN(a[i])) continue;
      const hl2 = (h[i] + l[i]) / 2, bu = hl2 - mult * a[i], bd = hl2 + mult * a[i];
      const pu = fu, pd = fd;
      fu = isN(pu) ? bu : (c[i - 1] > pu ? Math.max(bu, pu) : bu);
      fd = isN(pd) ? bd : (c[i - 1] < pd ? Math.min(bd, pd) : bd);
      if (!isN(pd) && c[i] > pd) d = 1; else if (!isN(pu) && c[i] < pu) d = -1;
      dir[i] = d;
    }
    return dir;
  }
  function ichimoku(h, l, c) {
    const mid = p => map2(highest(h, p), lowest(l, p), (a, b) => (a + b) / 2);
    const ten = mid(9), kij = mid(26), sb = mid(52), n = c.length;
    const top = nanArr(n), bot = nanArr(n);
    for (let i = 26; i < n; i++) { const A = (ten[i - 26] + kij[i - 26]) / 2, B = sb[i - 26]; top[i] = Math.max(A, B); bot[i] = Math.min(A, B); }
    return { ten, kij, top, bot };
  }
  function aroon(h, l, p) {
    const n = h.length, up = nanArr(n), dn = nanArr(n);
    for (let i = p; i < n; i++) {
      let hi = i, lo = i;
      for (let j = i; j >= i - p; j--) { if (h[j] > h[hi]) hi = j; if (l[j] < l[lo]) lo = j; }
      up[i] = 100 * (p - (i - hi)) / p; dn[i] = 100 * (p - (i - lo)) / p;
    }
    return { up, dn };
  }
  function ao(h, l) { const n = h.length, m = nanArr(n); for (let i = 0; i < n; i++) m[i] = (h[i] + l[i]) / 2; return map2(sma(m, 5), sma(m, 34), (a, b) => a - b); }
  function roc(c, p) { const n = c.length, o = nanArr(n); for (let i = p; i < n; i++) o[i] = (c[i] - c[i - p]) / c[i - p] * 100; return o; }
  function trix(c) {
    const e3 = ema(ema(ema(c, 15), 15), 15), n = c.length, t = nanArr(n);
    for (let i = 1; i < n; i++) t[i] = isN(e3[i - 1]) || isN(e3[i]) ? NaN : (e3[i] - e3[i - 1]) / e3[i - 1] * 10000;
    return { t, sig: ema(t, 9) };
  }
  function uo(h, l, c) {
    const n = c.length, bp = nanArr(n), tr = nanArr(n);
    for (let i = 1; i < n; i++) { const mn = Math.min(l[i], c[i - 1]); bp[i] = c[i] - mn; tr[i] = Math.max(h[i], c[i - 1]) - mn; }
    const r = p => map2(sum(bp, p), sum(tr, p), (a, b) => b ? a / b : NaN);
    const a7 = r(7), a14 = r(14), a28 = r(28);
    return map2(a7, a14, (x, y, i) => 100 * (4 * x + 2 * y + a28[i]) / 7);
  }
  function cmo(c, p) {
    const n = c.length, u = nanArr(n), d = nanArr(n);
    for (let i = 1; i < n; i++) { const x = c[i] - c[i - 1]; u[i] = x > 0 ? x : 0; d[i] = x < 0 ? -x : 0; }
    return map2(sum(u, p), sum(d, p), (a, b) => a + b ? 100 * (a - b) / (a + b) : 0);
  }
  function vortex(h, l, c, p) {
    const n = c.length, vp = nanArr(n), vm = nanArr(n), tr = trueRange(h, l, c); tr[0] = NaN;
    for (let i = 1; i < n; i++) { vp[i] = Math.abs(h[i] - l[i - 1]); vm[i] = Math.abs(l[i] - h[i - 1]); }
    const st = sum(tr, p);
    return { p: map2(sum(vp, p), st, (a, b) => b ? a / b : NaN), m: map2(sum(vm, p), st, (a, b) => b ? a / b : NaN) };
  }
  function heikin(o, h, l, c) {
    const n = c.length, hc = nanArr(n), ho = nanArr(n), hh = nanArr(n), hl = nanArr(n);
    for (let i = 0; i < n; i++) {
      hc[i] = (o[i] + h[i] + l[i] + c[i]) / 4;
      ho[i] = i ? (ho[i - 1] + hc[i - 1]) / 2 : (o[0] + c[0]) / 2;
      hh[i] = Math.max(h[i], ho[i], hc[i]); hl[i] = Math.min(l[i], ho[i], hc[i]);
    }
    return { o: ho, c: hc, h: hh, l: hl };
  }

  // ---------- conditions ----------
  // each condition: { id, name, dir: +1 natural BUY / -1 natural SELL / 0 neutral, a: Uint8Array(n) }
  function computeConditions(candles) {
    const n = candles.length;
    const o = new Float64Array(n), h = new Float64Array(n), l = new Float64Array(n), c = new Float64Array(n);
    for (let i = 0; i < n; i++) { const x = candles[i]; o[i] = x.o; h[i] = x.h; l[i] = x.l; c[i] = x.c; }
    const out = [];
    const add = (id, name, dir, f) => { const a = new Uint8Array(n); for (let i = 2; i < n; i++) a[i] = f(i) ? 1 : 0; out.push({ id, name, dir, a }); };
    const xUp = (a, b) => i => a[i] > b[i] && a[i - 1] <= b[i - 1];
    const xDn = (a, b) => i => a[i] < b[i] && a[i - 1] >= b[i - 1];
    const xUpL = (a, v) => i => a[i] > v && a[i - 1] <= v;
    const xDnL = (a, v) => i => a[i] < v && a[i - 1] >= v;

    for (const p of [7, 14, 21]) {
      const r = rsi(c, p), lo = p === 7 ? 20 : 30, hi = p === 7 ? 80 : 70;
      add(`rsi${p}_os`, `RSI${p} < ${lo}`, 1, i => r[i] < lo);
      add(`rsi${p}_ob`, `RSI${p} > ${hi}`, -1, i => r[i] > hi);
      add(`rsi${p}_xos`, `RSI${p} cross up ${lo}`, 1, xUpL(r, lo));
      add(`rsi${p}_xob`, `RSI${p} cross down ${hi}`, -1, xDnL(r, hi));
      add(`rsi${p}_gt50`, `RSI${p} > 50`, 1, i => r[i] > 50);
      add(`rsi${p}_lt50`, `RSI${p} < 50`, -1, i => r[i] < 50);
    }
    for (const [kp, dp, sm] of [[14, 3, 3], [5, 3, 3]]) {
      const s = stoch(h, l, c, kp, dp, sm), tag = `stoch${kp}`;
      add(`${tag}_os`, `Stoch(${kp}) K < 20`, 1, i => s.k[i] < 20);
      add(`${tag}_ob`, `Stoch(${kp}) K > 80`, -1, i => s.k[i] > 80);
      add(`${tag}_xup`, `Stoch(${kp}) K cross up D`, 1, xUp(s.k, s.d));
      add(`${tag}_xdn`, `Stoch(${kp}) K cross down D`, -1, xDn(s.k, s.d));
      add(`${tag}_xupos`, `Stoch(${kp}) cross up below 20`, 1, i => xUp(s.k, s.d)(i) && s.k[i] < 25);
      add(`${tag}_xdnob`, `Stoch(${kp}) cross down above 80`, -1, i => xDn(s.k, s.d)(i) && s.k[i] > 75);
    }
    { const s = stochRsi(c);
      add('srsi_os', 'StochRSI < 20', 1, i => s.k[i] < 20); add('srsi_ob', 'StochRSI > 80', -1, i => s.k[i] > 80);
      add('srsi_xup', 'StochRSI cross up', 1, xUp(s.k, s.d)); add('srsi_xdn', 'StochRSI cross down', -1, xDn(s.k, s.d)); }
    for (const p of [14, 20]) {
      const x = cci(h, l, c, p);
      add(`cci${p}_os`, `CCI${p} < -100`, 1, i => x[i] < -100); add(`cci${p}_ob`, `CCI${p} > 100`, -1, i => x[i] > 100);
      add(`cci${p}_xos`, `CCI${p} cross up -100`, 1, xUpL(x, -100)); add(`cci${p}_xob`, `CCI${p} cross down 100`, -1, xDnL(x, 100));
      add(`cci${p}_x0u`, `CCI${p} cross up 0`, 1, xUpL(x, 0)); add(`cci${p}_x0d`, `CCI${p} cross down 0`, -1, xDnL(x, 0));
    }
    { const w = willr(h, l, c, 14);
      add('wr_os', 'Williams %R < -80', 1, i => w[i] < -80); add('wr_ob', 'Williams %R > -20', -1, i => w[i] > -20);
      add('wr_xos', 'Williams %R cross up -80', 1, xUpL(w, -80)); add('wr_xob', 'Williams %R cross down -20', -1, xDnL(w, -20)); }
    { const m = macd(c);
      add('macd_xup', 'MACD cross up signal', 1, xUp(m.line, m.sig)); add('macd_xdn', 'MACD cross down signal', -1, xDn(m.line, m.sig));
      add('macd_pos', 'MACD > 0', 1, i => m.line[i] > 0); add('macd_neg', 'MACD < 0', -1, i => m.line[i] < 0);
      add('macd_hup', 'MACD histogram rising', 1, i => m.hist[i] > m.hist[i - 1]); add('macd_hdn', 'MACD histogram falling', -1, i => m.hist[i] < m.hist[i - 1]);
      add('macd_x0u', 'MACD cross up 0', 1, xUpL(m.line, 0)); add('macd_x0d', 'MACD cross down 0', -1, xDnL(m.line, 0)); }
    { const e5 = ema(c, 5), e9 = ema(c, 9), e13 = ema(c, 13), e20 = ema(c, 20), e21 = ema(c, 21), e50 = ema(c, 50), e200 = ema(c, 200);
      add('ema5_13_xup', 'EMA5 cross up EMA13', 1, xUp(e5, e13)); add('ema5_13_xdn', 'EMA5 cross down EMA13', -1, xDn(e5, e13));
      add('ema9_21_xup', 'EMA9 cross up EMA21', 1, xUp(e9, e21)); add('ema9_21_xdn', 'EMA9 cross down EMA21', -1, xDn(e9, e21));
      add('ema9_21_up', 'EMA9 > EMA21', 1, i => e9[i] > e21[i]); add('ema9_21_dn', 'EMA9 < EMA21', -1, i => e9[i] < e21[i]);
      add('ema20_50_up', 'EMA20 > EMA50', 1, i => e20[i] > e50[i]); add('ema20_50_dn', 'EMA20 < EMA50', -1, i => e20[i] < e50[i]);
      add('c_ema200_up', 'Close > EMA200', 1, i => c[i] > e200[i]); add('c_ema200_dn', 'Close < EMA200', -1, i => c[i] < e200[i]);
      add('c_ema20_xup', 'Close cross up EMA20', 1, xUp(c, e20)); add('c_ema20_xdn', 'Close cross down EMA20', -1, xDn(c, e20));
      add('c_ema50_up', 'Close > EMA50', 1, i => c[i] > e50[i]); add('c_ema50_dn', 'Close < EMA50', -1, i => c[i] < e50[i]); }
    { const b = boll(c, 20, 2), bwLow = sma(b.bw, 100);
      add('bb_below', 'Close below lower BB', 1, i => c[i] < b.lo[i]); add('bb_above', 'Close above upper BB', -1, i => c[i] > b.up[i]);
      add('bb_tlo', 'Low touched lower BB', 1, i => l[i] <= b.lo[i]); add('bb_tup', 'High touched upper BB', -1, i => h[i] >= b.up[i]);
      add('bb_backin_lo', 'Back inside BB from below', 1, i => c[i - 1] < b.lo[i - 1] && c[i] >= b.lo[i]);
      add('bb_backin_up', 'Back inside BB from above', -1, i => c[i - 1] > b.up[i - 1] && c[i] <= b.up[i]);
      add('bb_squeeze', 'BB squeeze (narrow bands)', 0, i => b.bw[i] < 0.7 * bwLow[i]);
      add('bb_mid_up', 'Close > BB middle', 1, i => c[i] > b.m[i]); add('bb_mid_dn', 'Close < BB middle', -1, i => c[i] < b.m[i]); }
    { const m = ema(c, 20), a = atr(h, l, c, 10);
      add('kc_below', 'Close below Keltner', 1, i => c[i] < m[i] - 2 * a[i]); add('kc_above', 'Close above Keltner', -1, i => c[i] > m[i] + 2 * a[i]); }
    { const dh = nanArr(n), dl = nanArr(n);
      for (let i = 20; i < n; i++) { let H = -Infinity, L = Infinity; for (let j = i - 20; j < i; j++) { H = Math.max(H, h[j]); L = Math.min(L, l[j]); } dh[i] = H; dl[i] = L; }
      add('dc_up', 'Donchian 20 breakout up', 1, i => c[i] > dh[i]); add('dc_dn', 'Donchian 20 breakout down', -1, i => c[i] < dl[i]);
      add('dc_fakeup', 'Fake breakout up (wick above 20-high, close back in)', -1, i => h[i] > dh[i] && c[i] < dh[i]);
      add('dc_fakedn', 'Fake breakout down (wick below 20-low, close back in)', 1, i => l[i] < dl[i] && c[i] > dl[i]); }
    { const d = adx(h, l, c, 14);
      add('adx_strong', 'ADX > 25 (strong trend)', 0, i => d.adx[i] > 25); add('adx_weak', 'ADX < 20 (no trend)', 0, i => d.adx[i] < 20);
      add('dmi_xup', '+DI cross up -DI', 1, xUp(d.pdi, d.mdi)); add('dmi_xdn', '-DI cross up +DI', -1, xDn(d.pdi, d.mdi));
      add('dmi_up', '+DI > -DI', 1, i => d.pdi[i] > d.mdi[i]); add('dmi_dn', '-DI > +DI', -1, i => d.pdi[i] < d.mdi[i]); }
    { const s = psar(h, l);
      add('psar_fup', 'Parabolic SAR flip up', 1, i => s.dir[i] === 1 && s.dir[i - 1] === -1); add('psar_fdn', 'Parabolic SAR flip down', -1, i => s.dir[i] === -1 && s.dir[i - 1] === 1);
      add('psar_up', 'Parabolic SAR below price', 1, i => s.dir[i] === 1); add('psar_dn', 'Parabolic SAR above price', -1, i => s.dir[i] === -1); }
    { const d = supertrend(h, l, c, 10, 3);
      add('st_fup', 'Supertrend flip up', 1, i => d[i] === 1 && d[i - 1] === -1); add('st_fdn', 'Supertrend flip down', -1, i => d[i] === -1 && d[i - 1] === 1);
      add('st_up', 'Supertrend up', 1, i => d[i] === 1); add('st_dn', 'Supertrend down', -1, i => d[i] === -1); }
    { const k = ichimoku(h, l, c);
      add('ichi_above', 'Price above Ichimoku cloud', 1, i => c[i] > k.top[i]); add('ichi_below', 'Price below Ichimoku cloud', -1, i => c[i] < k.bot[i]);
      add('ichi_in', 'Price inside Ichimoku cloud', 0, i => c[i] <= k.top[i] && c[i] >= k.bot[i]);
      add('ichi_tkup', 'Ichimoku Tenkan cross up Kijun', 1, xUp(k.ten, k.kij)); add('ichi_tkdn', 'Ichimoku Tenkan cross down Kijun', -1, xDn(k.ten, k.kij)); }
    { const a = aroon(h, l, 25);
      add('aroon_up', 'Aroon up strong', 1, i => a.up[i] > 70 && a.dn[i] < 30); add('aroon_dn', 'Aroon down strong', -1, i => a.dn[i] > 70 && a.up[i] < 30);
      add('aroon_xup', 'Aroon cross up', 1, xUp(a.up, a.dn)); add('aroon_xdn', 'Aroon cross down', -1, xDn(a.up, a.dn)); }
    { const a = ao(h, l);
      add('ao_x0u', 'Awesome Osc cross up 0', 1, xUpL(a, 0)); add('ao_x0d', 'Awesome Osc cross down 0', -1, xDnL(a, 0));
      add('ao_pos', 'Awesome Osc > 0', 1, i => a[i] > 0); add('ao_neg', 'Awesome Osc < 0', -1, i => a[i] < 0);
      add('ao_up', 'Awesome Osc rising', 1, i => a[i] > a[i - 1]); add('ao_dn', 'Awesome Osc falling', -1, i => a[i] < a[i - 1]); }
    { const r = roc(c, 10); add('roc_pos', 'ROC(10) > 0', 1, i => r[i] > 0); add('roc_neg', 'ROC(10) < 0', -1, i => r[i] < 0); }
    { const t = trix(c); add('trix_xup', 'TRIX cross up signal', 1, xUp(t.t, t.sig)); add('trix_xdn', 'TRIX cross down signal', -1, xDn(t.t, t.sig)); }
    { const u = uo(h, l, c); add('uo_os', 'Ultimate Osc < 30', 1, i => u[i] < 30); add('uo_ob', 'Ultimate Osc > 70', -1, i => u[i] > 70); }
    { const m = cmo(c, 14); add('cmo_os', 'CMO < -50', 1, i => m[i] < -50); add('cmo_ob', 'CMO > 50', -1, i => m[i] > 50); }
    { const v = vortex(h, l, c, 14); add('vi_xup', 'Vortex VI+ cross up VI-', 1, xUp(v.p, v.m)); add('vi_xdn', 'Vortex VI- cross up VI+', -1, xDn(v.p, v.m)); }
    { const k = heikin(o, h, l, c), g = i => k.c[i] > k.o[i];
      add('ha_green', 'Heikin Ashi green', 1, i => g(i)); add('ha_red', 'Heikin Ashi red', -1, i => !g(i));
      add('ha_fgreen', 'Heikin Ashi turned green', 1, i => g(i) && !g(i - 1)); add('ha_fred', 'Heikin Ashi turned red', -1, i => !g(i) && g(i - 1));
      add('ha_sgreen', 'Heikin Ashi strong green (no lower wick)', 1, i => g(i) && k.l[i] >= Math.min(k.o[i], k.c[i]));
      add('ha_sred', 'Heikin Ashi strong red (no upper wick)', -1, i => !g(i) && k.h[i] <= Math.max(k.o[i], k.c[i])); }
    { const a = atr(h, l, c, 14);
      add('atr_up', 'ATR rising (volatility up)', 0, i => a[i] > a[i - 5]); add('atr_dn', 'ATR falling (volatility down)', 0, i => a[i] < a[i - 5]); }
    // fractals: only after the 2 candles to the right have CLOSED (signal at i is about candle i-2) -> non-repaint
    add('frac_bull', 'Bullish fractal confirmed', 1, i => i >= 4 && l[i - 2] < l[i - 4] && l[i - 2] < l[i - 3] && l[i - 2] < l[i - 1] && l[i - 2] < l[i]);
    add('frac_bear', 'Bearish fractal confirmed', -1, i => i >= 4 && h[i - 2] > h[i - 4] && h[i - 2] > h[i - 3] && h[i - 2] > h[i - 1] && h[i - 2] > h[i]);
    // candle colour context
    add('c_green', 'Candle green', 1, i => c[i] > o[i]); add('c_red', 'Candle red', -1, i => c[i] < o[i]);
    add('c_3green', '3 green candles in a row', 1, i => c[i] > o[i] && c[i - 1] > o[i - 1] && c[i - 2] > o[i - 2]);
    add('c_3red', '3 red candles in a row', -1, i => c[i] < o[i] && c[i - 1] < o[i - 1] && c[i - 2] < o[i - 2]);
    return out;
  }

  const api = { sma, ema, rma, rsi, stoch, stochRsi, cci, willr, macd, boll, atr, adx, psar, supertrend, ichimoku, aroon, ao, roc, trix, uo, cmo, vortex, heikin, computeConditions };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Indicators = api;
})(typeof self !== 'undefined' ? self : this);
