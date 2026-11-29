"""Run: python test/test_server.py  (needs server requirements installed)."""
import os, random, sys
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "server"))
import models

def walk(n, plant, seed):
    r = random.Random(seed); p = 1.0; out = []
    for i in range(n):
        o = p
        dn2 = plant and len(out) > 2 and out[-1]["c"] < out[-1]["o"] and out[-2]["c"] < out[-2]["o"]
        c = o + 0.0008 if dn2 and r.random() < 0.8 else o + (r.random() - 0.5) * 0.001
        out.append(dict(t=i * 60, o=o, h=max(o, c) + r.random() * 3e-4, l=min(o, c) - r.random() * 3e-4, c=c)); p = c
    return out

for name, plant in [("random", False), ("planted", True)]:
    m = models.train("test", name, 60, walk(4000, plant, 3))
    b = m["best"]
    print(name, "best:", b and {k: b[k] for k in ("model", "h", "thr", "trades", "winrate", "edge")}, f"{m['seconds']}s")
    print("  predict:", models.predict("test", name, 60, walk(200, plant, 9)))
    if plant: assert b["edge"] and b["winrate"] > 0.65
    else: assert not b or b["winrate"] < 0.62
print("OK")
