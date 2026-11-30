# Indicator Bot (branch `indicator-bot`)

## Overview
- Chrome extension for binary options (Quotex, IQ Option). [chat]
- Learns from chart history which INDICATOR COMBINATIONS (1-3 conditions) win, per timeframe, with best expiry and entry method. [code]
- Shows live signals with TF + expiry; signals are non-repaint (closed candles only). [code]
- Separate project from `feature/pattern-bot` (candle-pattern bot). Shares only data capture files. [chat]

## Tech stack
- Plain JavaScript, Chrome Manifest V3, no build step, no dependencies, no server. [code]
- Tests: Node + Playwright/Chromium (preinstalled in dev container). [code]

## Architecture
- `extension/src/inject.js` (page world): wraps WebSocket, forwards messages. [code]
- `extension/src/parsers.js`: parse ticks/candles; adapters (quotex, iqoption, generic): pair, payout, demo check, Buy/Sell buttons, chart drag. [code]
- `extension/src/indicators.js`: ~30 indicators → 140 boolean conditions with natural direction (+1 BUY / -1 SELL / 0). Causal only. [code]
- `extension/src/learner.js`: bitset search of singles, all pairs, triples (from top 200 pairs); per combo best of method A (back candle) / B (next candle confirm) × BUY/SELL × expiry 1-5 candles on 60% learn; choose on next 20% (min win % + Benjamini-Hochberg 5%); report on last 20%; reverse flag; multi-TF via `aggregate`; `signalsNow` for live. [code]
- `extension/src/content.js`: candle store, Learn history (auto scroll), learnAll, live evaluation on each closed base candle, settle WIN/LOSS, panel, export, debug, demo auto-trade. [code]
- Storage keys: `ib_settings`, `ib_history`, `ic:<platform>|<asset>|<tf>` candles, `im:<platform>|<asset>|<baseTf>` models. [code]

## Folder structure
```
extension/        ← Chrome mein yahi folder load hota hai
  manifest.json  popup.html  popup.js
  src/ inject.js parsers.js indicators.js learner.js content.js panel.css
test/ indicators.test.js learner.test.js e2e.js
docs/ DECISIONS.md USAGE.md
CLAUDE.md PROGRESS.md README.md
```

## Run / test
- Load: `chrome://extensions` → Developer mode → Load unpacked → `extension/`. [code]
- Non-repaint + sanity: `node test/indicators.test.js` [code]
- Learner (random → 0 active, planted found, reverse found, live replay): `node test/learner.test.js` [code]
- E2E fake Quotex: `node test/e2e.js` [code]

## Conventions
- Every indicator/condition must be causal (value at i uses only candles <= i). Add new ones to indicators.js and run the non-repaint test.
- Higher TFs only from COMPLETE groups of base candles (`aggregate`).
- Platform logic only in adapters (parsers.js).

## Rules / do-nots
- Never use future data, centred windows, zigzag or unconfirmed fractals.
- Active combos only from the choose part + FDR; final test only for reporting/sanity.
- Auto-trade demo-only.
- No external servers; data stays in the browser.

## Working rules
- Jawab chhote aur to-the-point do. Lamba explanation tab do jab maanga jaye.
- Har task ya feature ke baad PROGRESS.md mein sirf 1-2 line update karo (Done/Next/Bug), mere kehne ka intezar mat karo.
- Bada decision ho (library, design, approach badalna) to usi waqt DECISIONS.md mein reason aur rejected option ke saath ek line add karo.
- Naya bug mile ya theek ho to Known bugs mein turant likho ya hatao.
- Run command, folder structure ya tech stack badle to CLAUDE.md bhi usi waqt update karo, 150 lines se kam rakhte hue.
- Kaam shuru karne se pehle sirf PROGRESS.md padho, poora project dobara scan mat karo.
- PROGRESS.md bohat lambi ho jaye to purani Done entries docs/ARCHIVE.md mein shift karo.
- Sirf confirmed likho. Har baat par [code], [chat] ya [unverified] ka tag lagao. Guess mat karo.
- Bullets aur chhoti lines use karo.
