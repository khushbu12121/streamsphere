"""Small performance + correctness benchmark for the recommendation engine.

Run:  python -m benchmarks.bench
Generates synthetic catalogs/histories with a planted genre preference and reports
latency and how often the top-10 contains the preferred genre (precision@10).
"""
import random
import statistics
import time
from datetime import datetime, timedelta, timezone

from app.recommend import recommend
from app.schemas import RecommendRequest

GENRES = ["action", "comedy", "drama", "sci-fi", "documentary", "thriller", "romance", "family"]


def run(n_candidates=5000, n_history=200, trials=20, seed=7):
    rnd = random.Random(seed)
    now = datetime(2026, 12, 1, tzinfo=timezone.utc)
    timings, precisions = [], []
    for _ in range(trials):
        favourite = rnd.choice(GENRES)
        cands = [{"content_id": f"c{i}", "genres": rnd.sample(GENRES, 2), "popularity": rnd.randint(0, 500),
                  "published_at": (now - timedelta(days=rnd.randint(0, 400))).isoformat()} for i in range(n_candidates)]
        hist = []
        for i in range(n_history):
            g = [favourite] if rnd.random() < 0.8 else rnd.sample(GENRES, 1)
            hist.append({"content_id": f"h{i}", "genres": g, "watched_sec": rnd.randint(300, 6000), "last_watched_at": (now - timedelta(days=rnd.randint(0, 30))).isoformat()})
        req = RecommendRequest(history=hist, candidates=cands, limit=10, now=now)
        t = time.perf_counter()
        res = recommend(req)
        timings.append((time.perf_counter() - t) * 1000)
        by_id = {c["content_id"]: c for c in cands}
        precisions.append(sum(favourite in by_id[i.content_id]["genres"] for i in res.items) / len(res.items))
    return {"candidates": n_candidates, "history": n_history, "trials": trials,
            "p50_ms": round(statistics.median(timings), 2), "p95_ms": round(sorted(timings)[int(0.95 * len(timings)) - 1], 2),
            "precision_at_10": round(statistics.mean(precisions), 3)}


if __name__ == "__main__":
    print(run())
