"""Train / compare LightGBM and LSTM per platform+pair+timeframe, predict with the best one."""
import json
import math
import os
import re
import time

import lightgbm as lgb
import numpy as np
import torch
from torch import nn

from features import HORIZONS, WARMUP, flat, labels, per_candle, sequences

MODEL_DIR = os.path.join(os.path.dirname(__file__), "models")
torch.set_num_threads(max(1, (os.cpu_count() or 2) - 1))


def wilson_lower(w, n, z=1.64):
    if n == 0:
        return 0.0
    p = w / n
    d = 1 + z * z / n
    return (p + z * z / (2 * n) - z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n))) / d


def model_path(platform, pair, tf):
    key = re.sub(r"[^A-Za-z0-9_.-]", "_", f"{platform}_{pair}_{tf}")
    return os.path.join(MODEL_DIR, key)


# ---------------- LSTM ----------------
class LSTMNet(nn.Module):
    def __init__(self, nf, hidden=64):
        super().__init__()
        self.lstm = nn.LSTM(nf, hidden, num_layers=2, batch_first=True, dropout=0.2)
        self.head = nn.Sequential(nn.Linear(hidden, 32), nn.ReLU(), nn.Linear(32, HORIZONS))

    def forward(self, x):
        out, _ = self.lstm(x)
        return self.head(out[:, -1])


def train_lstm(X, Y, epochs, Xv=None, Yv=None):
    torch.manual_seed(0)
    net = LSTMNet(X.shape[2])
    opt = torch.optim.Adam(net.parameters(), lr=1e-3, weight_decay=1e-4)
    Xt, Yt = torch.tensor(X), torch.tensor(Y)
    best, best_ep, best_state = 1e9, epochs, None
    for ep in range(epochs):
        net.train()
        perm = torch.randperm(len(Xt))
        for b in range(0, len(Xt), 256):
            i = perm[b: b + 256]
            y = Yt[i]
            m = (y >= 0).float()
            loss = (nn.functional.binary_cross_entropy_with_logits(net(Xt[i]), y.clamp(0, 1), reduction="none") * m).sum() / m.sum().clamp(min=1)
            opt.zero_grad()
            loss.backward()
            opt.step()
        if Xv is not None:  # early stopping on validation loss
            vl = lstm_loss(net, Xv, Yv)
            if vl < best:
                best, best_ep, best_state = vl, ep + 1, {k: v.clone() for k, v in net.state_dict().items()}
            elif ep + 1 - best_ep >= 5:
                break
    if best_state:
        net.load_state_dict(best_state)
    return net, best_ep


def lstm_loss(net, X, Y):
    net.eval()
    with torch.no_grad():
        y = torch.tensor(Y)
        m = (y >= 0).float()
        l = nn.functional.binary_cross_entropy_with_logits(net(torch.tensor(X)), y.clamp(0, 1), reduction="none")
        return float((l * m).sum() / m.sum().clamp(min=1))


def lstm_predict(net, X):
    net.eval()
    with torch.no_grad():
        return torch.sigmoid(net(torch.tensor(X))).numpy()


# ---------------- LightGBM ----------------
LGB_PARAMS = dict(objective="binary", learning_rate=0.03, num_leaves=15, min_data_in_leaf=30,
                  feature_fraction=0.8, bagging_fraction=0.8, bagging_freq=1, lambda_l2=1.0, verbose=-1, seed=0)


def train_lgb(X, y, rounds):
    m = y >= 0
    return lgb.train(LGB_PARAMS, lgb.Dataset(X[m], y[m]), num_boost_round=rounds)


# ---------------- evaluation ----------------
def best_threshold(p, y, breakeven, min_trades):
    """Only trade when the model is confident. Pick the threshold with the best lower-bound win rate."""
    best = None
    for thr in np.arange(0.50, 0.80, 0.01):
        buy, sell = p >= thr, p <= 1 - thr
        ok = y >= 0
        wins = int(((buy & (y == 1)) | (sell & (y == 0)))[ok].sum())
        n = int((buy | sell)[ok].sum())
        if n < min_trades:
            break
        lb = wilson_lower(wins, n)
        if best is None or lb > best["lb"]:
            best = dict(thr=round(float(thr), 2), trades=n, wins=wins, winrate=wins / n, lb=lb)
    if best:
        best["edge"] = best["lb"] > breakeven
    return best


def apply_thr(p, y, thr):
    ok = y >= 0
    buy, sell = (p >= thr) & ok, (p <= 1 - thr) & ok
    n = int((buy | sell).sum())
    w = int(((buy & (y == 1)) | (sell & (y == 0))).sum())
    return dict(trades=n, wins=w, winrate=w / n if n else 0.0)


def train(platform, pair, tf, candles, payout=0.82):
    t0 = time.time()
    n = len(candles)
    if n < 600:
        raise ValueError(f"need at least 600 candles, got {n}")
    F, Y = per_candle(candles), labels(candles)
    idx = np.arange(WARMUP, n - 1)
    # 3-way split: 60% learn, 20% choose model/threshold, 20% final test (never used for choosing)
    split, s2 = int(len(idx) * 0.6), int(len(idx) * 0.8)
    va, te = idx[split:s2], idx[s2:]
    inner = int(split * 0.85)
    breakeven = 1 / (1 + payout)
    min_trades = max(20, len(va) // 50)

    results = []
    # LightGBM, one model per horizon
    Xf = flat(F, idx)
    for h in range(HORIZONS):
        y = Y[idx, h]
        m = train_lgb(Xf[:split], y[:split], 300)
        r = best_threshold(m.predict(Xf[split:s2]), y[split:s2], breakeven, min_trades)
        if r:
            results.append(dict(model="lightgbm", h=h + 1, **r, test=apply_thr(m.predict(Xf[s2:]), y[s2:], r["thr"])))
    # LSTM, all horizons at once
    Xs = sequences(F, idx)
    net, ep = train_lstm(Xs[:inner], Y[idx[:inner]], 40, Xs[inner:split], Y[idx[inner:split]])
    Pv, Pt = lstm_predict(net, Xs[split:s2]), lstm_predict(net, Xs[s2:])
    for h in range(HORIZONS):
        r = best_threshold(Pv[:, h], Y[va, h], breakeven, min_trades)
        if r:
            results.append(dict(model="lstm", h=h + 1, **r, test=apply_thr(Pt[:, h], Y[te, h], r["thr"])))

    results.sort(key=lambda r: r["lb"], reverse=True)
    best = results[0] if results else None
    if best:  # report the honest final-test numbers; edge only if the final test also beats break-even
        best["val_winrate"], best["val_trades"] = best["winrate"], best["trades"]
        t = best["test"]
        best["winrate"], best["trades"], best["wins"] = t["winrate"], t["trades"], t["wins"]
        best["edge"] = best["edge"] and t["trades"] >= 10 and wilson_lower(t["wins"], t["trades"], 1.0) > breakeven

    # retrain the winner on all data and save
    path = model_path(platform, pair, tf)
    os.makedirs(path, exist_ok=True)
    if best and best["model"] == "lightgbm":
        train_lgb(Xf, Y[idx, best["h"] - 1], 300).save_model(os.path.join(path, "lgb.txt"))
    elif best:
        full, _ = train_lstm(Xs, Y[idx], ep)
        torch.save(full.state_dict(), os.path.join(path, "lstm.pt"))
    meta = dict(platform=platform, pair=pair, tf=tf, candles=n, trained_at=int(time.time()), payout=payout,
                breakeven=breakeven, best=best, results=results, nf=int(F.shape[1]), seconds=round(time.time() - t0, 1))
    with open(os.path.join(path, "meta.json"), "w") as f:
        json.dump(meta, f, indent=1)
    _cache.pop(path, None)
    return meta


_cache = {}


def load_meta(dirname):
    mp = os.path.join(MODEL_DIR, dirname, "meta.json")
    try:
        return json.load(open(mp))
    except Exception:
        return None


def load(platform, pair, tf):
    path = model_path(platform, pair, tf)
    if path in _cache:
        return _cache[path]
    mp = os.path.join(path, "meta.json")
    if not os.path.exists(mp):
        return None
    meta = json.load(open(mp))
    model = None
    if meta["best"] and meta["best"]["model"] == "lightgbm":
        model = lgb.Booster(model_file=os.path.join(path, "lgb.txt"))
    elif meta["best"]:
        model = LSTMNet(meta["nf"])
        model.load_state_dict(torch.load(os.path.join(path, "lstm.pt")))
    _cache[path] = (meta, model)
    return _cache[path]


def predict(platform, pair, tf, candles):
    loaded = load(platform, pair, tf)
    if not loaded:
        return dict(signal=None, reason="not trained")
    meta, model = loaded
    best = meta["best"]
    if not best or not best["edge"]:
        return dict(signal=None, reason="no model beat break-even on validation", best=best)
    if len(candles) < WARMUP + 1:
        return dict(signal=None, reason="need more candles")
    F = per_candle(candles)
    i = np.array([len(candles) - 1])
    if best["model"] == "lightgbm":
        p = float(model.predict(flat(F, i))[0])
    else:
        p = float(lstm_predict(model, sequences(F, i))[0, best["h"] - 1])
    d = "BUY" if p >= best["thr"] else "SELL" if p <= 1 - best["thr"] else None
    return dict(signal=d, prob=p, h=best["h"], expirySec=best["h"] * tf, model=best["model"],
                val_winrate=best["winrate"], val_trades=best["trades"])
