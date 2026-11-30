// Generic message parsing + platform adapters.
// Platforms change their internals often, so parsing is heuristic: we search any JSON
// in websocket traffic for things that look like ticks or candles.
(function (root) {
  'use strict';

  function toJSON(text) {
    // socket.io frames look like: 42["event",{...}] or \u0004[...]; strip prefix up to first [ or {
    const i = text.search(/[[{]/);
    if (i < 0) return null;
    try { return JSON.parse(text.slice(i)); } catch (e) { return null; }
  }

  function sec(t) { return t > 1e12 ? t / 1000 : t; } // ms -> s

  function validOHLC(o, h, l, c) {
    return [o, h, l, c].every(Number.isFinite) && h >= Math.max(o, c) - 1e-12 && l <= Math.min(o, c) + 1e-12 && h > 0;
  }

  // candle from object {time|from|t, open, close, high|max, low|min}
  function objCandle(x) {
    if (!x || typeof x !== 'object' || Array.isArray(x)) return null;
    const t = x.from ?? x.time ?? x.t ?? x.timestamp;
    const o = +x.open, c = +x.close, h = +(x.high ?? x.max), l = +(x.low ?? x.min);
    if (t == null || !validOHLC(o, h, l, c)) return null;
    return { t: Math.floor(sec(+t)), o, h, l, c };
  }

  // candle from array [t, o, c, h, l] (Quotex style) or [t, o, h, l, c]
  function arrCandle(x) {
    if (!Array.isArray(x) || x.length < 5) return null;
    const v = x.slice(0, 5).map(Number);
    if (!v.every(Number.isFinite) || v[0] < 1e9) return null;
    const [t, a, b, c, d] = v;
    if (validOHLC(a, c, d, b)) return { t: Math.floor(sec(t)), o: a, h: c, l: d, c: b };
    if (validOHLC(a, b, c, d)) return { t: Math.floor(sec(t)), o: a, h: b, l: c, c: d };
    return null;
  }

  // tick [asset, time, price, ...]
  function arrTick(x) {
    if (!Array.isArray(x) || x.length < 3 || typeof x[0] !== 'string') return null;
    const t = +x[1], p = +x[2];
    if (!(t > 1e9) || !(p > 0)) return null;
    return { asset: x[0], t: sec(t), p };
  }

  function inferTf(list) {
    if (list.length < 3) return 0;
    const d = [];
    for (let i = 1; i < list.length; i++) d.push(list[i].t - list[i - 1].t);
    d.sort((a, b) => a - b);
    return d[Math.floor(d.length / 2)];
  }

  /** Walk any JSON and collect candle arrays + ticks. */
  function genericExtract(json, hint) {
    const out = { ticks: [], series: [], histTicks: [] };
    const seen = new Set();
    (function walk(node, asset, depth) {
      if (!node || typeof node !== 'object' || depth > 8 || seen.has(node)) return;
      seen.add(node);
      if (!Array.isArray(node)) {
        const a = node.asset ?? node.symbol ?? node.active_id ?? node.activeId ?? asset;
        for (const k in node) walk(node[k], a, depth + 1);
        return;
      }
      const tick = arrTick(node);
      if (tick) { out.ticks.push(tick); return; }
      // tick history: [[time, price], ...] (Quotex sends history as ticks)
      if (node.length >= 5 && node.every(x => Array.isArray(x) && x.length >= 2 && x.length <= 3 && +x[0] > 1e9 && +x[1] > 0 && typeof x[0] !== 'string')) {
        out.histTicks.push({ asset: asset != null ? String(asset) : hint || null, list: node.map(x => ({ t: sec(+x[0]), p: +x[1] })) });
        return;
      }
      // array of candles?
      if (node.length >= 3) {
        const cs = [];
        for (const x of node) { const c = objCandle(x) || arrCandle(x); if (c) cs.push(c); }
        if (cs.length >= Math.max(3, node.length * 0.8)) {
          cs.sort((a, b) => a.t - b.t);
          out.series.push({ asset: asset != null ? String(asset) : hint || null, tf: inferTf(cs), list: cs });
          return;
        }
      }
      for (const x of node) walk(x, asset, depth + 1);
    })(json, null, 0);
    return out;
  }

  function norm(s) { return String(s || '').toLowerCase().replace(/[^a-z0-9]/g, ''); }

  function textOf(sel) { const el = document.querySelector(sel); return el ? el.textContent.trim() : ''; }

  function findButton(words) {
    const btns = Array.from(document.querySelectorAll('button, [role=button], a, div'));
    for (const w of words) {
      const re = new RegExp('^\\s*' + w + '\\b', 'i');
      const b = btns.find(el => el.offsetParent !== null && el.children.length <= 3 && re.test(el.textContent || '') &&
        (el.textContent || '').trim().length < 30 && !el.closest('#binary-bot-panel'));
      if (b) return b;
    }
    return null;
  }

  // Simulate dragging the chart to the right so the platform loads older history.
  function dragChart(canvasSel) {
    const cv = Array.from(document.querySelectorAll(canvasSel || 'canvas'))
      .sort((a, b) => b.width * b.height - a.width * a.height)[0];
    if (!cv) return false;
    const r = cv.getBoundingClientRect();
    const y = r.top + r.height / 2;
    const x0 = r.left + r.width * 0.3, x1 = r.left + r.width * 0.9;
    const opt = (x, extra) => Object.assign({ bubbles: true, cancelable: true, clientX: x, clientY: y, view: window, pointerId: 1, isPrimary: true, button: 0 }, extra);
    cv.dispatchEvent(new PointerEvent('pointerdown', opt(x0, { buttons: 1 })));
    cv.dispatchEvent(new MouseEvent('mousedown', opt(x0, { buttons: 1 })));
    for (let k = 1; k <= 10; k++) {
      const x = x0 + (x1 - x0) * k / 10;
      cv.dispatchEvent(new PointerEvent('pointermove', opt(x, { buttons: 1 })));
      cv.dispatchEvent(new MouseEvent('mousemove', opt(x, { buttons: 1 })));
    }
    cv.dispatchEvent(new PointerEvent('pointerup', opt(x1)));
    cv.dispatchEvent(new MouseEvent('mouseup', opt(x1)));
    cv.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, clientX: x0, clientY: y, deltaY: 300 })); // zoom out
    return true;
  }

  // payout from the trade panel: "Investment 1 $ ... Payout 1.82 $" -> 0.82; else % shown next to the open pair;
  // else a safe 80% (never the biggest % on the page: other assets/bonus banners show bigger numbers)
  function readPayoutFromPage(pairText) {
    const txt = (document.body.innerText || '').slice(0, 30000);
    const inv = txt.match(/Investment[^\d]{0,40}([\d.,]+)\s*\$/i), pay = txt.match(/Payout[^\d]{0,40}([\d.,]+)\s*\$/i);
    if (inv && pay) {
      const I = parseFloat(inv[1].replace(',', '.')), P = parseFloat(pay[1].replace(',', '.'));
      if (I > 0 && P > I && P / I - 1 <= 1) return P / I - 1;
    }
    if (pairText) {
      const esc = pairText.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const m = txt.match(new RegExp(esc + '[^%\\n]{0,20}?(\\d{2,3})\\s?%'));
      if (m && +m[1] >= 30 && +m[1] <= 100) return +m[1] / 100;
    }
    return 0.8;
  }

  const adapters = {
    quotex: {
      name: 'Quotex',
      match: h => /quotex|qxbroker|market-qx/.test(h),
      parse(text) { const j = toJSON(text); return j ? genericExtract(j) : null; },
      currentPair() {
        // selected tab in the asset bar, e.g. "NZD/CAD (OTC)"
        const t = textOf('.tab.selected .tab__label, .asset-select__button, [class*="tab"][class*="active"] [class*="label"]');
        return t;
      },
      payout() { return readPayoutFromPage(this.currentPair()); },
      isDemo() { return /demo account/i.test(document.body.innerText.slice(0, 5000)) || /demo-trade/.test(location.pathname); },
      buyButton: () => findButton(['Buy', 'Up']),
      sellButton: () => findButton(['Sell', 'Down']),
      dragChart
    },
    iqoption: {
      name: 'IQ Option',
      match: h => /iqoption|iq-option/.test(h),
      parse(text) {
        const j = toJSON(text);
        if (!j) return null;
        // IQ Option sends {name:'candle-generated', msg:{active_id,size,from,open,close,min,max}}
        if (j.name === 'candle-generated' && j.msg) {
          const c = objCandle(j.msg);
          return c ? { ticks: [], series: [{ asset: String(j.msg.active_id), tf: +j.msg.size, list: [c], live: true }] } : null;
        }
        return genericExtract(j.msg ?? j, j.msg && j.msg.active_id != null ? String(j.msg.active_id) : null);
      },
      currentPair() { return textOf('[class*="active"][class*="tab"] [class*="name"], [data-test-id="asset-name"]'); },
      payout() { return readPayoutFromPage(this.currentPair()); },
      isDemo() { return /practice|demo/i.test(document.body.innerText.slice(0, 5000)); },
      buyButton: () => findButton(['Higher', 'Call', 'Up', 'Buy']),
      sellButton: () => findButton(['Lower', 'Put', 'Down', 'Sell']),
      dragChart
    },
    generic: {
      name: 'Generic',
      match: () => true,
      parse(text) { const j = toJSON(text); return j ? genericExtract(j) : null; },
      currentPair: () => '',
      payout: () => readPayoutFromPage(''),
      isDemo() { return /demo|practice/i.test(document.body.innerText.slice(0, 5000)); },
      buyButton: () => findButton(['Buy', 'Up', 'Higher', 'Call']),
      sellButton: () => findButton(['Sell', 'Down', 'Lower', 'Put']),
      dragChart
    }
  };

  function pickAdapter(host) {
    for (const k of ['quotex', 'iqoption']) if (adapters[k].match(host)) return Object.assign({ id: k }, adapters[k]);
    return Object.assign({ id: 'generic' }, adapters.generic);
  }

  const api = { toJSON, genericExtract, inferTf, norm, pickAdapter, adapters, objCandle, arrCandle };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.BinaryParsers = api;
})(typeof self !== 'undefined' ? self : this);
