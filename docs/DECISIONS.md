# Decisions (indicator-bot)

- 2026-11-30: New project in new branch, reusing only inject.js + parsers.js. Reason: user asked for a separate indicator bot. Rejected: extending pattern-bot. [chat]
- 2026-11-30: Everything in the browser (no Python server). Reason: simpler for user; bitset search is fast enough (~1-2s per 20000 candles). Rejected: server. [code]
- 2026-11-30: Combos = singles + all pairs + triples from top 200 pairs. Reason: all triples (~450k) too slow in browser. [code]
- 2026-11-30: "Next candle" method = wait for the next candle to close in signal direction (confirmation). Reason: using the still-forming candle would repaint. Rejected: intrabar signals. [chat]
- 2026-11-30: Active = choose-part win >= min win (70%) AND Benjamini-Hochberg 5% vs coin flip; final 20% only reported (and drops a combo if test < break-even with >= 10 trades). Reason: thousands of combos tested. [code]
- 2026-11-30: REVERSE = learned direction opposite to indicators' natural direction (sum of condition dirs). Reason: user wants losing signals traded opposite. [chat]
- 2026-11-30: Higher TFs built from complete groups of base candles only. Reason: non-repaint. [code]
