from datetime import datetime, timezone

from app.analytics import summarize
from app.schemas import AnalyticsRequest

T = datetime(2026, 11, 20, 12, tzinfo=timezone.utc).isoformat()


def ev(u, c, w, d=100, g=("drama",)):
    return {"user_id": u, "content_id": c, "watched_sec": w, "duration_sec": d, "genres": list(g), "watched_at": T}


def test_summary_metrics():
    req = AnalyticsRequest(window_days=7, events=[ev("u1", "a", 100), ev("u2", "a", 50), ev("u1", "b", 30, g=("comedy",))])
    s = summarize(req)
    assert s["active_viewers"] == 2
    assert s["total_views"] == 3
    assert s["top_content"][0]["content_id"] == "a"
    assert s["top_content"][0]["unique_viewers"] == 2
    assert s["top_content"][0]["avg_completion"] == 0.75
    assert s["genres"][0]["genre"] == "drama"
    assert s["daily"][0]["active_viewers"] == 2


def test_empty_summary():
    s = summarize(AnalyticsRequest(events=[]))
    assert s["active_viewers"] == 0 and s["top_content"] == [] and s["avg_minutes_per_viewer"] == 0


def test_endpoint_rejects_negative_watch_time(client, headers):
    r = client.post("/v1/analytics/summary", headers=headers, json={"events": [ev("u", "c", -5)]})
    assert r.status_code == 400
