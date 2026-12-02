// Run: node test/e2e.js   (Playwright + Chromium; fake Quotex page, fake WebSocket with history + live ticks)
const { chromium } = require('playwright');
const path = require('path');

function rng(seed) { return () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296; }
// 1m candles with a planted rule: 2 red candles closing below lower BB -> next 2 candles up (80%)
function gen(n, seed) {
  const r = rng(seed), cs = []; let p = 0.79, pend = 0;
  const lowerBB = () => { const k = cs.slice(-20).map(x => x.c), m = k.reduce((a, b) => a + b) / 20; return m - 2 * Math.sqrt(k.reduce((a, b) => a + (b - m) ** 2, 0) / 20); };
  for (let i = 0; i < n; i++) {
    const o = p; let mv = null;
    if (pend > 0) { pend--; mv = 0.0012; }
    else if (cs.length > 25) { const a = cs[cs.length - 1], b = cs[cs.length - 2]; if (a.c < a.o && b.c < b.o && a.c < lowerBB() && r() < 0.8) { pend = 1; mv = 0.0012; } }
    if (mv === null) mv = (r() - 0.5) * 0.002;
    const c = o + mv;
    cs.push({ t: 1764000000 + i * 60, o, h: Math.max(o, c) + r() * 5e-4, l: Math.min(o, c) - r() * 5e-4, c }); p = c;
  }
  return cs;
}

(async () => {
  const ext = path.resolve(__dirname, '..', 'extension');
  const all = gen(9000, 9), HIST = 6000;
  const ctx = await chromium.launchPersistentContext('', { headless: true, channel: 'chromium', viewport: { width: 1280, height: 800 },
    args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`] });
  let conn = 0;
  await ctx.routeWebSocket(/.*/, ws => {
    const first = ++conn === 1;
    const hist = all.slice(0, HIST).map(c => ({ time: c.t, open: c.o, close: c.c, high: c.h, low: c.l }));
    if (first) setTimeout(() => ws.send(Buffer.from('\u0004' + JSON.stringify({ asset: 'EURUSD_otc', index: 1, data: hist }))), 300);
    // live: each 1m candle = 4 ticks (open, high, low, close), 1 candle per 100ms real time
    let k = first ? HIST : HIST + 400, q = 0;
    const timer = setInterval(() => {
      if (k >= all.length) return clearInterval(timer);
      const c = all[k], seq = [[0, c.o], [15, c.h], [30, c.l], [59, c.c]][q];
      ws.send(Buffer.from('\u0004' + JSON.stringify([['EURUSD_otc', c.t + seq[0], seq[1], 0]])));
      if (++q === 4) { q = 0; k++; }
    }, 25);
  });
  const page = await ctx.newPage();
  page.on('pageerror', e => console.log('PAGEERR', e.message));
  await page.route('https://qxbroker.com/**', r => r.fulfill({ contentType: 'text/html', body:
    '<html><body style="background:#1b1f2d;color:#ccc">DEMO ACCOUNT<div>Investment</div><div>1 $</div><div>Payout</div><div>1.82 $</div><canvas width=900 height=500></canvas><button>Buy</button><button>Sell</button>' +
    "<script>new WebSocket('wss://ws2.qxbroker.com/socket.io/')</script></body></html>" }));
  await page.goto('https://qxbroker.com/en/demo-trade');
  await page.waitForSelector('#ib-panel'); await page.waitForTimeout(1500);
  console.log('models before:', (await page.innerText('#ib-models')).replace(/\n/g, ' | '));
  console.log('payout:', await page.textContent('#ib-payauto'));
  await page.click('#ib-learn');
  await page.waitForFunction(() => /Mukammal|fail/.test(document.querySelector('#ib-status').textContent), null, { timeout: 180000 });
  console.log('status:', await page.textContent('#ib-status'));
  console.log('models:', (await page.innerText('#ib-models')).replace(/\n/g, ' | '));
  // reload the page: no history is sent again, bot must use saved candles + model
  await page.waitForTimeout(3000);
  await page.reload(); await page.waitForSelector('#ib-panel'); await page.waitForTimeout(3000);
  console.log('after reload:', (await page.innerText('#ib-models')).split('\n')[0]);
  // wait for live signals and results
  await page.waitForFunction(() => !/Abhi koi/.test(document.querySelector('#ib-live').textContent), null, { timeout: 120000 }).catch(() => {});
  console.log('signal:', await page.textContent('#ib-signal'), '|', await page.textContent('#ib-sub'));
  console.log('live:', await page.textContent('#ib-live'));
  console.log((await page.innerText('#ib-hist')).split('\n').slice(0, 4).join('\n'));
  await page.click('#ib-top'); console.log((await page.textContent('#ib-list')).split('\n').slice(0, 6).join('\n'));
  await page.click('#ib-power'); await page.waitForTimeout(300); console.log('after stop:', await page.textContent('#ib-signal'));
  await page.click('#ib-power');
  await page.locator('#ib-panel').screenshot({ path: path.join(require('os').tmpdir(), 'ib-panel.png') });
  await ctx.close().catch(() => {}); process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
