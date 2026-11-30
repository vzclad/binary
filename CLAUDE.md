# Binary Pattern Bot

## Overview
- Chrome extension for binary-options platforms (Quotex, IQ Option first). [chat]
- Learns candle patterns + indicator combinations from chart history and shows Buy/Sell signals with expiry. [code]
- Separate model per platform + pair + timeframe. [code]
- Pattern engine runs inside Chrome. Optional local Python ML server (LightGBM + LSTM) for AI signals. [code]

## Tech stack
- Plain JavaScript, Chrome Manifest V3. No build step, no npm dependencies. [code]
- Storage: `chrome.storage.local` with `unlimitedStorage`. [code]
- ML server: Python 3, FastAPI, LightGBM, PyTorch (LSTM), on 127.0.0.1:8799. [code]
- Tests: Node (`node test/...`), Playwright + preinstalled Chromium for e2e, Python for server. [code]

## Architecture
- `extension/src/inject.js` (page world, `document_start`): wraps `window.WebSocket`, forwards message text via `window.postMessage`. [code]
- `extension/src/parsers.js`: heuristic JSON parsing of ticks/candles + platform adapters (`quotex`, `iqoption`, `generic`): parse, current pair, demo check, Buy/Sell buttons, chart drag. [code]
- `extension/src/engine.js`: candle codes, context (structure HH/LL, EMA20/50 trend, RSI14, Bollinger), keys (+ multi-TF, sweep, S/R, time/vol, streak, divergence), learn with 60/20/20 split, fail-filters, strategy gating, signal. Works in browser and Node. [code]
- `extension/src/content.js`: candle store (ticks → 5s..15m candles), Learn history (auto chart scroll), retrain every 50 closed candles, signal panel, voice, demo-only auto-trade, Start/Stop. [code]
- `extension/src/background.js`: service worker, proxies extension → ML server calls. [code]
- `server/`: `features.py` (ATR-scaled features, labels 1-5 candles), `models.py` (train LightGBM per horizon + LSTM, 60/20/20 split, threshold chosen on validation, edge from final test, save best to `server/models/`), `app.py` (`/train`, `/predict`, `/ping`, `/result`, `/status`, GUI at `/` from `gui.html`). [code]
- `extension/popup.html` / `popup.js`: Start/Stop engine, show/hide panel (shares `settings` in storage). [code]
- Storage keys: `settings`, `c:<platform>|<asset>|<tf>` (candles), `m:<platform>|<asset>|<tf>` (model). [code]

## Folder structure
```
extension/            ← Chrome mein yahi folder load hota hai
  manifest.json  popup.html  popup.js
  src/  inject.js  parsers.js  engine.js  content.js  background.js  panel.css
run.bat (root: starts server)  README.md
server/ app.py  models.py  features.py  gui.html  requirements.txt  run.bat  run.sh
test/   engine.test.js  e2e.js  test_server.py
docs/    DECISIONS.md  USAGE.md
PROGRESS.md
```

## Run / test
- Load: `chrome://extensions` → Developer mode → Load unpacked → `extension/` folder. [code]
- Engine test: `node test/engine.test.js` [code]
- User guide: `docs/USAGE.md`. [code]
- ML server: Windows `run.bat` (root) or `server\run.bat`; GUI http://127.0.0.1:8799/ (`NO_BROWSER=1` to skip opening). [code]
- Linux/Mac: `server/run.sh`. First run creates venv + installs packages. [code]
- Server test: `python test/test_server.py` [code]
- E2E (fake Quotex page + fake WebSocket; start ML server first for AI part): `node test/e2e.js` [code]

## Conventions
- No dependencies, no bundler; files load in manifest order (engine, parsers, content).
- Shared modules use the `module.exports` / `self.X` dual pattern.
- Platform-specific logic only in adapters in `extension/src/parsers.js`.
- UI text Roman Urdu/English mix is fine.

## Rules / do-nots
- Auto-trade must stay demo-only unless the user explicitly asks otherwise. [code]
- Never send captured data to any external server (only local 127.0.0.1 ML server).
- Don't commit `server/models/` or `venv/` (in .gitignore).
- Signals only from validated rules (out-of-sample), never in-sample only.
- Don't commit model/candle data or secrets.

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
