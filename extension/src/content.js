// Indicator Bot content script: collects candles, learns indicator combinations per timeframe,
// shows non-repaint signals (TF + expiry), tracks live results, optional demo auto-trade.
(function () {
  'use strict';
  if (window.top !== window) return;
  const I = window.Indicators, L = window.Learner, P = window.BinaryParsers;
  const AD = P.pickAdapter(location.hostname);
  const PLATFORM = AD.id;
  const TFS = [5, 10, 15, 30, 60, 120, 180, 300, 600, 900, 1800, 3600, 14400];
  const MAX_CANDLES = 20000;
  const storage = chrome.storage.local;

  // ---------- state ----------
  const store = {};          // asset -> tf -> candles (last one may still be forming)
  const lastTick = {}, lastHistTf = {};
  const models = {};         // key -> { baseTf, byTf: { tf: model } }
  const lastEval = {};       // `${asset}|${tf}` -> time of last evaluated closed candle
  const pending = [];
  const live = {};           // tf -> {w,l}
  let history = [];
  let settings = { enabled: true, panel: true, pair: 'auto', minWin: 70, voice: true, autoTrade: false, payoutPct: '' };
  let learning = false;
  const keyOf = (asset, tf) => `${PLATFORM}|${asset}|${tf}`;

  storage.get(['ib_settings', 'ib_history'], r => { if (r.ib_settings) settings = Object.assign(settings, r.ib_settings); history = r.ib_history || []; render(); });
  chrome.storage.onChanged.addListener(ch => { if (ch.ib_settings) { settings = Object.assign(settings, ch.ib_settings.newValue); render(); } });

  // ---------- data in (WebSocket messages forwarded by inject.js) ----------
  window.addEventListener('message', ev => {
    const d = ev.data;
    if (ev.source !== window || !d || d.__binaryBot !== 'ws') return;
    if (d.dir === 'out') { if (!/auth|token|session|password/i.test(d.text)) debugCapture('OUT ' + d.text, null); return; }
    const res = AD.parse(d.text) || { ticks: [], series: [], histTicks: [] };
    debugCapture(d.text, res);
    for (const t of res.ticks) onTick(t.asset, t.t, t.p);
    for (const h of res.histTicks || []) if (h.asset) onHistTicks(h.asset, h.list);
    for (const s of res.series) if (s.asset && s.tf > 0) onSeries(s.asset, s.tf, s.list, s.live);
  });

  function series(asset, tf) { store[asset] = store[asset] || {}; return store[asset][tf] = store[asset][tf] || []; }
  function merge(a, b) { const m = new Map(); for (const c of a) m.set(c.t, c); for (const c of b) m.set(c.t, c); return Array.from(m.values()).sort((x, y) => x.t - y.t); }

  function onSeries(asset, tf, list, isLive) {
    const cur = series(asset, tf), prevLast = cur.length ? cur[cur.length - 1].t : null;
    store[asset][tf] = merge(cur, list).slice(-MAX_CANDLES);
    if (isLive) { lastTick[asset] = Date.now(); if (prevLast != null && list[list.length - 1].t > prevLast) setTimeout(() => onClosed(asset, tf), 0); }
    else { lastHistTf[asset] = tf; saveSoon(asset, tf); }
  }
  function onHistTicks(asset, ticks) {
    ticks.sort((a, b) => a.t - b.t);
    for (const tf of TFS) {
      const m = new Map();
      for (const k of ticks) { const bt = Math.floor(k.t / tf) * tf, c = m.get(bt); if (!c) m.set(bt, { t: bt, o: k.p, h: k.p, l: k.p, c: k.p }); else { c.h = Math.max(c.h, k.p); c.l = Math.min(c.l, k.p); c.c = k.p; } }
      store[asset][tf] = merge(Array.from(m.values()), series(asset, tf)).slice(-MAX_CANDLES);
    }
  }
  function onTick(asset, t, p) {
    lastTick[asset] = Date.now();
    for (const tf of TFS) {
      const arr = series(asset, tf), bt = Math.floor(t / tf) * tf, last = arr[arr.length - 1];
      if (last && last.t === bt) { last.h = Math.max(last.h, p); last.l = Math.min(last.l, p); last.c = p; }
      else if (!last || bt > last.t) {
        arr.push({ t: bt, o: last ? last.c : p, h: p, l: p, c: p });
        if (arr.length > MAX_CANDLES) arr.shift();
        if (last) onClosed(asset, tf); // previous candle just closed
      }
    }
  }

  // ---------- persistence ----------
  const timers = {};
  function saveSoon(asset, tf) { clearTimeout(timers[asset + tf]); timers[asset + tf] = setTimeout(() => storage.set({ ['ic:' + keyOf(asset, tf)]: store[asset][tf] }), 3000); }
  function loadCandles(asset, tf) {
    return new Promise(res => storage.get(['ic:' + keyOf(asset, tf)], r => { const s = r['ic:' + keyOf(asset, tf)]; if (s) store[asset][tf] = merge(s, series(asset, tf)); res(store[asset][tf]); }));
  }
  function loadModel(asset, baseTf) {
    const k = keyOf(asset, baseTf);
    if (models[k] !== undefined) return Promise.resolve(models[k]);
    return new Promise(res => storage.get(['im:' + k], r => { models[k] = r['im:' + k] || null; res(models[k]); }));
  }

  // ---------- current pair / base timeframe ----------
  const assets = () => Object.keys(store);
  function currentAsset() {
    if (settings.pair !== 'auto') return settings.pair;
    const dom = P.norm(AD.currentPair());
    if (dom) { const hit = assets().find(a => P.norm(a) === dom) || assets().find(a => dom.includes(P.norm(a)) || P.norm(a).includes(dom)); if (hit) return hit; }
    return assets().sort((a, b) => (lastTick[b] || 0) - (lastTick[a] || 0))[0] || null;
  }
  // base (history) TF per asset is remembered, so after a page reload the right model + saved candles are used
  let baseMap = {};
  storage.get(['ib_base'], r => { baseMap = r.ib_base || {}; });
  const baseTfOf = asset => lastHistTf[asset] || baseMap[asset] || 60;
  const loaded = {};
  async function ensureHistory(asset) { // load saved candles once per asset/TF (needed after reload)
    const tf = baseTfOf(asset), k = asset + '|' + tf;
    if (loaded[k]) return; loaded[k] = true;
    await loadCandles(asset, tf);
  }
  const closedBase = asset => series(asset, baseTfOf(asset)).slice(0, -1); // last candle may still be forming
  function readPayout() { const m = parseFloat(settings.payoutPct); return m >= 10 && m <= 100 ? m / 100 : (AD.payout ? AD.payout() : 0.8); }

  // ---------- learning ----------
  async function learnHistory(skipScroll) {
    if (learning) return;
    const asset = currentAsset();
    if (!asset) return status('Chart data abhi nahi mila. Chart kholein aur thora wait karein.');
    const baseTf = baseTfOf(asset);
    learning = true; render();
    try {
      await loadCandles(asset, baseTf);
      if (!skipScroll) {
        // drag the chart back non-stop (Quotex jumps back to the live candle when scrolling stops)
        const oldest = () => (series(asset, baseTf)[0] || {}).t || Infinity;
        let stale = 0, before = oldest();
        for (let i = 0; i < 300 && learning && stale < 8; i++) {
          for (let w = 0; w < 20 && oldest() >= before && learning; w++) { AD.dragChart(); await sleep(250); }
          for (let w = 0; w < 3; w++) { AD.dragChart(); await sleep(250); }
          const now = oldest();
          status(`History load ho rahi hai… ${series(asset, baseTf).length} candles (${fmt(baseTf)})`);
          if (now < before) { stale = 0; before = now; } else stale++;
        }
        saveSoon(asset, baseTf);
      }
      const base = closedBase(asset);
      const byTf = await L.learnAll(base, baseTf, { minWin: settings.minWin / 100, payout: readPayout(), yield: () => sleep(0) },
        (tf, n) => status(`Seekh raha hai: ${fmt(tf)} (${n} candles)…`));
      if (!Object.keys(byTf).length) throw new Error(`kam az kam 810 candles chahiye, ${base.length} hain`);
      const k = keyOf(asset, baseTf);
      models[k] = { baseTf, byTf, at: Date.now() };
      baseMap[asset] = baseTf; storage.set({ ib_base: baseMap });
      storage.set({ ['im:' + k]: models[k] });
      const act = Object.values(byTf).reduce((s, m) => s + (m.active ? m.active.length : 0), 0);
      status(act ? `Mukammal: ${act} active combinations. Signals ab live aayenge.` : `Mukammal, lekin koi combination ${settings.minWin}% tak nahi pohncha. "Top" mein qareeb wale dekhein.`);
    } catch (e) { status('Learning fail: ' + e.message); }
    finally { learning = false; render(); }
  }

  // ---------- live: every closed candle ----------
  async function onClosed(asset, tf) {
    settle(asset);
    if (!settings.enabled || asset !== currentAsset()) return;
    const baseTf = baseTfOf(asset);
    if (tf !== baseTf) return; // everything is derived from the base (history) timeframe
    const m = await loadModel(asset, baseTf); if (!m) return;
    await ensureHistory(asset);
    const base = closedBase(asset);
    for (const ttf of Object.keys(m.byTf).map(Number)) {
      const model = m.byTf[ttf]; if (!model.active || !model.active.length) continue;
      const cs = L.aggregate(base, baseTf, ttf).slice(-8000);
      if (cs.length < 300) continue;
      const lt = cs[cs.length - 1].t, ek = asset + '|' + ttf;
      if (lastEval[ek] === lt) continue; // this timeframe has no new closed candle
      lastEval[ek] = lt;
      const sigs = L.signalsNow(model, cs, I.computeConditions(cs));
      if (sigs.length) fire(asset, ttf, sigs[0], cs[cs.length - 1], sigs.length);
    }
  }

  let lastFire = null;
  function fire(asset, tf, s, candle, count) {
    lastFire = { asset, tf, s, at: Date.now() };
    const box = $('#ib-signal'); box.textContent = s.dir; box.className = 'ib-signal ' + s.dir.toLowerCase();
    const rb = $('#ib-rev-badge');
    rb.hidden = !s.reverse;
    rb.textContent = s.reverse ? `⟲ REVERSE signal (indicators ${s.natural} keh rahe the, history mein ${s.dir} jeeta). Ulta pehle se laga hai: ${s.dir} hi karein.` : '';
    $('#ib-sub').textContent = `TF ${fmt(tf)} · Expiry ${fmt(s.expirySec)} (${s.h} candle) · ${s.m === 'A' ? 'back candle' : 'next candle confirm'} · entry ABHI`;
    $('#ib-why').textContent = `${s.names.join(' + ')}${s.reverse ? ' · REVERSE (ulta)' : ''} · choose ${pc(s.val)} · test ${pc(s.test)}${count > 1 ? ` · +${count - 1} aur combos` : ''}`;
    if (settings.voice) speak(`${s.reverse ? 'Reverse signal. ' : ''}${s.dir === 'BUY' ? 'Buy' : 'Sell'}, ${fmtSpeak(tf)} chart, expiry ${fmtSpeak(s.expirySec)}`);
    pending.push({ asset, tf, dir: s.dir, h: s.h, exp: s.expirySec, entryT: candle.t, at: candle.t + tf, rev: s.reverse });
    if (settings.autoTrade && tf === baseTfOf(asset)) autoTrade(s);
    const me = lastFire;
    setTimeout(() => { if (lastFire === me && settings.enabled) { box.textContent = 'WAIT'; box.className = 'ib-signal'; rb.hidden = true; } }, Math.max(tf * 1000, 15000));
  }

  function settle(asset) {
    const m = models[keyOf(asset, baseTfOf(asset))]; if (!m) return;
    const base = closedBase(asset);
    for (let i = pending.length - 1; i >= 0; i--) {
      const p = pending[i]; if (p.asset !== asset) continue;
      const cs = L.aggregate(base.slice(-5000), m.baseTf, p.tf);
      const ent = cs.find(c => c.t === p.entryT), done = cs.find(c => c.t === p.entryT + p.h * p.tf);
      if (!ent || !done) { if (cs.length && cs[cs.length - 1].t > p.entryT + (p.h + 5) * p.tf) pending.splice(i, 1); continue; }
      pending.splice(i, 1);
      const res = done.c === ent.c ? 'DRAW' : (done.c > ent.c) === (p.dir === 'BUY') ? 'WIN' : 'LOSS';
      const lv = live[p.tf] = live[p.tf] || { w: 0, l: 0 };
      if (res === 'WIN') lv.w++; else if (res === 'LOSS') lv.l++;
      history.unshift({ at: p.at, asset, tf: p.tf, dir: p.dir, exp: p.exp, rev: p.rev, res });
      history.length = Math.min(history.length, 30);
      storage.set({ ib_history: history });
      render();
    }
  }

  let lastTradeAt = 0;
  function autoTrade(s) {
    if (!AD.isDemo()) return status('Auto-trade sirf DEMO account par. Real account par trade skip.');
    if (Date.now() - lastTradeAt < 3000) return;
    const btn = s.dir === 'BUY' ? AD.buyButton() : AD.sellButton();
    if (!btn) return status('Buy/Sell button nahi mila.');
    lastTradeAt = Date.now(); btn.click();
    status(`Auto-trade: ${s.dir} (platform par expiry ${fmt(s.expirySec)} rakhein).`);
  }

  // ---------- debug ----------
  const dbg = [];
  function debugCapture(text, res) {
    const found = !res || res.ticks.length + res.series.length + (res.histTicks || []).length;
    if (dbg.length >= 300 && !found) return;
    dbg.push({ at: Date.now(), len: text.length, sample: text.slice(0, 3000) });
    if (dbg.length > 400) dbg.splice(0, dbg.length - 400);
  }
  function saveDebug() {
    const a = currentAsset(), tf = a ? baseTfOf(a) : 0;
    const blob = new Blob([JSON.stringify({ platform: PLATFORM, pair: AD.currentPair(), payout: readPayout(), candlesOf: [a, tf],
      candles: a ? series(a, tf).map(c => [c.t, c.o, c.h, c.l, c.c]) : [], messages: dbg })], { type: 'application/json' });
    download(URL.createObjectURL(blob), `debug_${PLATFORM}_${stamp(Date.now() / 1000)}.json`);
    status('Debug file Downloads mein save hui.');
  }

  // ---------- UI ----------
  const panel = document.createElement('div');
  panel.id = 'ib-panel';
  panel.innerHTML = `
    <div class="ib-head"><b>Indicator Bot · ${AD.name}</b><span><button id="ib-power" class="ib-power">■ Stop</button> <span id="ib-min">—</span></span></div>
    <div class="ib-body">
      <div class="ib-row"><select id="ib-pair"></select><label class="ib-mw">Min win <input id="ib-minwin" type="number" min="50" max="95">%</label></div>
      <div id="ib-signal" class="ib-signal">WAIT</div>
      <div id="ib-rev-badge" class="ib-rev" hidden></div>
      <div id="ib-sub" class="ib-sub"></div>
      <div id="ib-why" class="ib-why"></div>
      <div class="ib-box"><div class="ib-label">MODELS (har TF alag)</div><div id="ib-models">–</div></div>
      <div class="ib-box"><div class="ib-label">LIVE RESULTS</div><div id="ib-live">–</div><div id="ib-hist" class="ib-hist"></div></div>
      <div id="ib-status" class="ib-status">Chart data ka intezar…</div>
      <button id="ib-learn" class="ib-main">Learn history</button>
      <div class="ib-btns"><button id="ib-top">Top win</button><button id="ib-rev">Reverse</button><button id="ib-exp">Export</button><button id="ib-dbg">Debug</button></div>
      <div class="ib-row ib-pay"><label>Payout %</label><input id="ib-payout" type="number" min="10" max="100" placeholder="auto"><span id="ib-payauto"></span></div>
      <div class="ib-checks"><label><input type="checkbox" id="ib-voice"> Voice</label><label><input type="checkbox" id="ib-auto"> Auto-trade (demo)</label></div>
      <pre id="ib-list" hidden></pre>
    </div>`;
  const $ = s => panel.querySelector(s);

  function mount() {
    if (!document.body) return setTimeout(mount, 300);
    document.body.appendChild(panel);
    drag(panel, $('.ib-head'));
    $('#ib-min').onclick = () => panel.classList.toggle('min');
    $('#ib-power').onclick = () => save({ enabled: !settings.enabled });
    $('#ib-learn').onclick = () => learning ? (learning = false) : learnHistory(false);
    $('#ib-top').onclick = () => showList('top');
    $('#ib-rev').onclick = () => showList('rev');
    $('#ib-exp').onclick = exportCsv;
    $('#ib-dbg').onclick = saveDebug;
    $('#ib-pair').onchange = e => save({ pair: e.target.value });
    $('#ib-minwin').onchange = e => { save({ minWin: Math.min(95, Math.max(50, +e.target.value || 70)) }); if (currentAsset() && closedBase(currentAsset()).length > 810) learnHistory(true); };
    $('#ib-payout').onchange = e => save({ payoutPct: e.target.value });
    $('#ib-voice').onchange = e => save({ voice: e.target.checked });
    $('#ib-auto').onchange = e => save({ autoTrade: e.target.checked });
    setInterval(render, 2000); render();
  }
  mount();
  function save(p) { Object.assign(settings, p); storage.set({ ib_settings: settings }); render(); }

  function render() {
    if (!panel.isConnected) return;
    const a = currentAsset();
    const sel = $('#ib-pair'), opts = ['auto', ...assets()];
    if (sel.options.length !== opts.length) sel.innerHTML = opts.map(x => `<option value="${x}">${x === 'auto' ? 'auto pair' : x}</option>`).join('');
    sel.value = settings.pair;
    if (document.activeElement !== $('#ib-minwin')) $('#ib-minwin').value = settings.minWin;
    if (document.activeElement !== $('#ib-payout')) $('#ib-payout').value = settings.payoutPct || '';
    $('#ib-payauto').textContent = `break-even ${(100 / (1 + readPayout())).toFixed(1)}%`;
    $('#ib-voice').checked = settings.voice; $('#ib-auto').checked = settings.autoTrade;
    panel.style.display = settings.panel ? '' : 'none';
    panel.classList.toggle('off', !settings.enabled);
    $('#ib-power').textContent = settings.enabled ? '■ Stop' : '▶ Start';
    if (!settings.enabled) { $('#ib-signal').textContent = 'STOPPED'; $('#ib-signal').className = 'ib-signal'; }
    else if ($('#ib-signal').textContent === 'STOPPED') $('#ib-signal').textContent = 'WAIT';
    $('#ib-learn').textContent = learning ? 'Stop' : 'Learn history';
    if (a) {
      const btf = baseTfOf(a); loadModel(a, btf);
      const m = models[keyOf(a, btf)];
      const ago = lastTick[a] ? Math.round((Date.now() - lastTick[a]) / 1000) : null;
      if (m) ensureHistory(a);
      $('#ib-models').innerHTML = `${a} · history ${fmt(btf)} · ${series(a, btf).length} candles · live ${ago === null ? '<span style="color:#ff4d4d">no ticks (ye pair chart par kholein)</span>' : ago + 's pehle'}<br>` + (m ? Object.values(m.byTf).map(x => x.error ? `${fmt(x.tf)}: ${x.error}` :
        `<b>${fmt(x.tf)}</b>: ${x.active.length} active · test ${x.report.portfolio.t ? pc(x.report.portfolio) : '–'} · ~${x.report.portfolio.perDay.toFixed(1)}/din`).join('<br>') : 'abhi seekha nahi');
    }
    const lv = Object.entries(live).map(([tf, v]) => `${fmt(+tf)}: ${v.w}W/${v.l}L`).join(' · ');
    $('#ib-live').textContent = lv || 'Abhi koi signal close nahi hua';
    $('#ib-hist').innerHTML = history.map(x => `<div class="${x.res.toLowerCase()}">${x.res === 'WIN' ? '✅' : x.res === 'LOSS' ? '❌' : '➖'} ${new Date(x.at * 1000).toTimeString().slice(0, 5)} ${x.asset} TF ${fmt(x.tf)} <b>${x.dir}</b> exp ${fmt(x.exp)}${x.rev ? ' <span class="ib-revtag">REVERSE</span>' : ''}</div>`).join('');
  }

  function showList(kind) {
    const pre = $('#ib-list'); pre.hidden = !pre.hidden && pre.dataset.kind === kind; pre.dataset.kind = kind;
    const a = currentAsset(), m = a && models[keyOf(a, baseTfOf(a))];
    if (!m) { pre.textContent = 'Pehle "Learn history" karein.'; return; }
    const lines = [];
    for (const x of Object.values(m.byTf)) {
      if (x.error) continue;
      const list = kind === 'top' ? x.top.slice(0, 8) : x.reverseTop.slice(0, 8);
      lines.push(`=== TF ${fmt(x.tf)} · ${kind === 'top' ? 'sab se zyada jeetne wale' : 'REVERSE (indicator ka ulta karne par jeetne wale)'} ===`);
      for (const r of list) {
        const on = x.active.some(z => z.ids.join() === r.ids.join() && z.m === r.m) ? '✅' : '  ';
        lines.push(`${on} ${r.dir} exp ${fmt(r.expirySec)} · ${r.m === 'A' ? 'back' : 'next-confirm'}${r.reverse ? ' · REV (normal ' + r.natural + ')' : ''}\n   ${r.names.join(' + ')}\n   learn ${pc(r.train)} · choose ${pc(r.val)} · test ${pc(r.test)}`);
      }
      if (!list.length) lines.push('  (kuch nahi)');
    }
    pre.textContent = '✅ = active (live signal dega)\n' + lines.join('\n');
  }

  function exportCsv() {
    const a = currentAsset(), m = a && models[keyOf(a, baseTfOf(a))];
    if (!m) return status('Pehle "Learn history" karein.');
    const q = v => '"' + String(v).replace(/"/g, '""') + '"';
    const rows = [['pair', 'tf', 'active', 'direction', 'reverse', 'natural', 'method', 'expiry', 'indicators', 'learn_win', 'learn_n', 'choose_win', 'choose_n', 'test_win', 'test_n']];
    for (const x of Object.values(m.byTf)) {
      if (x.error) continue;
      const seen = new Set();
      for (const r of [...x.active, ...x.top, ...x.reverseTop]) {
        const k = r.ids.join() + r.m + r.dir + r.h; if (seen.has(k)) continue; seen.add(k);
        const act = x.active.some(z => z.ids.join() === r.ids.join() && z.m === r.m);
        rows.push([a, fmt(x.tf), act ? 'YES' : 'NO', r.dir, r.reverse ? 'YES' : 'NO', r.natural, r.m === 'A' ? 'back candle' : 'next candle confirm', fmt(r.expirySec), r.names.join(' + '),
          pct(r.train), r.train.t, pct(r.val), r.val.t, pct(r.test), r.test.t]);
      }
    }
    download(URL.createObjectURL(new Blob(['﻿' + rows.map(r => r.map(q).join(',')).join('\r\n')], { type: 'text/csv' })), `indicators_${a}_${stamp(Date.now() / 1000)}.csv`);
    status(`${rows.length - 1} combinations CSV mein save (Downloads).`);
  }

  // ---------- helpers ----------
  function status(t) { $('#ib-status').textContent = t; }
  function fmt(s) { return s < 60 ? s + 's' : s < 3600 ? (s % 60 ? (s / 60).toFixed(1) : s / 60) + 'm' : (s / 3600) + 'h'; }
  function fmtSpeak(s) { return s < 60 ? s + ' seconds' : s < 3600 ? s / 60 + ' minutes' : s / 3600 + ' hours'; }
  const pct = x => x && x.t ? (x.w / x.t * 100).toFixed(1) + '%' : '';
  const pc = x => x && x.t ? `${(x.w / x.t * 100).toFixed(0)}% (${x.w}/${x.t})` : '–';
  function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
  function speak(t) { try { speechSynthesis.cancel(); speechSynthesis.speak(new SpeechSynthesisUtterance(t)); } catch (e) { /* ignore */ } }
  function download(url, name) { const x = document.createElement('a'); x.href = url; x.download = name; document.body.appendChild(x); x.click(); x.remove(); }
  function stamp(t) { const d = new Date(t * 1000), p = x => String(x).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}`; }
  function drag(el, handle) {
    let sx, sy, ox, oy;
    handle.addEventListener('mousedown', e => {
      sx = e.clientX; sy = e.clientY; const r = el.getBoundingClientRect(); ox = r.left; oy = r.top;
      const mv = ev => { el.style.left = ox + ev.clientX - sx + 'px'; el.style.top = oy + ev.clientY - sy + 'px'; };
      const up = () => { removeEventListener('mousemove', mv); removeEventListener('mouseup', up); };
      addEventListener('mousemove', mv); addEventListener('mouseup', up);
    });
  }
})();
