# Progress (indicator-bot)

## Done
- 2026-11-30: New project on branch `indicator-bot`: indicator-combination signal bot. [chat]
- 2026-11-30: 140 conditions from ~30 indicators; non-repaint test 50,400 checks, 0 differences. [code]
- 2026-11-30: Learner: singles/pairs/triples, method A (back candle) + B (next candle confirm), BUY/SELL, expiry 1-5, 60/20/20 split, min win % (default 70) + FDR, reverse flag. Random data → 0 active; planted → found, live replay 74.6%; reverse rule found as SELL. [code]
- 2026-11-30: Multi-TF from base history (1x,2x,3x,5x,15x,30x), live signal shows TF + expiry + method. [code]
- 2026-11-30: E2E fake Quotex: learned 1m/2m/3m/5m, live signals + WIN/LOSS list, Stop/Start OK. [code]

- 2026-11-30: REVERSE signals clearly marked: orange badge under signal ("ulta pehle se laga hai, isi direction mein trade karein"), voice says "Reverse signal", history shows REVERSE tag. [code]

- 2026-11-30: Removed leftover `server/` folder (pattern-bot models/cache) wrongly committed to this branch; .gitignore blocks it. Indicator Bot needs no server. [code]

- 2026-12-02: Fix: after page reload bot had 0 candles → no signals all day. Now remembers base TF per pair and loads saved candles automatically; panel shows live tick age ("no ticks" if pair not open). Fix: "STOPPED" stayed after Start. E2E with reload passes. [code]

## In-progress
- None.

## Next steps (priority)
1. Test on real Quotex demo (history load, payout read, signals). [unverified]
2. Dedupe near-identical active combos in lists. [code]
3. Auto-trade: set expiry on platform automatically. [code]

## Known bugs
- Many redundant active combos (same event, different indicator sets) inflate "active" count. [code]
- Not tested on real platform yet. [unverified]

## Open questions
- Is 70% reachable on real data? Only real history can tell. [chat]
