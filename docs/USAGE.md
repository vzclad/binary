# Indicator Bot · istemal

## Install
1. Repo ZIP (branch `indicator-bot`) download karke unzip karein.
2. `chrome://extensions` → Developer mode ON → **Load unpacked** → **`extension`** folder.
3. Purana "Binary Pattern Bot" extension band kar dein (dono panel ek saath na aayein).

## Chalana
1. Quotex DEMO par pair aur chart TF (jaise 1m) kholein.
2. **Learn history** dabayein: chart khud peeche scroll hoga, phir bot 1m, 2m, 3m, 5m, 15m, 30m (jitna data ho) seekhega.
3. MODELS box: har TF ke active combinations, final test win % aur signals/din.
4. Signal aane par: **BUY/SELL · TF · Expiry · method**. Entry foran (agli candle).
   - *back candle* = band candle par signal.
   - *next candle confirm* = agli candle ne direction confirm ki, ab entry.
   - *REVERSE* = indicators ka ulta (history mein ulta zyada jeeta).
5. **Min win %** (default 70): kam karein to zyada signals, zyada karein to kam magar strong. Badalne par bot saved data se dobara seekhta hai.
6. **Top win / Reverse**: har TF ke best combinations aur un ke learn / choose / test nateeje.
7. **Export**: sab CSV mein. **Debug**: data file (masla ho to bhejein).
8. **Payout %**: khud padhta hai (Investment/Payout se); ghalat ho to likh dein.

## Non-repaint
- Har indicator sirf band candles aur purane data se. Signal candle close par, kabhi nahi badalta.
- Saboot: `node test/indicators.test.js` (har condition, aadha data vs poora data: 0 farq).

## Zaroori
- 70% ka filter lagta hai, guarantee nahi. Jis TF par koi combination pass na ho wahan signal nahi aayega.
- Pehle 1-2 hafte demo par LIVE RESULTS dekhein.
