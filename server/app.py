"""Local ML server. Run: python app.py  (listens on 127.0.0.1:8765 only)."""
from typing import List

import uvicorn
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

import models

app = FastAPI(title="Binary Pattern Bot ML server")
app.add_middleware(CORSMiddleware, allow_origin_regex=r"chrome-extension://.*", allow_methods=["*"], allow_headers=["*"])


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


def as_dicts(cs):
    return [c.model_dump() for c in cs]


@app.get("/health")
def health():
    return {"ok": True}


@app.post("/train")
def train(r: Req):
    try:
        return models.train(r.platform, r.pair, r.tf, as_dicts(r.candles), r.payout)
    except ValueError as e:
        raise HTTPException(400, str(e))


@app.post("/predict")
def predict(r: Req):
    return models.predict(r.platform, r.pair, r.tf, as_dicts(r.candles))


if __name__ == "__main__":
    uvicorn.run(app, host="127.0.0.1", port=8765)
