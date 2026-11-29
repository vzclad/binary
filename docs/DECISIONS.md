# Decisions

- 2026-11-29: Read prices by hooking WebSocket in page world. Reason: chart is a canvas, data only in traffic. Rejected: reading canvas pixels/OCR. [code]
- 2026-11-29: Heuristic generic parser + per-platform adapters. Reason: exact formats unknown, platforms change. Rejected: hardcoded single format. [code]
- 2026-11-29: Count-based pattern statistics, not a neural network. Reason: explainable rules, fast in browser, small data. Rejected: TensorFlow.js model. [code]
- 2026-11-29: 70/30 time split; signal only from rules that pass break-even on the 30%. Reason: avoid learning noise. Rejected: in-sample win-rate only. [code]
- 2026-11-29: Model key = platform + pair + timeframe. Reason: user requirement. [chat]
- 2026-11-29: Engine inside extension, Start/Stop in panel and popup. Reason: user wanted no external server. Rejected: local server (run.bat). [chat]
- 2026-11-29: Auto-trade demo-only. Reason: safety. Rejected: real-account auto-trade. [code]
- 2026-11-29: Learn history stops when oldest candle stops moving back. Reason: live ticks keep adding new candles. Rejected: stop on total count. [code]
- 2026-11-29: Pattern images saved via `<a download>` to Downloads folder. Reason: no extra permission. Rejected: chrome.downloads API with subfolder. [code]
- 2026-11-29: Order block = last opposite candle before a >=2 ATR 3-candle move; removed when price closes through it. [code]
