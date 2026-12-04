"""Viewing analytics computed from watch events supplied by the core API (the system of record)."""
from __future__ import annotations

from collections import defaultdict

from .schemas import AnalyticsRequest


def summarize(req: AnalyticsRequest) -> dict:
    per_content: dict[str, dict] = defaultdict(lambda: {"views": 0, "watch_sec": 0, "viewers": set(), "completion_sum": 0.0})
    per_genre: dict[str, int] = defaultdict(int)
    per_day_users: dict[str, set] = defaultdict(set)
    per_day_watch: dict[str, int] = defaultdict(int)
    viewers: set[str] = set()
    total = 0
    for e in req.events:
        c = per_content[e.content_id]
        c["views"] += 1
        c["watch_sec"] += e.watched_sec
        c["viewers"].add(e.user_id)
        if e.duration_sec > 0:
            c["completion_sum"] += min(1.0, e.watched_sec / e.duration_sec)
        for g in e.genres:
            per_genre[g] += e.watched_sec
        day = e.watched_at.date().isoformat()
        per_day_users[day].add(e.user_id)
        per_day_watch[day] += e.watched_sec
        viewers.add(e.user_id)
        total += e.watched_sec

    top = sorted(per_content.items(), key=lambda kv: (-len(kv[1]["viewers"]), -kv[1]["watch_sec"], kv[0]))[:10]
    return {
        "window_days": req.window_days,
        "total_watch_minutes": round(total / 60, 1),
        "active_viewers": len(viewers),
        "total_views": len(req.events),
        "avg_minutes_per_viewer": round(total / 60 / len(viewers), 2) if viewers else 0,
        "top_content": [
            {"content_id": cid, "views": d["views"], "unique_viewers": len(d["viewers"]), "watch_minutes": round(d["watch_sec"] / 60, 1),
             "avg_completion": round(d["completion_sum"] / d["views"], 3) if d["views"] else 0}
            for cid, d in top
        ],
        "genres": [{"genre": g, "watch_minutes": round(s / 60, 1)} for g, s in sorted(per_genre.items(), key=lambda kv: -kv[1])],
        "daily": [{"day": d, "active_viewers": len(per_day_users[d]), "watch_minutes": round(per_day_watch[d] / 60, 1)} for d in sorted(per_day_users)],
    }
