"""Feature building for ML models. Candles: list of dicts {t,o,h,l,c} sorted by time."""
import numpy as np

SEQ = 30          # candles per LSTM sequence
FLAT = 10         # candles flattened for LightGBM
HORIZONS = 5      # result checked 1..5 candles later
WARMUP = 60


def to_arrays(candles):
    a = np.array([[c["o"], c["h"], c["l"], c["c"]] for c in candles], dtype=np.float64)
    return a[:, 0], a[:, 1], a[:, 2], a[:, 3]


def ema(x, p):
    k, out = 2 / (p + 1), np.empty_like(x)
    out[0] = x[0]
    for i in range(1, len(x)):
        out[i] = x[i] * k + out[i - 1] * (1 - k)
    return out


def rolling(x, p, fn):
    out = np.empty_like(x)
    for i in range(len(x)):
        out[i] = fn(x[max(0, i - p + 1): i + 1])
    return out


def rsi(c, p=14):
    d = np.diff(c, prepend=c[0])
    up, dn = ema(np.maximum(d, 0), 2 * p - 1), ema(np.maximum(-d, 0), 2 * p - 1)
    return 100 - 100 / (1 + up / np.maximum(dn, 1e-12))


def per_candle(candles):
    """Per-candle feature matrix (n, F), all scaled by ATR so pairs are comparable."""
    o, h, l, c = to_arrays(candles)
    rng = h - l
    atr = np.maximum(rolling(rng, 14, np.mean), 1e-12)
    prev = np.concatenate([[c[0]], c[:-1]])
    e20, e50 = ema(c, 20), ema(c, 50)
    mid = rolling(c, 20, np.mean)
    sd = np.maximum(rolling(c, 20, np.std), 1e-12)
    hh = rolling(h, 20, np.max)
    ll = rolling(l, 20, np.min)
    body = c - o
    safe = np.maximum(rng, 1e-12)
    F = np.stack([
        (o - prev) / atr, (h - prev) / atr, (l - prev) / atr, (c - prev) / atr,
        body / safe,                                   # +1 strong bull .. -1 strong bear
        (h - np.maximum(o, c)) / safe,                 # upper wick (pin bar / shooting star)
        (np.minimum(o, c) - l) / safe,                 # lower wick (hammer)
        rng / atr,
        rsi(c) / 100 - 0.5,
        (e20 - e50) / atr,
        (c - mid) / sd / 2,                            # Bollinger position
        (hh - c) / atr, (c - ll) / atr,                # distance to higher high / lower low
    ], axis=1)
    return np.clip(np.nan_to_num(F), -10, 10).astype(np.float32)


def labels(candles):
    """y[i, h-1] = 1 up, 0 down, -1 tie / unknown."""
    _, _, _, c = to_arrays(candles)
    n = len(c)
    y = -np.ones((n, HORIZONS), dtype=np.float32)
    for h in range(1, HORIZONS + 1):
        d = c[h:] - c[:-h]
        y[: n - h, h - 1] = np.where(d > 0, 1, np.where(d < 0, 0, -1))
    return y


def sequences(F, idx):
    return np.stack([F[i - SEQ + 1: i + 1] for i in idx])


def flat(F, idx):
    return np.stack([F[i - FLAT + 1: i + 1].ravel() for i in idx])
