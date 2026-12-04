from benchmarks.bench import run


def test_benchmark_quality_and_latency_budget():
    r = run(n_candidates=2000, n_history=100, trials=5)
    assert r["precision_at_10"] >= 0.9  # planted preference must dominate the top 10
    assert r["p95_ms"] < 1500           # generous budget so CI machines don't flake
