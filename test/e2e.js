const { chromium } = require('playwright');
(async () => {
  const ext = require('path').resolve(__dirname, '..', 'extension');
  const ctx = await chromium.launchPersistentContext('', { acceptDownloads: true, headless: true, channel: 'chromium', args: ['--headless=new', `--disable-extensions-except=${ext}`, `--load-extension=${ext}`] });
  let n = 0;
  await ctx.routeWebSocket(/.*/, ws => {
    // history: 1500 one-minute candles with a planted pattern, then live ticks
    let p = 0.79, t = 1764400000, s = 7; const r = () => (s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296;
    const cs = [];
    for (let i = 0; i < 1500; i++) { const o = p, dn2 = i > 2 && cs[i-1][2] < cs[i-1][1] && cs[i-2][2] < cs[i-2][1]; const c = dn2 && r() < .8 ? o + .0008 : o + (r() - .5) * .001; cs.push([t + i * 60, o, c, Math.max(o, c) + r() * .0003, Math.min(o, c) - r() * .0003]); p = c; }
    setTimeout(() => ws.send('42' + JSON.stringify(['history/load', { asset: 'NZDCAD_otc', period: 60, candles: cs }])), 300);
    let tt = t + 1500 * 60; setInterval(() => { tt += 20; p += (r() - .5) * .0004; ws.send(Buffer.from('\u0004' + JSON.stringify([['NZDCAD_otc', tt, p, 0]]))); n++; }, 20);
  });
  const page = await ctx.newPage();
  await page.route('https://qxbroker.com/**', r => r.fulfill({ contentType: 'text/html', body: `<html><body><div>DEMO ACCOUNT</div><div>Gold (OTC) 92%</div><div>Investment</div><div>1 $</div><div>Payout</div><div>1.82 $</div><div class="tab selected"><span class="tab__label">NZD/CAD (OTC)</span></div><canvas width=800 height=400></canvas><button>Buy</button><button>Sell</button><script>new WebSocket('wss://ws2.qxbroker.com/socket.io/')</script></body></html>` }));
  page.on('pageerror', e => console.log('PAGEERR', e.message));
  await page.goto('https://qxbroker.com/en/demo-trade');
  await page.waitForTimeout(3000); console.log('hook', await page.evaluate(()=>window.__binaryBotHooked), 'panel', await page.evaluate(()=>!!document.querySelector('#binary-bot-panel')));
  await page.waitForTimeout(1500);
  console.log('model:', await page.textContent('#bb-model'));
  await page.waitForTimeout(1500); console.log('server in panel:', await page.textContent('#bb-srv'));
  console.log('payout:', await page.textContent('#bb-payauto'));
  await page.click('#bb-learn');
  await page.waitForFunction(() => /Trained|failed/.test(document.querySelector('#bb-status').textContent), null, { timeout: 150000 });
  console.log('status:', await page.textContent('#bb-status'));
  console.log('model:', await page.textContent('#bb-model'));
  await page.waitForFunction(() => /AI best|AI:|offline/.test(document.querySelector('#bb-ai').textContent), null, { timeout: 120000 });
  console.log('ai:', await page.textContent('#bb-ai'));
  const dl = []; page.on('download', d => dl.push(d.suggestedFilename()));
  await page.click('#bb-img'); await page.waitForTimeout(6000);
  console.log('images:', dl.length, dl[0]);
  const dl2=[]; page.on('download', d => dl2.push(d.suggestedFilename())); await page.click('#bb-exp'); await page.waitForTimeout(1500); console.log('export:', dl2.filter(x=>x.startsWith('patterns'))[0]);
  const dl3=[]; page.on('download', d => dl3.push(d.suggestedFilename())); await page.click('#bb-scan'); await page.waitForTimeout(3000); console.log('scan:', dl3.find(x=>x.startsWith('fullscan')), (await page.textContent('#bb-rules-list')).split('\n').slice(0,5).join(' / '));
  await page.click('#bb-chk'); await page.waitForTimeout(500); console.log('CHECK:\n' + (await page.textContent('#bb-rules-list')).split('\n').slice(0, 24).join('\n'));
  await page.click('#bb-rules'); await page.click('#bb-rules'); console.log((await page.textContent('#bb-rules-list')).split('\n').slice(0, 4).join('\n'));
  await page.waitForTimeout(4000); console.log('live:', await page.textContent('#bb-live')); console.log((await page.innerText('#bb-hist')).split('\n').slice(0, 3).join('\n'));
  await page.click('#bb-power'); await page.waitForTimeout(300);
  console.log('after stop:', await page.textContent('#bb-power'), await page.textContent('#bb-signal'));
  await page.click('#bb-power'); await page.waitForTimeout(300);
  console.log('after start:', await page.textContent('#bb-power'));
  await page.setViewportSize({ width: 1280, height: 700 });
  await page.screenshot({ path: require('path').join(require('os').tmpdir(), 'panel.png') });
  console.log('ticks sent', n); await ctx.close().catch(()=>{}); process.exit(0);
})();
