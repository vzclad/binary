// Content script: collects candles, runs learning, shows the panel, signals, auto-trade.
(function () {
  'use strict';
  if (window.top !== window) return;
  const E = window.BinaryEngine, P = window.BinaryParsers;
  const AD = P.pickAdapter(location.hostname);
  const PLATFORM = AD.id;
  const TFS = [5, 10, 15, 30, 60, 120, 300, 600, 900];
  const MAX_CANDLES = 20000;

  // ---------- state ----------
  const store = {};        // asset -> tf -> [candles]
  const lastTick = {};     // asset -> time of last tick
  const lastHistTf = {};   // asset -> tf of last received history
  const models = {};       // `${asset}|${tf}` -> model
  const pending = [];      // signals waiting for result
  const live = { w: 0, l: 0 };
  let history = []; // last 20 settled signals
  let settings = { ml: true, mlUrl: 'http://127.0.0.1:8799', enabled: true, panel: true, pair: 'auto', tf: 'auto', voice: true, autoTrade: false, amountNote: '', minWr: 0.6 };
  let learning = false;

  const keyOf = (asset, tf) => `${PLATFORM}|${asset}|${tf}`;
  const storage = chrome.storage.local;

  storage.get(['settings', 'history'], r => { if (r.settings) settings = Object.assign(settings, r.settings, { mlUrl: 'http://127.0.0.1:8799' }); history = r.history || []; render(); });

  // ---------- data in ----------
  window.addEventListener('message', ev => {
    const d = ev.data;
    if (ev.source !== window || !d || d.__binaryBot !== 'ws') return;
    if (d.dir === 'out') { // requests the platform sends (history/load etc.), only for Debug file; skip auth messages
      if (!/auth|token|session|password/i.test(d.text)) debugCapture('OUT ' + d.text, { ticks: [], series: [], histTicks: [] }, true);
      return;
    }
    const res = AD.parse(d.text) || { ticks: [], series: [], histTicks: [] };
    debugCapture(d.text, res);
    for (const t of res.ticks) onTick(t.asset, t.t, t.p);
    for (const h of res.histTicks || []) if (h.asset) onHistTicks(h.asset, h.list);
    for (const s of res.series) if (s.asset && s.tf > 0) onSeries(s.asset, s.tf, s.list, s.live);
  });

  function series(asset, tf) {
    store[asset] = store[asset] || {};
    return store[asset][tf] = store[asset][tf] || [];
  }

  function onSeries(asset, tf, list, isLive) {
    const cur = series(asset, tf);
    const prevLast = cur.length ? cur[cur.length - 1].t : null;
    if (isLive && prevLast != null && list[list.length - 1].t > prevLast) setTimeout(() => onCandleClosed(asset, tf), 0);
    const merged = E.mergeCandles(cur, list);
    store[asset][tf] = merged.slice(-MAX_CANDLES);
    if (!isLive) lastHistTf[asset] = tf;
    else lastTick[asset] = Date.now();
    if (!isLive) { lastNewHistory = Date.now(); saveSoon(asset, tf); }
  }

  // history sent as ticks -> candles for every timeframe
  function onHistTicks(asset, ticks) {
    ticks.sort((a, b) => a.t - b.t);
    for (const tf of TFS) {
      const m = new Map();
      for (const k of ticks) {
        const bt = Math.floor(k.t / tf) * tf, c = m.get(bt);
        if (!c) m.set(bt, { t: bt, o: k.p, h: k.p, l: k.p, c: k.p });
        else { c.h = Math.max(c.h, k.p); c.l = Math.min(c.l, k.p); c.c = k.p; }
      }
      const list = Array.from(m.values());
      const cur = series(asset, tf);
      // keep the live (last) candle from ticks; history fills the past
      store[asset][tf] = E.mergeCandles(list, cur).slice(-MAX_CANDLES);
      saveSoon(asset, tf);
    }
    lastNewHistory = Date.now();
  }

  // ---------- debug capture (to fix parsers for real platforms) ----------
  const dbg = [];
  function debugCapture(text, res, keep) {
    const found = keep || res.ticks.length + res.series.length + (res.histTicks || []).length;
    if (dbg.length >= 300 && !found) return;
    dbg.push({ at: Date.now(), len: text.length, sample: text.slice(0, 3000),
      parsed: { ticks: res.ticks.length, series: res.series.map(x => [x.asset, x.tf, x.list.length]), histTicks: (res.histTicks || []).map(x => [x.asset, x.list.length]) } });
    if (dbg.length > 400) dbg.splice(0, dbg.length - 400);
  }
  function saveDebug() {
    const ca = currentAsset(), ctf = ca ? currentTf(ca) : 0;
    const candles = ca ? series(ca, ctf).map(c => [c.t, c.o, c.h, c.l, c.c]) : [];
    const blob = new Blob([JSON.stringify({ platform: PLATFORM, url: location.pathname, pair: AD.currentPair(), payout: readPayout(), candlesOf: [ca, ctf], candles, assets: assets().map(a => [a, Object.keys(store[a]).map(tf => tf + ':' + store[a][tf].length).join(' ')]), messages: dbg }, null, 1)], { type: 'application/json' });
    download(URL.createObjectURL(blob), `debug_${PLATFORM}_${stamp(Date.now() / 1000)}.json`);
    status('Debug file Downloads mein save hui. Ye file bhejein.');
  }

  // build candles of every timeframe from ticks
  const closedAt = {};
  function onTick(asset, t, p) {
    lastTick[asset] = Date.now();
    for (const tf of TFS) {
      const arr = series(asset, tf);
      const bt = Math.floor(t / tf) * tf;
      const last = arr[arr.length - 1];
      if (last && last.t === bt) { last.h = Math.max(last.h, p); last.l = Math.min(last.l, p); last.c = p; }
      else if (!last || bt > last.t) {
        arr.push({ t: bt, o: last ? last.c : p, h: p, l: p, c: p });
        if (arr.length > MAX_CANDLES) arr.shift();
        if (last) onCandleClosed(asset, tf);
      }
    }
  }

  // ---------- persistence ----------
  const saveTimers = {};
  function saveSoon(asset, tf) {
    clearTimeout(saveTimers[asset + tf]);
    saveTimers[asset + tf] = setTimeout(() => storage.set({ ['c:' + keyOf(asset, tf)]: store[asset][tf] }), 3000);
  }
  function loadCandles(asset, tf) {
    return new Promise(res => storage.get(['c:' + keyOf(asset, tf)], r => {
      const saved = r['c:' + keyOf(asset, tf)];
      if (saved) store[asset][tf] = E.mergeCandles(saved, series(asset, tf));
      res(store[asset][tf]);
    }));
  }
  function loadModel(asset, tf) {
    const k = keyOf(asset, tf);
    if (models[k] !== undefined) return Promise.resolve(models[k]);
    return new Promise(res => storage.get(['m:' + k], r => { models[k] = r['m:' + k] || null; res(models[k]); }));
  }

  // ---------- current pair / timeframe ----------
  function assets() { return Object.keys(store); }
  function currentAsset() {
    if (settings.pair !== 'auto') return settings.pair;
    const dom = P.norm(AD.currentPair());
    if (dom) {
      const hit = assets().find(a => P.norm(a) === dom) || assets().find(a => dom.includes(P.norm(a)) || P.norm(a).includes(dom));
      if (hit) return hit;
    }
    return assets().sort((a, b) => (lastTick[b] || 0) - (lastTick[a] || 0))[0] || null;
  }
  function currentTf(asset) {
    if (settings.tf !== 'auto') return +settings.tf;
    return lastHistTf[asset] || 60;
  }

  // ---------- learning ----------
  let lastNewHistory = 0;
  async function learnHistory() {
    if (learning) return;
    const asset = currentAsset();
    if (!asset) return status('No price data yet. Chart open karein aur thora wait karein.');
    const tf = currentTf(asset);
    learning = true; render();
    try {
      await loadCandles(asset, tf);
      // scroll back through history until the platform stops sending older candles
      // progress = oldest candle time moving back (live ticks only add new candles at the end)
      const oldest = () => (series(asset, tf)[0] || {}).t || Infinity;
      let stale = 0, before = oldest();
      for (let i = 0; i < 300 && learning && stale < 8; i++) {
        // keep dragging non-stop while waiting: Quotex snaps back to the live candle as soon as scrolling stops
        for (let w = 0; w < 20 && oldest() >= before && learning; w++) { AD.dragChart(); await sleep(250); }
        for (let w = 0; w < 3; w++) { AD.dragChart(); await sleep(250); }
        const now = oldest();
        status(`History scroll... ${series(asset, tf).length} candles (${tf}s)`);
        if (now < before) { stale = 0; before = now; } else stale++;
      }
      const candles = series(asset, tf);
      saveSoon(asset, tf);
      status(`Learning on ${candles.length} candles...`);
      await sleep(50);
      const model = E.learn(candles, tf, { payout: readPayout() });
      models[keyOf(asset, tf)] = model;
      storage.set({ ['m:' + keyOf(asset, tf)]: model });
      const r = model.report;
      if (settings.ml) mlTrain(asset, tf, candles);
      status(`Trained ${asset} ${tf}s: ${r.rules} rules (candle ${r.candleRules}, combo ${r.comboRules}), ${r.validated} validated. ` +
        `Final test win-rate ${(r.oosWinRate * 100).toFixed(1)}% on ${r.oosTrades} trades (break-even ${(r.breakEven * 100).toFixed(1)}%). ` +
        `Fail-filter: ${(r.filters.rawWinRate * 100).toFixed(1)}% → ${(r.filters.filteredWinRate * 100).toFixed(1)}% ${r.filters.used ? '(ON)' : '(no help, OFF)'}. ` +
        'Signals ON for: ' + ((r.allowed || []).join(', ') || 'koi poori strategy nahi') + ` + ${E.discover(model, 100000).filter(d => d.proven).length} ✅ patterns (Discover). Final test by strategy: ` + (Object.entries(r.strategies || {}).map(([k, v]) => `${k} ${v.w}/${v.w + v.l} (${(v.w / (v.w + v.l) * 100).toFixed(0)}%)`).join(', ') || 'no trades'));
    } catch (e) {
      status('Learning failed: ' + e.message + '. History load nahi hui: "Debug" dabayein aur file bhejein.');
    } finally { learning = false; render(); }
  }

  // self learning: retrain automatically every 50 new closed candles
  const closedCount = {};
  async function onCandleClosed(asset, tf) {
    if (!settings.enabled) return;
    const k = keyOf(asset, tf);
    closedCount[k] = (closedCount[k] || 0) + 1;
    settle(asset, tf);
    if (asset !== currentAsset() || tf !== currentTf(asset)) return;
    const model = await loadModel(asset, tf);
    const candles = series(asset, tf).slice(0, -1); // only closed candles
    if (model && closedCount[k] % 50 === 0 && candles.length > 200) {
      try { models[k] = E.learn(candles, tf, model.opts); storage.set({ ['m:' + k]: models[k] }); } catch (e) { /* ignore */ }
    }
    let sig = E.signal(models[k], candles);
    if (settings.ml) {
      const ai = await ml('/predict', { platform: PLATFORM, pair: asset, tf, candles: candles.slice(-300) });
      if (ai && ai.signal) sig = { dir: ai.signal, h: ai.h, expirySec: ai.expirySec, wr: ai.val_winrate, n: ai.val_trades,
        oosWinRate: ai.val_winrate, describe: `AI ${ai.model} (p=${ai.prob.toFixed(2)})`, key: 'ai' };
    }
    showSignal(asset, tf, sig, candles[candles.length - 1]);
  }

  // ---------- signals & results ----------
  function showSignal(asset, tf, sig, lastCandle) {
    const box = $('#bb-signal');
    if (!sig || (sig.oosWinRate != null && sig.oosWinRate < settings.minWr)) {
      box.textContent = 'WAIT'; box.className = 'bb-signal'; $('#bb-reason').textContent = '–'; $('#bb-entry').textContent = '';
      return;
    }
    box.textContent = `${sig.dir}  ${fmtSec(sig.expirySec)}`;
    $('#bb-entry').textContent = entryText(sig);
    box.className = 'bb-signal ' + (sig.dir === 'BUY' ? 'buy' : 'sell');
    $('#bb-reason').textContent = `${sig.describe}  ·  win ${(sig.wr * 100).toFixed(0)}% (n=${sig.n})` +
      (sig.oosWinRate != null ? `, test ${(sig.oosWinRate * 100).toFixed(0)}%` : '');
    if (settings.voice) speak(`${sig.dir === 'BUY' ? 'Buy' : 'Sell'} ${fmtSec(sig.expirySec)}`);
    const ed = sig.entryDelaySec || 0; // entry at close of the candle ed seconds after the pattern candle
    pending.push({ asset, tf, dir: sig.dir, entryT: lastCandle.t + ed, at: lastCandle.t + tf + ed, until: lastCandle.t + tf + ed + sig.expirySec,
      exp: sig.expirySec, src: sig.key === 'ai' ? 'AI' : 'pattern' });
    if (settings.autoTrade) autoTrade(sig);
  }

  function settle(asset, tf) {
    const arr = series(asset, tf);
    for (let i = pending.length - 1; i >= 0; i--) {
      const s = pending[i];
      if (s.asset !== asset || s.tf !== tf) continue;
      const done = arr.find(c => c.t + tf === s.until);
      const ent = arr.find(c => c.t === s.entryT);
      if (!done || !ent) { if (arr.length && arr[arr.length - 1].t > s.until + 5 * tf) pending.splice(i, 1); continue; }
      pending.splice(i, 1);
      s.entry = ent.c;
      const res = done.c === s.entry ? 'DRAW' : (done.c > s.entry) === (s.dir === 'BUY') ? 'WIN' : 'LOSS';
      if (res === 'WIN') live.w++; else if (res === 'LOSS') live.l++;
      history.unshift({ at: s.at, asset, tf, dir: s.dir, exp: s.exp, src: s.src, res });
      history.length = Math.min(history.length, 20);
      storage.set({ history });
      if (settings.ml) ml('/result', Object.assign({}, history[0], { exp: s.exp }));
      render();
    }
  }

  // ---------- auto trade ----------
  let lastTradeAt = 0;
  function autoTrade(sig) {
    if (!settings.enabled) return;
    if (!AD.isDemo()) { status('Auto-trade sirf DEMO account par chalta hai. Real account detect hua, trade skip.'); return; }
    if (Date.now() - lastTradeAt < 3000) return;
    const btn = sig.dir === 'BUY' ? AD.buyButton() : AD.sellButton();
    if (!btn) return status('Buy/Sell button nahi mila.');
    lastTradeAt = Date.now();
    btn.click();
    status(`Auto-trade: ${sig.dir} clicked (platform par expiry ${fmtSec(sig.expirySec)} set honi chahiye).`);
  }

  function readPayout() {
    const manual = parseFloat(settings.payoutPct);
    if (manual >= 10 && manual <= 100) return manual / 100;
    return AD.payout ? AD.payout() : 0.8;
  }

  // ---------- UI ----------
  const panel = document.createElement('div');
  panel.id = 'binary-bot-panel';
  panel.innerHTML = `
    <div class="bb-head"><b>AI Robot · ${AD.name}</b><span><button id="bb-power" class="bb-power">■ Stop</button> <span id="bb-min">—</span></span></div>
    <div class="bb-body">
      <div class="bb-row"><select id="bb-pair"></select><select id="bb-tf"></select></div>
      <div id="bb-signal" class="bb-signal">WAIT</div>
      <div id="bb-entry" class="bb-entry"></div>
      <div id="bb-reason" class="bb-reason">–</div>
      <div class="bb-box"><div class="bb-label">MODEL (this pair / timeframe)</div><div id="bb-model">–</div></div>
      <div class="bb-box"><div class="bb-label">AI MODEL (server) · <span id="bb-srv">checking…</span></div><div id="bb-ai">–</div></div>
      <div class="bb-box"><div class="bb-label">LIVE RESULTS</div><div id="bb-live">–</div><div id="bb-hist" class="bb-hist"></div></div>
      <div id="bb-status" class="bb-status">Waiting for chart data…</div>
      <button id="bb-learn" class="bb-main">Learn history</button>
      <div class="bb-btns">
        <button id="bb-analyze">Analyze</button>
        <button id="bb-rules">Discover</button>
        <button id="bb-exp">Export</button>
        <button id="bb-scan">Full scan</button>
        <button id="bb-img">Images</button>
        <button id="bb-dbg">Debug</button>
      </div>
      <div class="bb-row bb-check">
        <select id="bb-pat">
          <option value="H b|BUY">Hammer → buy candle (BUY)</option>
          <option value="H B|BUY">Hammer → STRONG buy (BUY)</option>
          <option value="S r|SELL">Bear pin → sell candle (SELL)</option>
          <option value="S R|SELL">Bear pin → STRONG sell (SELL)</option>
          <option value="custom">Custom…</option>
        </select>
        <button id="bb-chk">Check</button>
      </div>
      <div class="bb-row bb-pay"><label>Payout %</label><input id="bb-payout" type="number" min="10" max="100" placeholder="auto"><span id="bb-payauto"></span></div>
      <div class="bb-checks">
        <label><input type="checkbox" id="bb-voice"> Voice</label>
        <label><input type="checkbox" id="bb-auto"> Auto-trade</label>
        <label><input type="checkbox" id="bb-ml"> AI server</label>
      </div>
      <pre id="bb-rules-list" hidden></pre>
    </div>`;
  const $ = s => panel.querySelector(s);

  function mount() {
    if (!document.body) return setTimeout(mount, 300);
    document.body.appendChild(panel);
    makeDraggable(panel, $('.bb-head'));
    $('#bb-power').onclick = () => save({ enabled: !settings.enabled });
    chrome.storage.onChanged.addListener(ch => { if (ch.settings) { settings = Object.assign(settings, ch.settings.newValue); render(); } });
    $('#bb-min').onclick = () => panel.classList.toggle('min');
    $('#bb-learn').onclick = () => learning ? (learning = false) : learnHistory();
    $('#bb-analyze').onclick = analyzeNow;
    $('#bb-rules').onclick = toggleRules;
    $('#bb-img').onclick = saveImages;
    $('#bb-dbg').onclick = saveDebug;
    $('#bb-chk').onclick = checkUserPattern;
    $('#bb-scan').onclick = runFullScan;
    $('#bb-payout').onchange = e => save({ payoutPct: e.target.value });
    $('#bb-exp').onclick = exportPatterns;
    $('#bb-pair').onchange = e => save({ pair: e.target.value });
    $('#bb-tf').onchange = e => save({ tf: e.target.value });
    $('#bb-voice').onchange = e => save({ voice: e.target.checked });
    $('#bb-auto').onchange = e => save({ autoTrade: e.target.checked });
    $('#bb-ml').onchange = e => save({ ml: e.target.checked });
    setInterval(render, 2000);
    render();
  }
  mount();

  function save(p) { Object.assign(settings, p); storage.set({ settings }); render(); }

  async function analyzeNow() {
    const asset = currentAsset(); if (!asset) return;
    const tf = currentTf(asset);
    await loadModel(asset, tf);
    const sig = E.signal(models[keyOf(asset, tf)], series(asset, tf).slice(0, -1));
    if (!models[keyOf(asset, tf)]) return status('Is pair/timeframe ka model nahi hai. Pehle "Learn history" dabayein.');
    if (!sig) return status('Abhi koi validated pattern match nahi hua.');
    const box = $('#bb-signal');
    box.textContent = `${sig.dir}  ${fmtSec(sig.expirySec)}`;
    $('#bb-entry').textContent = entryText(sig);
    box.className = 'bb-signal ' + (sig.dir === 'BUY' ? 'buy' : 'sell');
    $('#bb-reason').textContent = sig.describe;
  }

  function toggleRules() {
    const pre = $('#bb-rules-list');
    pre.hidden = !pre.hidden;
    const asset = currentAsset(), m = asset && models[keyOf(asset, currentTf(asset))];
    if (!m) { pre.textContent = 'No model.'; return; }
    if (!m.final) { pre.textContent = 'Purana model. "Learn history" dobara karein.'; return; }
    const list = E.discover(m, 20);
    const tfs = fmtSec(m.tf);
    pre.textContent = `Bot ke dhoonde hue patterns · ${currentAsset()} ${tfs}\n✅ = sabit (seekhna + chunna + final test sab pass)\n👀 = achha lag raha hai, abhi data kam\n\n` +
      (list.map((d, n) => `#${n + 1} ${d.proven ? '✅' : '👀'} ${d.name}\n   ${d.dir} · entry ${d.e ? '+' + d.e + ' candle' : 'abhi'} · expiry ${fmtSec(d.h * m.tf)} · ${d.strategy}\n` +
        `   ${d.perWeek.toFixed(0)}/hafta (~${(d.perWeek / 5).toFixed(1)}/din) · seekhne mein ${(d.learnWr * 100).toFixed(0)}% (${d.learnN}) · final test ${(d.finalW / (d.finalW + d.finalL) * 100).toFixed(0)}% (${d.finalW}W/${d.finalL}L)`).join('\n\n')
      || 'Koi aisa pattern nahi mila jo seekhne aur final test dono mein jeete. Is pair/TF par edge nahi hai, doosra pair/TF try karein.');
  }

  function render() {
    if (!panel.isConnected) return;
    const asset = currentAsset(), tf = asset ? currentTf(asset) : 0;
    const pairSel = $('#bb-pair');
    const opts = ['auto', ...assets()];
    if (pairSel.options.length !== opts.length) pairSel.innerHTML = opts.map(a => `<option value="${a}">${a === 'auto' ? 'auto pair' : a}</option>`).join('');
    pairSel.value = settings.pair;
    const tfSel = $('#bb-tf');
    if (!tfSel.options.length) tfSel.innerHTML = ['auto', ...TFS].map(t => `<option value="${t}">${t === 'auto' ? 'auto tf' : fmtSec(t)}</option>`).join('');
    tfSel.value = String(settings.tf);
    panel.style.display = settings.panel ? '' : 'none';
    panel.classList.toggle('off', !settings.enabled);
    $('#bb-power').textContent = settings.enabled ? '■ Stop' : '▶ Start';
    if (!settings.enabled) { $('#bb-signal').textContent = 'STOPPED'; $('#bb-signal').className = 'bb-signal'; }
    if (document.activeElement !== $('#bb-payout')) $('#bb-payout').value = settings.payoutPct || '';
    $('#bb-payauto').textContent = settings.payoutPct ? `break-even ${(100 / (1 + settings.payoutPct / 100)).toFixed(1)}%` : `auto: ${Math.round(readPayout() * 100)}%`;
    $('#bb-voice').checked = settings.voice;
    $('#bb-auto').checked = settings.autoTrade;
    $('#bb-ml').checked = settings.ml;
    $('#bb-learn').textContent = learning ? 'Stop' : 'Learn history';
    if (asset) {
      loadModel(asset, tf);
      const m = models[keyOf(asset, tf)];
      $('#bb-model').textContent = `${asset} · ${fmtSec(tf)} · ${series(asset, tf).length} candles · ` +
        (m ? `${m.report.validated} validated rules, test ${(m.report.oosWinRate * 100).toFixed(1)}%` : 'not trained');
    }
    const t = live.w + live.l;
    $('#bb-hist').innerHTML = history.map(h => {
      const d = new Date(h.at * 1000), tm = d.toTimeString().slice(0, 8);
      const icon = h.res === 'WIN' ? '✅' : h.res === 'LOSS' ? '❌' : '➖';
      return `<div class="${h.res.toLowerCase()}">${icon} ${tm} ${h.asset} ${fmtSec(h.tf)} <b>${h.dir}</b> ${fmtSec(h.exp)} · ${h.src} · ${h.res}</div>`;
    }).join('');
    $('#bb-live').textContent = t ? `${live.w} win / ${live.l} loss (${(live.w / t * 100).toFixed(0)}%)` : 'No closed signals yet';
  }

  // ---------- ML server (LightGBM / LSTM) ----------
  function ml(path, body) {
    return new Promise(res => {
      try {
        chrome.runtime.sendMessage({ type: 'ml', url: settings.mlUrl, path, body }, r => {
          if (chrome.runtime.lastError || !r || !r.ok) return res(null);
          res(r.data);
        });
      } catch (e) { res(null); }
    });
  }
  const aiInfo = {};
  let serverOk = false;
  async function pingServer() {
    if (!settings.ml) { serverOk = false; } else {
      const asset = currentAsset();
      serverOk = !!(await ml('/ping', { version: chrome.runtime.getManifest().version, platform: AD.name, pair: asset || '', tf: asset ? currentTf(asset) : 0, enabled: settings.enabled }));
    }
    const el = $('#bb-srv');
    el.textContent = !settings.ml ? 'off' : serverOk ? 'CONNECTED' : 'OFFLINE';
    el.style.color = serverOk ? '#16c172' : '#ff4d4d';
    storage.set({ serverOk });
  }
  setInterval(pingServer, 5000); setTimeout(pingServer, 1000);
  async function mlTrain(asset, tf, candles) {
    $('#bb-ai').textContent = 'AI server training…';
    const m = await ml('/train', { platform: PLATFORM, pair: asset, tf, candles, payout: readPayout() });
    if (!m) { $('#bb-ai').textContent = 'AI server offline (server/run.bat chalayein)'; return; }
    const b = m.best;
    aiInfo[keyOf(asset, tf)] = $('#bb-ai').textContent = b
      ? `AI best: ${b.model} ${fmtSec(b.h * tf)} · test ${(b.winrate * 100).toFixed(1)}% on ${b.trades} · ${b.edge ? 'EDGE' : 'no edge'}`
      : 'AI: koi model kaam ka nahi nikla';
  }

  // ---------- manual pattern check ----------
  function checkUserPattern() {
    const asset = currentAsset(); if (!asset) return status('Chart data nahi mila.');
    const tf = currentTf(asset), candles = series(asset, tf).slice(0, -1);
    if (candles.length < 200) return status('Pehle "Learn history" karein (kam az kam 200 candles).');
    let v = $('#bb-pat').value;
    if (v === 'custom') {
      const t = prompt('Pattern likhein, phir | aur BUY ya SELL.\nH=hammer, S=bear pin, P=koi bhi pin, B=strong buy, R=strong sell, b=koi bhi buy, r=koi bhi sell, D=doji\nMisal: H b|BUY  ya  b b S r|SELL', 'H b|BUY');
      if (!t) return; v = t;
    }
    const [pat, dirRaw] = v.split('|'), dir = (dirRaw || 'BUY').trim().toUpperCase();
    const tokens = pat.trim().split(/\s+/);
    const r = E.checkPattern(candles, tokens, dir, { payout: readPayout() });
    const pct = (w, l) => w + l ? `${(w / (w + l) * 100).toFixed(0)}% (${w}W/${l}L)` : '–';
    const lines = [`${tokens.join(' → ')}  ${dir}  · ${asset} ${fmtSec(tf)} · ${candles.length} candles`,
      `Aaya: ${r.count} baar (${r.perWeek.toFixed(1)}/hafta) · break-even ${(r.breakEven * 100).toFixed(1)}%`, '', 'Expiry   poori history      aakhri 20%'];
    for (let h = 0; h < r.all.w.length; h++) lines.push(`${fmtSec((h + 1) * tf).padEnd(8)} ${pct(r.all.w[h], r.all.l[h]).padEnd(18)} ${pct(r.recent.w[h], r.recent.l[h])}`);
    lines.push('', 'Entry x Expiry (win %):', 'Expiry   ' + Array.from({ length: r.NE }, (_, e) => (e ? `entry +${e}` : 'entry abhi').padEnd(12)).join(''));
    let best = null;
    for (let h = 0; h < r.H; h++) {
      let row = fmtSec((h + 1) * tf).padEnd(9);
      for (let e = 0; e < r.NE; e++) {
        const g = r.grid[e * r.H + h], t = g.w + g.l;
        row += (t ? `${(g.w / t * 100).toFixed(0)}% (${t})` : '–').padEnd(12);
        if (t >= 20 && (!best || g.w / t > best.wr)) best = { e, h: h + 1, wr: g.w / t, t };
      }
      lines.push(row);
    }
    if (best) lines.push(`Best: entry ${best.e ? '+' + best.e + ' candle' : 'abhi'}, expiry ${fmtSec(best.h * tf)} → ${(best.wr * 100).toFixed(0)}% (${best.t} trades)` +
      (best.wr > r.breakEven ? '' : '  ⚠ break-even se kam'));
    lines.push('', 'Jagah ke hisaab se (1 candle expiry):');
    const names = { 'S:HH': 'higher high par', 'S:LL': 'lower low par', 'S:M': 'beech mein' };
    for (const k in r.byCtx) lines.push(`  ${(names[k] || k).padEnd(16)} ${pct(r.byCtx[k].w[0], r.byCtx[k].l[0])}`);
    lines.push('', 'Aakhri 10 (chart par mila lein):');
    for (const x of r.last) lines.push(`  ${stamp(x.t).replace('_', ' ')}  ${x.res}`);
    const pre = $('#bb-rules-list'); pre.hidden = false; pre.textContent = lines.join('\n');
    status('Pattern check mukammal. Neeche dekhein.');
  }

  // ---------- full scan: every pattern and its win % at 1..5 candles ----------
  function runFullScan() {
    const asset = currentAsset(); if (!asset) return status('Chart data nahi mila.');
    const tf = currentTf(asset), candles = series(asset, tf).slice(0, -1);
    if (candles.length < 200) return status('Pehle "Learn history" karein.');
    status('Full scan chal raha hai…');
    setTimeout(() => {
      const rows = E.fullScan(candles, { payout: readPayout() });
      const pct = v => v == null ? '' : (v * 100).toFixed(1) + '%';
      const head = ['pair', 'tf', 'pattern', 'code', 'place', 'times', 'per_week'];
      for (let h = 1; h <= 5; h++) head.push(`BUY_win_${fmtSec(h * tf)}`, `n_${fmtSec(h * tf)}`);
      head.push('best_direction', 'best_expiry', 'best_win', 'best_trades', 'final_20pct_win', 'final_trades', 'beats_break_even');
      const q = x => '"' + String(x).replace(/"/g, '""') + '"';
      const lines = [head];
      for (const r of rows) {
        const row = [asset, fmtSec(tf), r.pattern, r.seq, r.place, r.count, r.perWeek.toFixed(1)];
        for (let h = 0; h < 5; h++) row.push(pct(r.buyWin[h]), r.n[h]);
        row.push(r.best.dir, fmtSec(r.best.h * tf), pct(r.best.wr), r.best.t, pct(r.finalWr), r.finalT, r.edge ? 'YES' : 'NO');
        lines.push(row);
      }
      download(URL.createObjectURL(new Blob(['\ufeff' + lines.map(r => r.map(q).join(',')).join('\r\n')], { type: 'text/csv' })),
        `fullscan_${asset}_${fmtSec(tf)}_${stamp(Date.now() / 1000)}.csv`);
      const top = rows.filter(r => r.count >= 20).slice(0, 12);
      const pre = $('#bb-rules-list'); pre.hidden = false;
      pre.textContent = `FULL SCAN · ${asset} ${fmtSec(tf)} · ${rows.length} patterns (>=10 baar)\nSELL win = 100 - BUY win\n\n` +
        top.map(r => `${r.pattern} @ ${r.place} · ${r.count}x\n  BUY win: ${r.buyWin.map((v, h) => fmtSec((h + 1) * tf) + ' ' + (v == null ? '-' : (v * 100).toFixed(0) + '%')).join(' | ')}\n` +
          `  best: ${r.best.dir} ${fmtSec(r.best.h * tf)} ${(r.best.wr * 100).toFixed(0)}% · final 20%: ${r.finalWr == null ? '-' : (r.finalWr * 100).toFixed(0) + '% (' + r.finalT + ')'}`).join('\n\n');
      status(`Full scan: ${rows.length} patterns CSV mein save (Downloads). Top neeche.`);
    }, 30);
  }

  // ---------- export repeating patterns (CSV for Excel) ----------
  function exportPatterns() {
    const asset = currentAsset(); if (!asset) return;
    const tf = currentTf(asset), m = models[keyOf(asset, tf)];
    if (!m) return status('Pehle "Learn history" karein.');
    const q = x => '"' + String(x).replace(/"/g, '""') + '"';
    const rows = [['pair', 'tf', 'strategy', 'direction', 'entry_wait', 'expiry', 'pattern', 'times', 'per_week', 'win_rate', 'test_wins', 'test_losses', 'validated', 'skip_when']];
    for (const r of Object.values(m.rules).sort((a, b) => b.lb - a.lb)) {
      const v = m.oos[r.key] || { w: 0, l: 0 };
      rows.push([asset, fmtSec(tf), r.strategy || r.family, r.dir, (r.e || 0) + ' candle', fmtSec(r.h * tf), E.describeKey(r.key), r.n, r.perWeek.toFixed(1),
        (r.wr * 100).toFixed(1) + '%', v.w, v.l, v.validated ? 'YES' : 'NO', (r.blocks || []).map(E.describeBlock).join(' ; ')]);
    }
    const csv = '\ufeff' + rows.map(r => r.map(q).join(',')).join('\r\n');
    download(URL.createObjectURL(new Blob([csv], { type: 'text/csv' })), `patterns_${asset}_${fmtSec(tf)}_${stamp(Date.now() / 1000)}.csv`);
    status(`${rows.length - 1} patterns CSV mein save hue (Downloads).`);
  }

  // ---------- pattern images ----------
  async function saveImages() {
    const asset = currentAsset(); if (!asset) return;
    const tf = currentTf(asset), m = models[keyOf(asset, tf)];
    if (!m) return status('Pehle "Learn history" karein.');
    const candles = series(asset, tf).slice(0, -1);
    const rules = Object.values(m.rules).filter(r => m.oos[r.key] && m.oos[r.key].validated).sort((a, b) => b.lb - a.lb).slice(0, 10);
    let saved = 0;
    for (const r of rules) {
      for (const i of E.occurrences(candles, m, r.key, 3)) {
        const L = r.key.split('|')[0].length;
        const name = `${asset}_${fmtSec(tf)}_${stamp(candles[i].t)}_${r.dir}_${r.family}_${r.key.replace(/[|:]/g, '-')}.png`.replace(/[^\w.-]/g, '_');
        download(drawPattern(candles, i, L, r.h, r, asset, tf), name);
        saved++; await sleep(250);
      }
    }
    status(saved ? `${saved} images Downloads folder mein save hui.` : 'Koi validated pattern nahi mila.');
  }

  function drawPattern(candles, i, L, h, rule, asset, tf) {
    const from = Math.max(0, i - L - 15), to = Math.min(candles.length - 1, i + h + 3);
    const cs = candles.slice(from, to + 1);
    const W = 640, H = 360, pad = 40, cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    const g = cv.getContext('2d');
    g.fillStyle = '#0f1424'; g.fillRect(0, 0, W, H);
    const hi = Math.max(...cs.map(c => c.h)), lo = Math.min(...cs.map(c => c.l));
    const y = v => pad + (hi - v) / (hi - lo || 1) * (H - 2 * pad - 30);
    const cw = (W - 2 * pad) / cs.length;
    const x0 = k => pad + k * cw;
    // highlight pattern (yellow) and result (blue)
    g.fillStyle = 'rgba(255,210,0,.15)'; g.fillRect(x0(i - L + 1 - from), pad - 10, L * cw, H - 2 * pad - 10);
    g.fillStyle = 'rgba(74,125,255,.18)'; g.fillRect(x0(i + 1 - from), pad - 10, h * cw, H - 2 * pad - 10);
    cs.forEach((c, k) => {
      const col = c.c >= c.o ? '#16c172' : '#ff4d4d', cx = x0(k) + cw / 2;
      g.strokeStyle = col; g.beginPath(); g.moveTo(cx, y(c.h)); g.lineTo(cx, y(c.l)); g.stroke();
      g.fillStyle = col; g.fillRect(x0(k) + cw * 0.2, y(Math.max(c.o, c.c)), cw * 0.6, Math.max(1, Math.abs(y(c.o) - y(c.c))));
    });
    const res = candles[i + h] ? (candles[i + h].c > candles[i].c ? 'UP' : candles[i + h].c < candles[i].c ? 'DOWN' : 'EQUAL') : '?';
    g.fillStyle = '#dfe6f3'; g.font = '13px Arial';
    g.fillText(`${asset}  ${fmtSec(tf)}  ${stamp(candles[i].t)}  ${rule.dir} ${fmtSec(rule.h * tf)}  result: ${res}`, 10, 18);
    g.fillText(`${E.describeKey(rule.key)}  (${(rule.wr * 100).toFixed(0)}%, n=${rule.n})`.slice(0, 95), 10, H - 12);
    return cv.toDataURL('image/png');
  }

  function download(url, name) { const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove(); }
  function stamp(t) { const d = new Date(t * 1000), p = x => String(x).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}`; }

  function entryText(sig) {
    const ed = sig.entryDelaySec || 0;
    return ed ? `Entry: ${fmtSec(ed)} (${ed / currentTf(currentAsset())} candle) ruk kar, phir expiry ${fmtSec(sig.expirySec)}` : `Entry: ABHI (agli candle) · expiry ${fmtSec(sig.expirySec)}`;
  }

  function status(msg) { $('#bb-status').textContent = msg; }
  function fmtSec(s) { return s < 60 ? s + 's' : s % 60 ? (s / 60).toFixed(1) + 'm' : s / 60 + 'm'; }
  function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
  function speak(t) { try { speechSynthesis.cancel(); speechSynthesis.speak(new SpeechSynthesisUtterance(t)); } catch (e) { /* ignore */ } }

  function makeDraggable(el, handle) {
    let sx, sy, ox, oy;
    handle.addEventListener('mousedown', e => {
      sx = e.clientX; sy = e.clientY; const r = el.getBoundingClientRect(); ox = r.left; oy = r.top;
      const mv = ev => { el.style.left = ox + ev.clientX - sx + 'px'; el.style.top = oy + ev.clientY - sy + 'px'; el.style.right = 'auto'; };
      const up = () => { removeEventListener('mousemove', mv); removeEventListener('mouseup', up); };
      addEventListener('mousemove', mv); addEventListener('mouseup', up);
    });
  }
})();
