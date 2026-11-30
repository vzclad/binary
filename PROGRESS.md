# Progress

## Done
- 2026-11-30: Swing points HH/HL/LH/LL + patterns that START at a swing candle (e.g. hammer at lower low → next candles). Discover shows signals per day. [code]
- 2026-11-30: Deep check found real mistake: payout auto-read took biggest % on page (92-96%) → break-even too low → random data gave 5 fake ✅ + 285 live signals at 53.7%. Fixed: payout from "Investment/Payout $" (else % next to pair, else safe 80%), + Benjamini-Hochberg 5% FDR for ✅ and strategies. Now random data @82%: 0 fake ✅, 0 signals. [code]
- 2026-11-30: Debug file now includes candles of current pair/TF (for offline deep study). [code]
- 2026-11-30: EURUSD 15m (20000 candles): 5 ✅ patterns in Discover (e.g. doji at lower low → SELL 75m, final 79% 34W/9L; sell → bull engulfing → SELL 45m, final 63% 55W/33L). [chat]
- 2026-11-30: Live signals now also from each ✅ proven pattern (its own entry/expiry), not only whole strategies. Test: learn 20000, unseen 6000 → 66 signals, 67% win. [code]
- 2026-11-30: Payout % field in panel (manual override; auto shows guess). [code]
- 2026-11-30: "Full scan" button: every 1-5 candle sequence (exact + loose) × anywhere/HH/LL/mid, BUY win % at 1..5 candles, best dir/expiry, final 20% check → CSV + top 12 in panel. 20000 candles in ~0.4s. [code]
- 2026-11-30: "Discover" button (was Rules): bot's own found patterns in plain words, ✅ proven (learn+choose+final pass) / 👀 watch, with entry, expiry, per week, learn % vs final %. Test: planted user-style pattern (hammer → any buy → up) found as #1 ✅; random data 0 ✅. [code]
- 2026-11-30: Loose candle patterns (any buy / any sell / hammer / bear pin / doji, 2-4 candles) auto-discovered. Every pattern tested with entry delay 0/1/2 candles × expiry 1-5; best combo becomes the rule. Panel shows "Entry: ABHI / N candle ruk kar". Pattern check shows entry × expiry grid. [code]
- 2026-11-30: "Pattern check" in panel: presets (hammer→buy, bear pin→sell, strict/loose) + custom tokens; shows count, per week, win % per expiry (all vs last 20%), by HH/LL/mid, last 10 times. [code]
- 2026-11-30: Panel layout fix: big "Learn history" button, 5 small buttons in one grid row, checkboxes in one line, page CSS can't break panel fonts. [code]
- 2026-11-30: New strategies in engine: multi-TF (5x/15x trend), sweep/false breakout, S/R levels, time+volatility, streak, RSI divergence. [code]
- 2026-11-30: Honest 3-way split (60 learn / 20 choose / 20 final test) in engine + ML server. Live signals only from strategies that pass final test (>=20 trades, lower bound > break-even). Random data: 5/5 seeds → no strategy allowed. [code]
- 2026-11-29: Engine: candle codes, structure/trend/RSI/BB context, 1-4 candle keys, expiry 1-5 candles, 70/30 validation. [code]
- 2026-11-29: Engine test passes: planted pattern found, random walk test win-rate ~51%. [code]
- 2026-11-29: Extension: WebSocket capture, Quotex/IQ Option/generic adapters, panel, Learn history, auto retrain, voice, demo-only auto-trade. [code]
- 2026-11-29: Start/Stop in panel + toolbar popup. [code]
- 2026-11-29: E2E on fake Quotex page passed: data captured, trained on 1567 candles, Start/Stop works. [code]
- 2026-11-29: Pushed to branch `feature/pattern-bot`. [code]
- 2026-11-29: Patterns 1-5 candles, engulfing, supply/demand order blocks, min 3 repeats/week filter, 2 families (candle / combo). [code]
- 2026-11-29: "Save images" button: PNG per validated pattern, name `pair_tf_yyyy-mm-dd_HHMM_dir_family_key.png`; e2e saved 24 images. [code]
- 2026-11-29: Python ML server: LightGBM + LSTM, best model per pair/TF chosen on validation; panel "AI server" toggle; e2e: LSTM trained + live /predict. [code]
- 2026-11-29: Panel list of last 20 signals (time, pair, TF, BUY/SELL, expiry, source, WIN/LOSS), saved in storage. e2e passed. [code]
- 2026-11-29: Server GUI (extension connected, PASS/FAIL logs, trained models), panel+popup show server CONNECTED/OFFLINE, root run.bat, docs/USAGE.md. e2e passed. [code]
- 2026-11-29: Extension files moved to `extension/` folder (load this in Chrome). Tests pass. [code]
- 2026-11-29: run.bat fix: quoted paths (spaces), Python via `py -3` or `python`, clear install steps. [code]
- 2026-11-29: Learn history: slower scroll (waits up to 5s per step), tick-history `[[t,price]]` parsing, Debug button (saves WS samples JSON). [code]
- 2026-11-29: Windows confirmed: run.bat installs + server runs, extension connects, XAUUSD 1m trained on 20000 candles (LightGBM edge 60.5%). [chat]
- 2026-11-29: Server log: hide WebSocket-upgrade warnings (other program on port 8765) + WinError 10054 noise. [code]
- 2026-11-29: Server port 8765 → 8799 (8765 used by another program on user PC). [code]
- 2026-11-29: Fail-filter: per rule finds conditions where it mostly loses (structure, trend, RSI, BB, zone, volatility, 4h hour block, candle before) → skips them; kept only if test win-rate improves. Rules list shows ⛔ skip-when. [code]
- 2026-11-30: First real run EURUSD 1m: 20000 candles, 485 patterns, 17 validated, overall test 49.2%, fail-filters no help. [chat]
- 2026-11-29: "Export patterns" button: CSV of all repeating patterns (times, per week, win %, test W/L, skip-when). [code]

## In-progress
- None.

## Next steps (priority)
1. Test on real Quotex demo: data parsing, pair name, chart scroll, Buy/Sell buttons. [unverified]
2. Test on real IQ Option demo (asset id → pair name mapping). [unverified]
3. Auto-trade: set expiry time on platform before clicking. [code]
4. ML: pick threshold on separate validation slice; walk-forward retrain. [code]
5. Merge `feature/pattern-bot` into main. [chat]

## Known bugs
- Live settle with delayed entry not tested end-to-end (fake data gave no allowed strategy). [unverified]
- Panel can show "AI server offline" next to CONNECTED: text from last /train attempt, not refreshed. [chat]
- Real Quotex <1m: history not loaded (only ~12 min of ticks). Debug file received was 5m (5m works: history candles `{asset,index,data:[{time,open,close,high,low}]}` parsed, 1769 candles). Need debug from 15s chart; Debug now also records outgoing requests. [code]
- Quotex snaps chart back to live candle when scrolling stops [chat]; Learn history now drags non-stop every 250ms while waiting. Not tested on real Quotex. [code]
- run.bat not tested on Windows after fix; user saw "path not found" + "Python nahi mila" on old version. [chat]
- Random data: AI found 59.9% on test but correctly marked no edge (lower bound < break-even). [code]
- Live pending-signal results use candle times; not checked on real data. [unverified]
- `test/e2e.js` can hang on `ctx.close()`; now forced exit. [code]

## Open questions
- User's live pattern (hammer → strong candle → next same way, 1m) not surfaced by engine; "strong" definition may be too strict (body>=60% range and >=0.8 ATR). Check with Pattern check on real data. [chat]
- Real platform WebSocket formats differ from parser guesses? [unverified]
- Allow auto-trade on real account ever? (currently demo-only) [chat]
