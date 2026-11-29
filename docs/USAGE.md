# Istemal ka tareeqa (How to use)

## 1. Pehli dafa setup
1. Repo download karein: GitHub → **Code → Download ZIP** → unzip karein (ya `git clone`).
2. **Python 3** install karein (sirf AI server ke liye): https://www.python.org/downloads/
   - Install karte waqt **"Add Python to PATH"** zaroor tick karein.
3. Chrome mein extension lagayein:
   - `chrome://extensions` kholein → upar right **Developer mode** ON.
   - **Load unpacked** → repo wala folder (jis mein `manifest.json` hai) select karein.
   - Toolbar mein puzzle icon → **Binary Pattern Bot** ko pin kar dein.

## 2. Server chalana (AI ke liye)
1. Repo folder mein **`run.bat`** par double-click karein.
2. Pehli dafa packages install honge (5-10 minute). Agli dafa foran chalega.
3. Browser mein server GUI khud khulega: http://127.0.0.1:8765/
   - **Extension: CONNECTED** green ho to extension server se jura hai.
   - **LOGS** mein green = PASS, red = FAIL.
   - **TRAINED MODELS** mein har pair/TF ka best model aur test win-rate.
4. Band karne ke liye black window band kar dein.

Server ke baghair bhi extension chalta hai (sirf pattern engine, AI nahi).

## 3. Trading page par
1. Quotex ya IQ Option kholein, **DEMO account** select karein.
2. Pair aur timeframe chunein (jaise NZD/CAD OTC, 1m). Panel left side par aayega (drag kar sakte hain).
3. Panel mein **AI MODEL (server)** ke saath **CONNECTED** dikhna chahiye.
4. **Learn history** dabayein:
   - Bot chart ko khud peeche scroll karega aur history jama karega.
   - Phir pattern engine train hoga, aur AI server bhi (agar "AI server" tick hai).
   - Status line mein rules, validated rules aur test win-rate aayega.
5. Har pair aur har timeframe ke liye alag **Learn history** karein.

## 4. Signals
- Har candle close par bot check karta hai. Pattern mile to **BUY/SELL + expiry** dikhata hai (voice bhi).
- Neeche wajah aur score: pattern ka naam, win %, test %.
- **LIVE RESULTS**: aakhri 20 signals ✅ WIN / ❌ LOSS ke saath.
- **Rules**: validated patterns ki list. **Save images**: patterns ki PNG Downloads folder mein.
- **Analyze**: abhi foran check karein.

## 5. Controls
- **■ Stop / ▶ Start** (panel ke upar ya toolbar icon): engine band/chalu. Data jama hota rehta hai.
- Toolbar popup: Start/Stop, panel show/hide, server status.
- **Auto-trade (demo)**: sirf DEMO account par Buy/Sell dabata hai. Expiry platform par khud set karein.
- **auto pair / auto tf**: khud detect; agar ghalat ho to dropdown se chunein.

## 6. Masle (Troubleshooting)
| Masla | Hal |
|---|---|
| Panel nahi aaya | `chrome://extensions` mein extension ON hai? Page refresh karein. |
| "Waiting for chart data" | Chart wala page refresh karein (extension page load se pehle lagna chahiye). |
| Server OFFLINE | `run.bat` chal raha hai? GUI http://127.0.0.1:8765/ khulta hai? |
| "Need at least … candles" | Zyada history chahiye: Learn history dobara, ya chota timeframe. |
| "no edge" / koi validated rule nahi | Is pair/TF par history mein faida-mand pattern nahi mila. Is par trade na karein. |
| Auto-trade nahi chala | Account DEMO hai? Buy/Sell button mila? Status line dekhein. |

## Zaroori
- Test win-rate ko break-even (payout 82% par ~55%) se compare karein. Neeche ho to real paisa na lagayein.
- Pehle kam az kam 1-2 hafte demo par LIVE RESULTS dekhein.
