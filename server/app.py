"""Local ML server + small GUI. Run: python app.py  (127.0.0.1:8765 only). GUI: http://127.0.0.1:8765/"""
import collections
import logging
import os
import threading
import time
import traceback
import webbrowser
from typing import List

import uvicorn
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from pydantic import BaseModel

import models

app = FastAPI(title="Binary Pattern Bot ML server")
app.add_middleware(CORSMiddleware, allow_origin_regex=r"chrome-extension://.*", allow_methods=["*"], allow_headers=["*"])

LOGS = collections.deque(maxlen=300)
EXT = {"last": 0, "info": {}}
STARTED = time.time()


def log(level, msg):
    LOGS.append({"t": time.time(), "level": level, "msg": msg})
    print(f"[{time.strftime('%H:%M:%S')}] {level:5} {msg}", flush=True)


class Candle(BaseModel):
    t: float
    o: float
    h: float
    l: float
    c: float


class Req(BaseModel):
    platform: str
    pair: str
    tf: int
    candles: List[Candle]
    payout: float = 0.82


class Ping(BaseModel):
    version: str = ""
    platform: str = ""
    pair: str = ""
    tf: int = 0
    enabled: bool = True


def as_dicts(cs):
    return [c.model_dump() for c in cs]


@app.get("/")
def gui():
    return FileResponse(os.path.join(os.path.dirname(__file__), "gui.html"))


@app.get("/health")
def health():
    return {"ok": True}


@app.post("/ping")
def ping(p: Ping):
    first = time.time() - EXT["last"] > 15
    EXT["last"], EXT["info"] = time.time(), p.model_dump()
    if first:
        log("PASS", f"Extension connected ({p.platform} {p.pair})")
    return {"ok": True}


@app.get("/status")
def status():
    connected = time.time() - EXT["last"] < 15
    trained = []
    if os.path.isdir(models.MODEL_DIR):
        for d in sorted(os.listdir(models.MODEL_DIR)):
            m = models.load_meta(d)
            if m:
                trained.append({k: m.get(k) for k in ("platform", "pair", "tf", "candles", "trained_at", "best")})
    return {"uptime": int(time.time() - STARTED), "extension": {"connected": connected, "last": EXT["last"], **EXT["info"]},
            "models": trained, "logs": list(LOGS)}


@app.post("/train")
def train(r: Req):
    log("INFO", f"Training {r.platform} {r.pair} {r.tf}s on {len(r.candles)} candles…")
    try:
        m = models.train(r.platform, r.pair, r.tf, as_dicts(r.candles), r.payout)
    except ValueError as e:
        log("FAIL", f"Training {r.pair} {r.tf}s: {e}")
        raise HTTPException(400, str(e))
    except Exception as e:
        log("FAIL", f"Training {r.pair} {r.tf}s crashed: {e}")
        traceback.print_exc()
        raise HTTPException(500, str(e))
    b = m["best"]
    if b and b["edge"]:
        log("PASS", f"Trained {r.pair} {r.tf}s: best {b['model']} expiry {b['h']} candles, test {b['winrate']:.1%} on {b['trades']} trades ({m['seconds']}s)")
    else:
        log("FAIL", f"Trained {r.pair} {r.tf}s: no edge (no model beat break-even {m['breakeven']:.1%})")
    return m


@app.post("/predict")
def predict(r: Req):
    try:
        p = models.predict(r.platform, r.pair, r.tf, as_dicts(r.candles))
    except Exception as e:
        log("FAIL", f"Predict {r.pair} {r.tf}s: {e}")
        raise HTTPException(500, str(e))
    if p.get("signal"):
        log("INFO", f"Signal {r.pair} {r.tf}s: {p['signal']} {p['expirySec']}s ({p['model']}, p={p['prob']:.2f})")
    return p


@app.post("/result")
def result(r: dict):
    lvl = "PASS" if r.get("res") == "WIN" else "FAIL" if r.get("res") == "LOSS" else "INFO"
    log(lvl, f"Result {r.get('asset')} {r.get('dir')} {r.get('exp')}s [{r.get('src')}]: {r.get('res')}")
    return {"ok": True}


class _Quiet(logging.Filter):
    """Hide noise: other programs trying WebSocket on our port, Windows connection-reset spam."""
    warned = False

    def filter(self, rec):
        msg = rec.getMessage()
        if "upgrade request" in msg or "WebSocket library" in msg:
            if not _Quiet.warned:
                _Quiet.warned = True
                log("INFO", "Koi aur program (shayad purana bot extension) port 8765 par WebSocket try kar raha hai. Ignore kiya.")
            return False
        return "WinError 10054" not in msg and "_call_connection_lost" not in msg


if __name__ == "__main__":
    for name in ("uvicorn.error", "asyncio"):
        logging.getLogger(name).addFilter(_Quiet())
    logging.getLogger("asyncio").setLevel(logging.CRITICAL)
    log("INFO", "Server started on http://127.0.0.1:8765")
    if not os.environ.get("NO_BROWSER"):
        threading.Timer(1.5, lambda: webbrowser.open("http://127.0.0.1:8765/")).start()
    uvicorn.run(app, host="127.0.0.1", port=8765, log_level="warning")
